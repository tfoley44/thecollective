import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, authorizationLost } from "./api";
import type {
  ConsoleState,
  Enrollment,
  Factor,
  Result,
  Review,
  StudioOperationsStatus,
  Summary,
} from "./types";

type RequestKind =
  | "session"
  | "list"
  | "read"
  | "status"
  | "operations"
  | "mfa"
  | "action";

export function useStaffConsole() {
  const [state, setState] = useState<ConsoleState>("loading");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [factors, setFactors] = useState<Factor[]>([]);
  const [enrollment, setEnrollment] = useState<Enrollment>();
  const [reviews, setReviews] = useState<Summary[]>([]);
  const [review, setReview] = useState<Review>();
  const [offset, setOffset] = useState(0);
  const [operations, setOperations] = useState<StudioOperationsStatus>();
  const [operationsMessage, setOperationsMessage] = useState("");
  const [operationsBusy, setOperationsBusy] = useState(false);
  const requests = useRef({
    epoch: 0,
    session: 0,
    list: 0,
    read: 0,
    status: 0,
    operations: 0,
    mfa: 0,
    action: 0,
  });
  const busyRequest = useRef(0);
  const selected = useRef<string | undefined>(undefined);

  function begin(kind: RequestKind) {
    const epoch = requests.current.epoch;
    const id = ++requests.current[kind];
    const inEpoch = () => epoch === requests.current.epoch;
    // Any denial in this epoch revokes access, even from a superseded request.
    // Only ordinary results may be discarded solely for generation freshness.
    const current = () => inEpoch() && id === requests.current[kind];
    return { inEpoch, current };
  }
  function startBusy() {
    const id = ++busyRequest.current;
    setBusy(true);
    return () => {
      if (id === busyRequest.current) setBusy(false);
    };
  }
  function clearAccess(next: ConsoleState) {
    // Invalidate synchronously, not in an effect: a response can beat a render.
    requests.current.epoch += 1;
    busyRequest.current += 1;
    selected.current = undefined;
    setReview(undefined);
    setReviews([]);
    setOffset(0);
    setEnrollment(undefined);
    setFactors([]);
    setOperations(undefined);
    setOperationsMessage("");
    setOperationsBusy(false);
    setBusy(false);
    setState(next);
  }
  async function requireAccess(
    data: Result,
    mfaMessage = "Verify MFA before opening saved records.",
  ) {
    clearAccess(data.mfaRequired ? "loading" : "login");
    setMessage(
      data.mfaRequired
        ? mfaMessage
        : data.message || "Staff access must be verified again.",
    );
    if (!data.mfaRequired) return;
    const { inEpoch, current } = begin("mfa");
    try {
      const loaded = await api("mfa/");
      if (!inEpoch()) return;
      if (authorizationLost(loaded)) {
        clearAccess("login");
        setMessage(loaded.message || "Staff access could not be checked.");
        return;
      }
      if (!current()) return;
      if (loaded.ok) {
        setFactors(loaded.factors ?? []);
        // Do not expose an empty enrollment/verification UI while factors load.
        setState("mfa");
      } else {
        clearAccess("login");
        setMessage(loaded.message || "Staff access could not be checked.");
      }
    } catch {
      if (!current()) return;
      clearAccess("login");
      setMessage("Staff access could not be checked.");
    }
  }
  async function loadOperations() {
    const { inEpoch, current } = begin("operations");
    setOperations(undefined);
    setOperationsBusy(true);
    setOperationsMessage("Checking operations metadata…");
    try {
      const data = await api("operations/");
      if (!inEpoch()) return;
      if (authorizationLost(data)) {
        await requireAccess(
          data,
          "Verify MFA before opening operations status.",
        );
        return;
      }
      if (!current()) return;
      if (data.ok && data.operations) {
        setOperations(data.operations);
        setOperationsMessage(
          "Metadata loaded. Refresh for a current snapshot.",
        );
      } else {
        setOperationsMessage(
          "Operations status is unavailable. Refresh to try again.",
        );
      }
    } catch {
      if (current())
        setOperationsMessage(
          "Operations status is unavailable. Refresh to try again.",
        );
    } finally {
      if (current()) setOperationsBusy(false);
    }
  }
  useEffect(() => {
    // This state is reached only after the existing aal2-protected review API.
    if (state === "reviews") void loadOperations();
    return () => {
      requests.current.operations += 1;
    };
  }, [state]);

  async function loadReviews(page = 0) {
    const { inEpoch, current } = begin("list");
    try {
      const data = await api(`reviews/?offset=${page}`);
      if (!inEpoch()) return false;
      if (authorizationLost(data) || data.mfaRequired) {
        await requireAccess(data);
        return false;
      }
      if (!current()) return false;
      if (data.ok) {
        setReviews(data.reviews ?? []);
        setOffset(page);
        setState("reviews");
        return true;
      }
      setMessage(data.message || "Page unavailable.");
    } catch {
      if (current()) setMessage("Page unavailable.");
    }
    return false;
  }
  async function openReview(reference: string) {
    selected.current = reference;
    requests.current.status += 1;
    const { inEpoch, current } = begin("read");
    const finish = startBusy();
    try {
      const data = await api(`reviews/${encodeURIComponent(reference)}/`);
      if (!inEpoch()) return;
      if (authorizationLost(data) || data.mfaRequired) {
        await requireAccess(data);
        return;
      }
      if (!current()) return;
      if (data.ok) setReview(data.review);
      setMessage(
        data.message ||
          (data.ok
            ? "Approved review loaded."
            : "The review could not be loaded."),
      );
    } catch {
      if (current()) setMessage("The review could not be loaded.");
    } finally {
      finish();
    }
  }
  async function session(afterLogin = false) {
    clearAccess("loading");
    const { inEpoch, current } = begin("session");
    try {
      const data = await api("auth/");
      if (!inEpoch()) return;
      if (authorizationLost(data) || data.mfaRequired) {
        const denial = requireAccess(data);
        if (afterLogin && data.httpStatus === 401)
          setMessage(
            "Your password was accepted, but this browser did not retain the sign-in session. Refresh Preview and sign in again. If this repeats, open Preview in its own tab.",
          );
        await denial;
        return;
      }
      if (!current()) return;
      setMessage(
        data.message ||
          (data.ok
            ? "Staff session verified."
            : "Staff access could not be checked."),
      );
      if (!data.ok) {
        await requireAccess(data);
        return;
      }
      const readGeneration = requests.current.read;
      const loaded = await loadReviews();
      if (!loaded || !current() || readGeneration !== requests.current.read)
        return;
      const reference = new URLSearchParams(window.location.search).get(
        "review",
      );
      if (reference && /^[a-f0-9-]{36}$/i.test(reference))
        await openReview(reference);
    } catch {
      if (!current()) return;
      clearAccess("login");
      setMessage("Staff access could not be checked.");
    }
  }
  useEffect(() => {
    void session();
    return () => {
      requests.current.epoch += 1;
    };
  }, []); // Shell only; every API reauthorizes.

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearAccess("login");
    const { inEpoch, current } = begin("action");
    const finish = startBusy();
    const form = event.currentTarget;
    const fields = new FormData(form);
    try {
      const data = await api("auth/", "POST", {
        action: "login",
        email: fields.get("email"),
        password: fields.get("password"),
      });
      if (!inEpoch()) return;
      if (current()) form.reset();
      if (authorizationLost(data)) {
        await requireAccess(data);
        return;
      }
      if (!current()) return;
      setMessage(data.message || "Sign-in could not be confirmed.");
      if (data.ok) await session(true);
    } catch {
      if (current()) setMessage("Sign-in could not be confirmed.");
    } finally {
      finish();
    }
  }
  async function enroll() {
    const { inEpoch, current } = begin("action");
    const finish = startBusy();
    try {
      const data = await api("mfa/", "POST", { action: "enroll" });
      if (!inEpoch()) return;
      if (authorizationLost(data)) {
        await requireAccess(data);
        return;
      }
      if (!current()) return;
      setMessage(data.message || "Enrollment could not be confirmed.");
      if (data.ok && data.factorId)
        setEnrollment({
          factorId: data.factorId,
          qrCode: data.qrCode,
          secret: data.secret,
        });
    } catch {
      if (current()) setMessage("Enrollment could not be confirmed.");
    } finally {
      finish();
    }
  }
  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { inEpoch, current } = begin("action");
    const finish = startBusy();
    const form = event.currentTarget;
    const fields = new FormData(form);
    try {
      const data = await api("mfa/", "POST", {
        action: "verify",
        factorId: enrollment?.factorId ?? fields.get("factorId"),
        code: fields.get("code"),
      });
      if (!inEpoch()) return;
      if (current()) form.reset();
      if (authorizationLost(data)) {
        await requireAccess(data);
        return;
      }
      if (!current()) return;
      setMessage(data.message || "MFA could not be confirmed.");
      if (data.ok) {
        setEnrollment(undefined);
        await session();
      }
    } catch {
      if (current()) setMessage("MFA could not be confirmed.");
    } finally {
      finish();
    }
  }
  async function logout() {
    // Immediately hide private data even if sign-out later fails or is delayed.
    clearAccess("login");
    const { inEpoch, current } = begin("action");
    const finish = startBusy();
    try {
      const data = await api("auth/", "POST", { action: "logout" });
      if (!inEpoch()) return;
      if (authorizationLost(data)) {
        await requireAccess(data);
        return;
      }
      if (!current()) return;
      setMessage(
        data.message ||
          "Sign-out could not be confirmed. Close this browser and contact the administrator.",
      );
    } catch {
      if (current())
        setMessage(
          "Sign-out could not be confirmed. Close this browser and contact the administrator.",
        );
    } finally {
      finish();
    }
  }
  async function updateStatus(status: string) {
    if (!review || selected.current !== review.reference) return;
    const target = review;
    const { inEpoch, current } = begin("status");
    const finish = startBusy();
    try {
      const data = await api(`reviews/${target.reference}/`, "PATCH", {
        status,
      });
      if (!inEpoch()) return;
      if (authorizationLost(data) || data.mfaRequired) {
        await requireAccess(data);
        return;
      }
      if (!current()) return;
      setMessage(
        data.message ||
          (data.ok
            ? "Review status updated."
            : "The status update could not be confirmed."),
      );
      if (data.ok) {
        setReview({ ...target, status });
        await loadReviews(offset);
      }
    } catch {
      if (current()) setMessage("The status update could not be confirmed.");
    } finally {
      finish();
    }
  }
  return {
    state,
    message,
    busy,
    factors,
    enrollment,
    reviews,
    review,
    offset,
    operations,
    operationsMessage,
    operationsBusy,
    loadOperations,
    loadReviews,
    openReview,
    login,
    enroll,
    verify,
    logout,
    updateStatus,
  };
}
