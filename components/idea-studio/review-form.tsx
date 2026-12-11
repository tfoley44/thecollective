import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowUpRight, Check, ChevronDown } from "lucide-react";
import {
  MARKETING_TEXT,
  briefToMarkdown,
  reviewSchema,
  STUDIO_REVIEW_MAX_BYTES,
  reviewPayloadByteSize,
  type BriefSource,
  type ReviewSubmission,
  type StudioMode,
} from "../../lib/idea-studio";
import { trackStudioEvent } from "../../lib/studio-events";
import { draftToBrief, type BriefDraft } from "./draft";
import styles from "./idea-studio.module.css";

const emptyContact = {
  name: "",
  email: "",
  company: "",
  website: "",
  privacyAccepted: false,
  marketingOptIn: false,
};

export function ReviewForm({
  draft,
  mode,
  source,
  configured,
  onBusyChange,
}: {
  draft: BriefDraft;
  mode: StudioMode;
  source: BriefSource;
  configured: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [contact, setContact] = useState(emptyContact);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<{
    message: string;
    reference: string;
  } | null>(null);
  const [approval, setApproval] = useState(false);
  const attempt = useRef({ fingerprint: "", requestId: "" });
  const pending = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const brief = useMemo(() => draftToBrief(draft), [draft]);
  const approvedMarkdown = briefToMarkdown(brief, source);

  useEffect(() => {
    // Editing a payload invalidates its old idempotency key, even if later reverted.
    attempt.current = { fingerprint: "", requestId: "" };
    setApproval(false);
  }, [draft, mode, source]);

  useEffect(() => () => controller.current?.abort(), []);

  function changeContact(next: typeof contact) {
    setContact(next);
    setApproval(false);
    attempt.current = { fingerprint: "", requestId: "" };
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || !configured) return;
    setError("");
    if (!approval) {
      setError(
        "Please approve the current brief and contact details before requesting review.",
      );
      return;
    }
    const fields = { ...contact, mode, source, brief };
    const fingerprint = JSON.stringify(fields);
    if (
      !attempt.current.requestId ||
      attempt.current.fingerprint !== fingerprint
    ) {
      attempt.current = { fingerprint, requestId: crypto.randomUUID() };
    }
    const parsed = reviewSchema.safeParse({
      ...fields,
      requestId: attempt.current.requestId,
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const sectionNames: Record<string, string> = {
        title: "Brief title",
        summary: "Summary",
        audience: "Intended users",
        problem: "Problem",
        userJourney: "User journey",
        firstRelease: "First-release priorities",
        later: "Deferred features",
        assumptions: "Assumptions",
        questions: "Open questions",
        risks: "Risks",
        nextSteps: "Next steps",
        discoveryAgenda: "Discovery agenda",
      };
      const field =
        issue.path[0] === "brief"
          ? sectionNames[String(issue.path[1])] || "Brief"
          : String(issue.path[0] || "Review details");
      setError(
        `Please check ${field}: ${issue.message}. Your draft and details are still here.`,
      );
      return;
    }
    const payload: ReviewSubmission = parsed.data;
    if (reviewPayloadByteSize(payload) > STUDIO_REVIEW_MAX_BYTES) {
      setError(
        "This review is too large to send. Shorten the brief and try again. Your draft and details are still here.",
      );
      return;
    }
    trackStudioEvent("review-requested", mode);
    pending.current = true;
    setSending(true);
    onBusyChange(true);
    const activeController = new AbortController();
    controller.current = activeController;
    const timer = setTimeout(() => activeController.abort(), 35_000);
    try {
      const result = await fetch("/api/idea-studio/reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: activeController.signal,
      });
      const body: unknown = await result.json().catch(() => null);
      if (
        !result.ok ||
        !body ||
        typeof body !== "object" ||
        !("ok" in body) ||
        body.ok !== true ||
        !("reference" in body) ||
        typeof body.reference !== "string" ||
        !body.reference ||
        !("message" in body) ||
        typeof body.message !== "string"
      ) {
        const message =
          body &&
          typeof body === "object" &&
          "message" in body &&
          typeof body.message === "string"
            ? body.message.slice(0, 500)
            : "We couldn’t confirm secure saving. Retry without changing the details to reuse the same request.";
        throw new Error(message);
      }
      setReceipt({
        message: body.message.slice(0, 500),
        reference: body.reference.slice(0, 150),
      });
      trackStudioEvent("review-saved", mode);
      setTimeout(() => heading.current?.focus(), 0);
    } catch (cause) {
      trackStudioEvent("review-error", mode);
      setError(
        activeController.signal.aborted
          ? "The request timed out or was cancelled. It may already have reached the server; no saving is confirmed here. Retry the unchanged request to check safely. Your draft and details are still here."
          : `${cause instanceof Error ? cause.message : "We couldn’t confirm your request. Please try again."} Your draft and contact details are still here.`,
      );
    } finally {
      clearTimeout(timer);
      controller.current = null;
      pending.current = false;
      setSending(false);
      onBusyChange(false);
    }
  }

  return (
    <section className={styles.review} aria-labelledby="studio-review-heading">
      <div className={styles.reviewIntro}>
        <p className={styles.kicker}>OPTIONAL · A HUMAN NEXT STEP</p>
        <h2 id="studio-review-heading">
          {configured
            ? "Review this with The Foley Collective"
            : "Take your brief. Start a conversation."}
        </h2>
        <p>
          {configured
            ? "Ready for a conversation about strategy, design, development, or launch? Share only the final brief you approve. Planning and downloading do not require a review request."
            : "Keep your edited brief using copy or download above. When you’re ready, contact The Foley Collective about strategy, design, development, or launch."}
        </p>
        <a className={styles.inlineLink} href="/#services">
          Explore our app-development services{" "}
          <ArrowUpRight size={15} aria-hidden="true" />
        </a>
      </div>
      {!configured ? (
        <div className={styles.notice}>
          <strong>
            Online brief submission is not available in this edition.
          </strong>
          <p>
            Your brief is not saved or submitted to our team. The link below
            opens a separate contact form; your brief is not attached or sent
            automatically. Use that form for a non-confidential project inquiry.
          </p>
          <a className={styles.inlineLink} href="/contact/">
            Start a project conversation{" "}
            <ArrowUpRight size={15} aria-hidden="true" />
          </a>
        </div>
      ) : (
        <>
          <button
            type="button"
            className={styles.secondaryButton}
            aria-expanded={open}
            aria-controls="studio-review-form"
            onClick={() => setOpen(!open)}
            disabled={sending}
          >
            {open ? "Close review form" : "Open optional review form"}
            <ChevronDown size={16} aria-hidden="true" />
          </button>
          <div id="studio-review-form" hidden={!open}>
            {receipt ? (
              <div className={styles.receipt} role="status">
                <Check size={24} aria-hidden="true" />
                <h3 tabIndex={-1} ref={heading}>
                  Your review request was received.
                </h3>
                <p>{receipt.message}</p>
                <p>
                  Reference: <strong>{receipt.reference}</strong>
                </p>
                <p>
                  This acknowledgment does not guarantee an email delivery,
                  project acceptance, price, or schedule. Editing your local
                  draft does not change the saved version.
                </p>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => {
                    setReceipt(null);
                    setApproval(false);
                    attempt.current = { fingerprint: "", requestId: "" };
                  }}
                >
                  Prepare another review request
                </button>
              </div>
            ) : (
              <form
                onSubmit={submit}
                className={styles.reviewForm}
                aria-busy={sending}
              >
                <div className={styles.notice}>
                  <strong>Exactly what you are sharing</strong>
                  <p>
                    Your current edited brief, your name, email, optional
                    company, chosen planning path, draft source, and consent
                    choices will be submitted for secure saving and Foley team
                    review. Your original input and question-and-answer
                    interaction are not included separately. Text you kept in
                    the brief is included.
                  </p>
                </div>
                <fieldset className={styles.cleanFieldset} disabled={sending}>
                  <legend className={styles.srOnly}>
                    Your review contact details
                  </legend>
                  <div className={styles.fieldGrid}>
                    <div className={styles.field}>
                      <label htmlFor="studio-review-name">
                        Your name <span>(required)</span>
                      </label>
                      <input
                        id="studio-review-name"
                        autoComplete="name"
                        value={contact.name}
                        minLength={2}
                        maxLength={100}
                        required
                        onChange={(event) =>
                          changeContact({
                            ...contact,
                            name: event.target.value,
                          })
                        }
                      />
                    </div>
                    <div className={styles.field}>
                      <label htmlFor="studio-review-email">
                        Email address <span>(required)</span>
                      </label>
                      <input
                        id="studio-review-email"
                        autoComplete="email"
                        type="email"
                        value={contact.email}
                        maxLength={254}
                        required
                        onChange={(event) =>
                          changeContact({
                            ...contact,
                            email: event.target.value,
                          })
                        }
                      />
                    </div>
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="studio-review-company">
                      Company <span>(optional)</span>
                    </label>
                    <input
                      id="studio-review-company"
                      autoComplete="organization"
                      value={contact.company}
                      maxLength={150}
                      onChange={(event) =>
                        changeContact({
                          ...contact,
                          company: event.target.value,
                        })
                      }
                    />
                  </div>
                  <div className={styles.srOnly} aria-hidden="true">
                    <label htmlFor="studio-review-website">
                      Leave this field empty
                    </label>
                    <input
                      id="studio-review-website"
                      autoComplete="off"
                      tabIndex={-1}
                      value={contact.website}
                      onChange={(event) =>
                        changeContact({
                          ...contact,
                          website: event.target.value,
                        })
                      }
                    />
                  </div>
                  <details className={styles.snapshot}>
                    <summary>Read the exact final brief being approved</summary>
                    <pre>{approvedMarkdown}</pre>
                  </details>
                  <label className={styles.checkbox}>
                    <input
                      type="checkbox"
                      checked={contact.privacyAccepted}
                      required
                      onChange={(event) =>
                        changeContact({
                          ...contact,
                          privacyAccepted: event.target.checked,
                        })
                      }
                    />
                    <span>
                      I have read the <a href="/privacy/">privacy notice</a> and
                      agree to the use of these details and my approved brief
                      for saving and responding to this review request.{" "}
                      <small>(required)</small>
                    </span>
                  </label>
                  <label className={styles.checkbox}>
                    <input
                      type="checkbox"
                      checked={contact.marketingOptIn}
                      onChange={(event) =>
                        changeContact({
                          ...contact,
                          marketingOptIn: event.target.checked,
                        })
                      }
                    />
                    <span>
                      {MARKETING_TEXT}{" "}
                      <small>(optional; not needed for review)</small>
                    </span>
                  </label>
                  <label className={`${styles.checkbox} ${styles.approval}`}>
                    <input
                      type="checkbox"
                      checked={approval}
                      required
                      onChange={(event) => setApproval(event.target.checked)}
                    />
                    <span>
                      I approve the current final brief and contact details
                      above for Foley team review. Editing either clears this
                      approval.
                    </span>
                  </label>
                </fieldset>
                {error && (
                  <p className={styles.error} role="alert">
                    {error}
                  </p>
                )}
                <div className={styles.actions}>
                  <button
                    type="submit"
                    className={styles.primaryButton}
                    disabled={sending || !approval || !contact.privacyAccepted}
                  >
                    {sending
                      ? "Saving your approved request…"
                      : "Submit approved brief for review"}
                    <ArrowUpRight size={16} aria-hidden="true" />
                  </button>
                  {sending && (
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() => controller.current?.abort()}
                    >
                      Cancel request
                    </button>
                  )}
                </div>
                <p className={styles.help} role="status" aria-live="polite">
                  {sending
                    ? "Submitting only the approved final snapshot. Please wait for confirmation."
                    : "No subscription is required. A review request is not a project booking."}
                </p>
              </form>
            )}
          </div>
        </>
      )}
    </section>
  );
}
