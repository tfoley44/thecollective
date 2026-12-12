import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(resolve(root, "package.json"));
const ts = require("typescript");
const settle = () => new Promise((done) => setImmediate(done));
function nodes(node) {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== "object") return [];
  return [node, ...nodes(node.props?.children)];
}
function text(node) {
  if (Array.isArray(node)) return node.map(text).join("");
  if (typeof node === "string" || typeof node === "number") return String(node);
  return node && typeof node === "object" ? text(node.props?.children) : "";
}
// Deterministic hook/element inspection only; no browser, DOM, live Auth or network.
function harness() {
  const slots = [];
  let cursor = 0,
    effects = [],
    tree;
  const equal = (a, b) =>
    a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const hooks = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots))
        slots[i] = typeof initial === "function" ? initial() : initial;
      return [
        slots[i],
        (v) => {
          slots[i] = typeof v === "function" ? v(slots[i]) : v;
        },
      ];
    },
    useRef(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = { current: initial };
      return slots[i];
    },
    useEffect(callback, deps) {
      const i = cursor++;
      if (!equal(slots[i]?.deps, deps))
        effects.push(() => {
          slots[i]?.cleanup?.();
          slots[i] = { deps, cleanup: callback() };
        });
    },
  };
  const modules = new Map();
  function load(filename) {
    if (modules.has(filename)) return modules.get(filename).exports;
    const instance = new Module(filename);
    modules.set(filename, instance);
    instance.filename = filename;
    instance.paths = Module._nodeModulePaths(dirname(filename));
    const ordinary = instance.require.bind(instance);
    instance.require = (specifier) => {
      if (specifier === "react") return hooks;
      if (specifier.startsWith(".")) {
        const base = resolve(dirname(filename), specifier);
        const dependency = [base, `${base}.ts`, `${base}.tsx`].find((path) =>
          existsSync(path),
        );
        assert.ok(dependency, `Missing local browser module: ${specifier}`);
        assert.ok(dependency.startsWith(resolve(root, "app/staff") + "/"));
        return load(dependency);
      }
      // Runtime server imports are not allowed; type-only imports are erased.
      assert.equal(specifier, "react/jsx-runtime");
      return ordinary(specifier);
    };
    instance._compile(
      ts.transpileModule(readFileSync(filename, "utf8"), {
        fileName: filename,
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2020,
          jsx: ts.JsxEmit.ReactJSX,
          esModuleInterop: true,
        },
      }).outputText,
      filename,
    );
    return instance.exports;
  }
  function expand(node) {
    if (Array.isArray(node)) return node.map(expand);
    if (!node || typeof node !== "object") return node;
    if (typeof node.type === "function") return expand(node.type(node.props));
    return {
      ...node,
      props: { ...node.props, children: expand(node.props?.children) },
    };
  }
  const instance = load(resolve(root, "app/staff/StaffConsole.tsx"));
  const client = load(resolve(root, "app/staff/lib/useStaffConsole.ts"));
  const useConsole = client.useStaffConsole;
  let desk;
  client.useStaffConsole = () => {
    desk = useConsole();
    return desk;
  };
  return {
    render() {
      cursor = 0;
      effects = [];
      tree = expand(instance.default());
      for (const effect of effects) effect();
      return tree;
    },
    desk() {
      return desk;
    },
    unmount() {
      for (const slot of slots) slot?.cleanup?.();
    },
    button(label) {
      return nodes(tree).find(
        (n) => n.type === "button" && text(n).includes(label),
      );
    },
    find(predicate) {
      return nodes(tree).find(predicate);
    },
    text() {
      return text(tree);
    },
  };
}
const metadata = {
  storageEnabled: false,
  deliveryConfigured: false,
  notificationDispatchEnabled: false,
  marketingDispatchEnabled: false,
  confirmationDispatchEnabled: false,
  schedulerConfigured: "unknown",
  notificationHealth: {
    statuses: {
      pending: 0,
      leased: 0,
      sent: 0,
      dead: 0,
      blocked: 0,
      cancelled: 0,
    },
    retryCount: 0,
    expiredLeases: 0,
    oldestPendingAgeSeconds: null,
  },
};
const response = (body, status = 200) => Response.json(body, { status });

test("operations MFA denial loads existing factors before showing a usable verification form", async () => {
  const oldFetch = globalThis.fetch,
    oldWindow = globalThis.window;
  const calls = [];
  let operationCalls = 0;
  globalThis.window = { location: { search: "" } };
  globalThis.fetch = async (url) => {
    calls.push(url);
    if (url === "/api/staff/auth/")
      return response({
        ok: true,
        mfaRequired: false,
        message: "Synthetic session",
      });
    if (url.startsWith("/api/staff/reviews/"))
      return response({ ok: true, reviews: [] });
    if (url === "/api/staff/operations/")
      return ++operationCalls === 1
        ? response({ ok: true, operations: metadata })
        : response({ ok: false, mfaRequired: true }, 403);
    if (url === "/api/staff/mfa/")
      return response({
        ok: true,
        factors: [
          {
            id: "synthetic-factor",
            name: "Existing authenticator",
            status: "verified",
          },
        ],
      });
    throw new Error("Unexpected synthetic endpoint");
  };
  try {
    const app = harness();
    app.render();
    await settle();
    app.render();
    await settle();
    app.render();
    assert.match(app.text(), /Notification operations/);
    app.button("Refresh operations status").props.onClick();
    await settle();
    app.render();
    assert.match(app.text(), /Verify your authenticator/);
    assert.equal(app.button("Enroll an authenticator"), undefined);
    assert.equal(app.button("Verify MFA").props.disabled, false);
    assert.ok(
      app.find(
        (n) => n.type === "option" && text(n) === "Existing authenticator",
      ),
    );
    assert.equal(calls.at(-1), "/api/staff/mfa/");
  } finally {
    globalThis.fetch = oldFetch;
    globalThis.window = oldWindow;
  }
});

test("late operations metadata is discarded after successful sign-out", async () => {
  const oldFetch = globalThis.fetch,
    oldWindow = globalThis.window;
  let release;
  globalThis.window = { location: { search: "" } };
  globalThis.fetch = async (url, options = {}) => {
    if (url === "/api/staff/auth/")
      return response(
        options.method === "POST"
          ? { ok: true, message: "Synthetic signed out" }
          : { ok: true, mfaRequired: false },
      );
    if (url.startsWith("/api/staff/reviews/"))
      return response({ ok: true, reviews: [] });
    if (url === "/api/staff/operations/")
      return new Promise((done) => {
        release = done;
      });
    throw new Error("Unexpected synthetic endpoint");
  };
  try {
    const app = harness();
    app.render();
    await settle();
    app.render();
    await settle();
    app.render();
    assert.equal(typeof release, "function");
    await app.button("Sign out").props.onClick();
    app.render();
    release(response({ ok: true, operations: metadata }));
    await settle();
    app.render();
    assert.equal(app.button("Refresh operations status"), undefined);
    assert.doesNotMatch(app.text(), /Configuration readiness/);
    assert.ok(app.button("Sign in"));
  } finally {
    globalThis.fetch = oldFetch;
    globalThis.window = oldWindow;
  }
});

const first = "00000000-0000-4000-8000-000000000001";
const second = "00000000-0000-4000-8000-000000000002";
const factor = {
  id: "synthetic-factor",
  name: "Existing authenticator",
  status: "verified",
};
function savedReview(reference = first, title = "Synthetic first brief") {
  return {
    reference,
    status: "new",
    createdAt: "2026-12-01T00:00:00Z",
    consentState: "not_requested",
    suppressed: false,
    notificationStatus: "pending",
    snapshot: {
      name: "Synthetic reviewer",
      email: "synthetic@example.invalid",
      company: "Synthetic company",
      source: "manual",
      mode: "idea",
      brief: {
        title,
        summary: "Synthetic approved snapshot",
        risks: ["Synthetic risk"],
      },
    },
  };
}
const summaries = Array.from({ length: 25 }, (_, i) => ({
  reference: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
  status: "new",
  created_at: "2026-12-01T00:00:00Z",
}));
function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
function fixture(t, handler = () => undefined, search = "") {
  const oldFetch = globalThis.fetch;
  const oldWindow = globalThis.window;
  const calls = [];
  globalThis.window = { location: { search } };
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url, ...options });
    const handled = handler(url, options);
    if (handled !== undefined) return handled;
    if (url === "/api/staff/auth/")
      return response({
        ok: true,
        mfaRequired: false,
        message:
          options.method === "POST"
            ? "Signed out on this device."
            : "Staff session verified.",
      });
    if (url === "/api/staff/mfa/")
      return response({
        ok: true,
        factors: [factor],
        message: "MFA factors loaded.",
      });
    if (url === "/api/staff/operations/")
      return response({ ok: true, operations: metadata });
    if (url.startsWith("/api/staff/reviews/?"))
      return response({ ok: true, reviews: summaries });
    if (
      url === `/api/staff/reviews/${first}/` ||
      url === `/api/staff/reviews/${second}/`
    )
      return options.method === "PATCH"
        ? response({ ok: true, message: "Review status updated." })
        : response({
            ok: true,
            review: savedReview(
              url.includes(second) ? second : first,
              url.includes(second) ? "Synthetic second brief" : undefined,
            ),
            message: "Approved review loaded.",
          });
    // Never fall back to native fetch, including on an unexpected URL.
    throw new Error("Unexpected synthetic endpoint");
  };
  t.after(() => {
    globalThis.fetch = oldFetch;
    globalThis.window = oldWindow;
  });
  return { app: harness(), calls };
}
async function ready(app) {
  app.render();
  await settle();
  app.render();
  await settle();
  app.render();
}
function assertCleared(app) {
  assert.deepEqual(app.desk().reviews, []);
  assert.equal(app.desk().review, undefined);
  assert.equal(app.desk().operations, undefined);
  assert.equal(app.desk().enrollment, undefined);
  assert.deepEqual(app.desk().factors, []);
  assert.equal(app.desk().operationsMessage, "");
  assert.equal(app.desk().operationsBusy, false);
  assert.ok(app.button("Sign in"));
  assert.doesNotMatch(
    app.text(),
    /Synthetic first brief|Synthetic second brief|Configuration readiness/,
  );
}
function syntheticForm(t, values) {
  const oldFormData = globalThis.FormData;
  globalThis.FormData = class {
    constructor(form) {
      this.values = form.values;
    }
    get(key) {
      return this.values[key] ?? null;
    }
  };
  t.after(() => {
    globalThis.FormData = oldFormData;
  });
  const form = {
    values,
    resets: 0,
    reset() {
      this.resets += 1;
    },
  };
  return { currentTarget: form, preventDefault() {} };
}

test("successful login, list, detail, status and operations keep their fields, copy and API transport", async (t) => {
  let signedIn = false;
  const { app, calls } = fixture(t, (url, options) => {
    if (url === "/api/staff/auth/" && options.method === "POST") {
      signedIn = true;
      return response({ ok: true, message: "Staff login verified." });
    }
    if (url === "/api/staff/auth/" && !signedIn)
      return response(
        {
          ok: false,
          message: "An authorized individual staff account is required.",
        },
        401,
      );
  });
  await ready(app);
  assert.equal(
    app.find((n) => n.type === "input" && n.props.name === "password").props
      .autoComplete,
    "current-password",
  );
  const event = syntheticForm(t, {
    email: "synthetic@example.invalid",
    password: "synthetic-not-a-real-credential",
  });
  await app.find((n) => n.type === "form").props.onSubmit(event);
  await ready(app);
  assert.equal(event.currentTarget.resets, 1);
  assert.match(app.text(), /Saved requests|Notification operations/);
  assert.match(app.text(), /Unknown — cannot be verified from configuration/);
  assert.match(
    app.text(),
    /Sent means provider acceptance, not inbox delivery/,
  );
  await app.desk().openReview(first);
  app.render();
  assert.match(app.text(), /Synthetic first brief|Synthetic approved snapshot/);
  assert.match(app.text(), /Approved final snapshot only/);
  const select = app.find(
    (n) => n.type === "select" && n.props.value === "new",
  );
  await select.props.onChange({ target: { value: "reviewing" } });
  app.render();
  assert.equal(app.desk().review.status, "reviewing");
  assert.equal(app.desk().review.reference, first);
  assert.equal(app.desk().reviews.length, 25);
  assert.equal(
    calls.find((c) => c.method === "PATCH").body,
    JSON.stringify({ status: "reviewing" }),
  );
  for (const call of calls) {
    assert.equal(call.credentials, "same-origin");
    assert.equal(call.cache, "no-store");
    if (call.body)
      assert.equal(call.headers["Content-Type"], "application/json");
  }
});

test("verified session opens an existing valid review deep link", async (t) => {
  const { app } = fixture(t, undefined, `?review=${second}`);
  await ready(app);
  assert.equal(app.desk().review.reference, second);
  assert.match(app.text(), /Synthetic second brief/);
});

test("session MFA waits for existing factor metadata before displaying verification", async (t) => {
  const factors = deferred();
  const { app } = fixture(t, (url) => {
    if (url === "/api/staff/auth/")
      return response({ ok: true, mfaRequired: true });
    if (url === "/api/staff/mfa/") return factors.promise;
  });
  await ready(app);
  assert.equal(app.button("Enroll an authenticator"), undefined);
  assert.equal(app.button("Verify MFA"), undefined);
  factors.resolve(response({ ok: true, factors: [factor] }));
  await settle();
  app.render();
  assert.equal(app.button("Enroll an authenticator"), undefined);
  assert.equal(app.button("Verify MFA").props.disabled, false);
  assert.match(app.text(), /Existing authenticator/);
});

for (const operation of ["list", "read", "status"]) {
  test(`${operation} MFA denial clears records and loads existing factors`, async (t) => {
    let deny = false;
    const { app } = fixture(t, (url, options) => {
      const matches =
        operation === "list"
          ? url.includes("?offset=")
          : operation === "status"
            ? options.method === "PATCH"
            : url === `/api/staff/reviews/${second}/`;
      if (deny && matches)
        return response({ ok: false, mfaRequired: true }, 403);
    });
    await ready(app);
    await app.desk().openReview(first);
    app.render();
    deny = true;
    if (operation === "list") await app.desk().loadReviews(25);
    else if (operation === "status") await app.desk().updateStatus("closed");
    else await app.desk().openReview(second);
    app.render();
    assert.equal(app.desk().review, undefined);
    assert.deepEqual(app.desk().reviews, []);
    assert.equal(app.desk().operations, undefined);
    assert.equal(app.button("Verify MFA").props.disabled, false);
    assert.equal(app.button("Enroll an authenticator"), undefined);
    assert.match(app.text(), /Existing authenticator/);
  });
}

for (const operation of ["list", "read", "status", "operations", "session"]) {
  test(`late ${operation} response cannot restore protected memory after sign-out, even before the next render`, async (t) => {
    const pending = deferred();
    const signout = deferred();
    let delay = false;
    const { app, calls } = fixture(t, (url, options) => {
      if (url === "/api/staff/auth/" && options.method === "POST")
        return signout.promise;
      const matches =
        operation === "list"
          ? url.includes("?offset=25")
          : operation === "read"
            ? url === `/api/staff/reviews/${second}/`
            : operation === "status"
              ? options.method === "PATCH"
              : operation === "session"
                ? url === "/api/staff/auth/"
                : url === "/api/staff/operations/";
      if (delay && matches) return pending.promise;
      if (url === "/api/staff/mfa/" && options.method === "POST")
        return response({ ok: true, message: "MFA verified." });
    });
    await ready(app);
    await app.desk().openReview(first);
    app.render();
    delay = true;
    const event =
      operation === "session"
        ? syntheticForm(t, {
            factorId: "synthetic-factor",
            code: "synthetic-code",
          })
        : undefined;
    const work =
      operation === "list"
        ? app.desk().loadReviews(25)
        : operation === "read"
          ? app.desk().openReview(second)
          : operation === "status"
            ? app.desk().updateStatus("closed")
            : operation === "session"
              ? app.desk().verify(event)
              : app.desk().loadOperations();
    await settle();
    const signingOut = app.desk().logout();
    const listCalls = calls.filter((c) => c.url.includes("?offset=")).length;
    pending.resolve(
      response({
        ok: true,
        mfaRequired: false,
        review: savedReview(second, "Synthetic second brief"),
        reviews: summaries,
        operations: metadata,
      }),
    );
    await work;
    app.render();
    assertCleared(app);
    assert.equal(
      calls.filter((c) => c.url.includes("?offset=")).length,
      listCalls,
    );
    signout.resolve(
      response({ ok: true, message: "Signed out on this device." }),
    );
    await signingOut;
    app.render();
    assertCleared(app);
  });
}

test("the newest-selected review wins when older reads finish last", async (t) => {
  const older = deferred();
  const newer = deferred();
  const { app } = fixture(t, (url) => {
    if (url === `/api/staff/reviews/${first}/`) return older.promise;
    if (url === `/api/staff/reviews/${second}/`) return newer.promise;
  });
  await ready(app);
  const firstRead = app.desk().openReview(first);
  const secondRead = app.desk().openReview(second);
  newer.resolve(
    response({
      ok: true,
      review: savedReview(second, "Synthetic second brief"),
    }),
  );
  await secondRead;
  app.render();
  assert.equal(app.desk().busy, false);
  older.resolve(response({ ok: true, review: savedReview() }));
  await firstRead;
  app.render();
  assert.equal(app.desk().review.reference, second);
  assert.doesNotMatch(app.text(), /Synthetic first brief/);
});

test("an older completion cannot clear a newer read's busy state", async (t) => {
  const older = deferred();
  const newer = deferred();
  const { app } = fixture(t, (url) => {
    if (url === `/api/staff/reviews/${first}/`) return older.promise;
    if (url === `/api/staff/reviews/${second}/`) return newer.promise;
  });
  await ready(app);
  const firstRead = app.desk().openReview(first);
  const secondRead = app.desk().openReview(second);
  older.resolve(response({ ok: true, review: savedReview() }));
  await firstRead;
  app.render();
  assert.equal(app.desk().busy, true);
  newer.resolve(response({ ok: true, review: savedReview(second) }));
  await secondRead;
  app.render();
  assert.equal(app.desk().busy, false);
});

test("late status success cannot replace a newer-selected review or trigger a list refresh", async (t) => {
  const patch = deferred();
  const { app, calls } = fixture(t, (_url, options) => {
    if (options.method === "PATCH") return patch.promise;
  });
  await ready(app);
  await app.desk().openReview(first);
  app.render();
  const updating = app.desk().updateStatus("closed");
  await app.desk().openReview(second);
  app.render();
  const count = calls.length;
  patch.resolve(response({ ok: true, message: "Review status updated." }));
  await updating;
  app.render();
  assert.equal(app.desk().review.reference, second);
  assert.equal(app.desk().review.status, "new");
  assert.equal(calls.length, count);
});

test("newest list request wins over a late older page", async (t) => {
  const older = deferred();
  const newer = deferred();
  const { app } = fixture(t, (url) => {
    if (url.endsWith("?offset=25")) return older.promise;
    if (url.endsWith("?offset=50")) return newer.promise;
  });
  await ready(app);
  const firstPage = app.desk().loadReviews(25);
  const secondPage = app.desk().loadReviews(50);
  newer.resolve(
    response({ ok: true, reviews: [{ ...summaries[0], reference: second }] }),
  );
  await secondPage;
  older.resolve(response({ ok: true, reviews: summaries }));
  await firstPage;
  app.render();
  assert.equal(app.desk().offset, 50);
  assert.deepEqual(
    app.desk().reviews.map((r) => r.reference),
    [second],
  );
});

for (const status of [401, 403]) {
  for (const operation of ["list", "read", "status", "operations"]) {
    test(`${operation} HTTP ${status} clears already displayed detail and operations without exposing raw errors`, async (t) => {
      let deny = false;
      const { app } = fixture(t, (url, options) => {
        const matches =
          operation === "list"
            ? url.endsWith("?offset=25")
            : operation === "status"
              ? options.method === "PATCH"
              : operation === "operations"
                ? url === "/api/staff/operations/"
                : url === `/api/staff/reviews/${second}/`;
        if (deny && matches)
          return response(
            { ok: false, message: "PRIVATE SYNTHETIC PROVIDER BODY" },
            status,
          );
      });
      await ready(app);
      await app.desk().openReview(first);
      app.render();
      assert.ok(app.desk().operations);
      deny = true;
      if (operation === "list") await app.desk().loadReviews(25);
      else if (operation === "status") await app.desk().updateStatus("closed");
      else if (operation === "operations") await app.desk().loadOperations();
      else await app.desk().openReview(second);
      app.render();
      assertCleared(app);
      assert.doesNotMatch(app.text(), /PRIVATE SYNTHETIC PROVIDER BODY/);
    });
  }
}

test("a non-JSON authorization denial still clears private memory", async (t) => {
  const { app } = fixture(t, (url) => {
    if (url === `/api/staff/reviews/${second}/`)
      return new Response("synthetic non-JSON error", { status: 401 });
  });
  await ready(app);
  await app.desk().openReview(first);
  app.render();
  await app.desk().openReview(second);
  app.render();
  assertCleared(app);
  assert.doesNotMatch(app.text(), /synthetic non-JSON error/);
});

test("stale MFA factor metadata cannot restore verification after sign-out", async (t) => {
  const factors = deferred();
  let deny = false;
  const { app } = fixture(t, (url) => {
    if (deny && url === "/api/staff/operations/")
      return response({ ok: false, mfaRequired: true }, 403);
    if (url === "/api/staff/mfa/") return factors.promise;
  });
  await ready(app);
  deny = true;
  const checking = app.desk().loadOperations();
  await settle();
  await app.desk().logout();
  factors.resolve(response({ ok: true, factors: [factor] }));
  await checking;
  app.render();
  assertCleared(app);
  assert.equal(app.button("Verify MFA"), undefined);
});

test("stale MFA metadata cannot replace a newer session's factors", async (t) => {
  const oldFactors = deferred();
  let factorCalls = 0;
  const { app } = fixture(t, (url, options) => {
    if (url === "/api/staff/auth/" && options.method !== "POST")
      return response({ ok: true, mfaRequired: true });
    if (url === "/api/staff/mfa/" && options.method !== "POST")
      return ++factorCalls === 1
        ? oldFactors.promise
        : response({
            ok: true,
            factors: [{ ...factor, name: "Newer authenticator" }],
          });
    if (url === "/api/staff/mfa/" && options.method === "POST")
      return response({ ok: true, message: "MFA verified." });
  });
  await ready(app);
  const event = syntheticForm(t, {
    factorId: "synthetic-factor",
    code: "synthetic-code",
  });
  await app.desk().verify(event);
  app.render();
  assert.match(app.text(), /Newer authenticator/);
  oldFactors.resolve(response({ ok: true, factors: [factor] }));
  await settle();
  app.render();
  assert.match(app.text(), /Newer authenticator/);
  assert.doesNotMatch(app.text(), /Existing authenticator/);
});

test("private synthetic enrollment is cleared on auth loss and a late enrollment cannot restore it", async (t) => {
  let enrollmentCalls = 0;
  const lateEnrollment = deferred();
  const { app } = fixture(t, (url, options) => {
    if (url === "/api/staff/auth/" && options.method !== "POST")
      return response({ ok: true, mfaRequired: true });
    if (url === "/api/staff/mfa/" && options.method !== "POST")
      return response({ ok: true, factors: [] });
    if (url === "/api/staff/mfa/" && options.method === "POST") {
      const action = JSON.parse(options.body).action;
      if (action === "verify")
        return response(
          { ok: false, message: "PRIVATE SYNTHETIC PROVIDER BODY" },
          403,
        );
      return ++enrollmentCalls === 1
        ? response({
            ok: true,
            factorId: "synthetic-factor",
            secret: "synthetic-not-an-authenticator-seed",
            qrCode: "<svg></svg>",
          })
        : lateEnrollment.promise;
    }
  });
  await ready(app);
  await app.button("Enroll an authenticator").props.onClick();
  app.render();
  assert.match(app.text(), /synthetic-not-an-authenticator-seed/);
  assert.ok(
    app.find(
      (n) => n.type === "img" && n.props.src.startsWith("data:image/svg+xml"),
    ),
  );
  const enrolling = app.desk().enroll();
  const event = syntheticForm(t, { code: "synthetic-code" });
  await app.desk().verify(event);
  lateEnrollment.resolve(
    response({
      ok: true,
      factorId: "synthetic-factor",
      secret: "stale-synthetic-non-seed",
    }),
  );
  await enrolling;
  app.render();
  assertCleared(app);
  assert.doesNotMatch(
    app.text(),
    /authenticator-seed|stale-synthetic|PRIVATE SYNTHETIC/,
  );
});

test("successful synthetic MFA verification removes enrollment and loads protected reviews", async (t) => {
  let verified = false;
  const { app } = fixture(t, (url, options) => {
    if (url === "/api/staff/auth/" && options.method !== "POST")
      return response({ ok: true, mfaRequired: !verified });
    if (url === "/api/staff/mfa/" && options.method !== "POST")
      return response({ ok: true, factors: [] });
    if (url === "/api/staff/mfa/" && options.method === "POST") {
      if (JSON.parse(options.body).action === "verify") {
        verified = true;
        return response({ ok: true, message: "MFA verified." });
      }
      return response({
        ok: true,
        factorId: "synthetic-factor",
        secret: "synthetic-non-seed",
      });
    }
  });
  await ready(app);
  await app.desk().enroll();
  app.render();
  const event = syntheticForm(t, { code: "synthetic-code" });
  await app.find((n) => n.type === "form").props.onSubmit(event);
  await ready(app);
  assert.equal(event.currentTarget.resets, 1);
  assert.equal(app.desk().state, "reviews");
  assert.equal(app.desk().enrollment, undefined);
  assert.doesNotMatch(app.text(), /synthetic-non-seed/);
});

test("late failed reads and raw operation/provider errors are not displayed", async (t) => {
  const pending = deferred();
  let operationCalls = 0;
  const { app } = fixture(t, (url) => {
    if (url === `/api/staff/reviews/${first}/`) return pending.promise;
    if (url === "/api/staff/operations/" && ++operationCalls > 1)
      return response(
        { ok: false, message: "PRIVATE SYNTHETIC PROVIDER BODY" },
        503,
      );
  });
  await ready(app);
  const older = app.desk().openReview(first);
  await app.desk().openReview(second);
  pending.reject(new Error("PRIVATE SYNTHETIC PROVIDER BODY"));
  await older;
  await app.desk().loadOperations();
  app.render();
  assert.equal(app.desk().review.reference, second);
  assert.match(
    app.text(),
    /Operations status is unavailable. Refresh to try again./,
  );
  assert.doesNotMatch(
    app.text(),
    /PRIVATE SYNTHETIC|The review could not be loaded/,
  );
});

for (const operation of ["list", "read", "status", "operations"]) {
  test(`late ${operation} success cannot restore records after another request loses authorization`, async (t) => {
    const pending = deferred();
    let delay = false;
    const { app } = fixture(t, (url, options) => {
      const matches =
        operation === "list"
          ? url.endsWith("?offset=25")
          : operation === "status"
            ? options.method === "PATCH"
            : operation === "operations"
              ? url === "/api/staff/operations/"
              : url === `/api/staff/reviews/${second}/`;
      if (delay && matches) return pending.promise;
      if (delay && url.endsWith("?offset=50"))
        return response({ ok: false }, 401);
    });
    await ready(app);
    await app.desk().openReview(first);
    app.render();
    delay = true;
    const work =
      operation === "list"
        ? app.desk().loadReviews(25)
        : operation === "status"
          ? app.desk().updateStatus("closed")
          : operation === "operations"
            ? app.desk().loadOperations()
            : app.desk().openReview(second);
    await app.desk().loadReviews(50);
    pending.resolve(
      response({
        ok: true,
        reviews: summaries,
        review: savedReview(second),
        operations: metadata,
      }),
    );
    await work;
    app.render();
    assertCleared(app);
  });
}

test("the newest operations refresh wins over an older metadata snapshot", async (t) => {
  const older = deferred();
  const newer = deferred();
  let refreshCalls = 0;
  const { app } = fixture(t, (url) => {
    if (url === "/api/staff/operations/" && ++refreshCalls > 1)
      return refreshCalls === 2 ? older.promise : newer.promise;
  });
  await ready(app);
  const firstRefresh = app.desk().loadOperations();
  const secondRefresh = app.desk().loadOperations();
  newer.resolve(
    response({ ok: true, operations: { ...metadata, storageEnabled: true } }),
  );
  await secondRefresh;
  older.resolve(response({ ok: true, operations: metadata }));
  await firstRefresh;
  app.render();
  assert.equal(app.desk().operations.storageEnabled, true);
  assert.equal(app.desk().operationsBusy, false);
});

test("the newest status request wins for the same selected review", async (t) => {
  const older = deferred();
  const newer = deferred();
  let patches = 0;
  const { app } = fixture(t, (_url, options) => {
    if (options.method === "PATCH")
      return ++patches === 1 ? older.promise : newer.promise;
  });
  await ready(app);
  await app.desk().openReview(first);
  app.render();
  const firstUpdate = app.desk().updateStatus("reviewing");
  const secondUpdate = app.desk().updateStatus("closed");
  newer.resolve(response({ ok: true, message: "Review status updated." }));
  await secondUpdate;
  older.resolve(response({ ok: true, message: "Review status updated." }));
  await firstUpdate;
  app.render();
  assert.equal(app.desk().review.status, "closed");
});

test("factor-loading denial fails closed rather than displaying enrollment", async (t) => {
  const { app } = fixture(t, (url) => {
    if (url === "/api/staff/auth/")
      return response({ ok: true, mfaRequired: true });
    if (url === "/api/staff/mfa/")
      return response(
        { ok: false, message: "PRIVATE SYNTHETIC PROVIDER BODY" },
        403,
      );
  });
  await ready(app);
  assertCleared(app);
  assert.equal(app.button("Enroll an authenticator"), undefined);
  assert.doesNotMatch(app.text(), /PRIVATE SYNTHETIC/);
});

test("failed sign-out still discards protected memory and reports only the fixed recovery copy", async (t) => {
  const { app } = fixture(t, (url, options) => {
    if (url === "/api/staff/auth/" && options.method === "POST")
      return response(
        { ok: false, message: "PRIVATE SYNTHETIC PROVIDER BODY" },
        503,
      );
  });
  await ready(app);
  await app.desk().openReview(first);
  app.render();
  await app.button("Sign out").props.onClick();
  app.render();
  assertCleared(app);
  assert.match(
    app.text(),
    /Sign-out could not be confirmed. Close this browser and contact the administrator./,
  );
  assert.doesNotMatch(app.text(), /PRIVATE SYNTHETIC/);
});

test("password-accepted session failure retains the existing Preview guidance", async (t) => {
  const { app } = fixture(t, (url, options) => {
    if (url === "/api/staff/auth/")
      return options.method === "POST"
        ? response({ ok: true, message: "Staff login verified." })
        : response({ ok: false }, 401);
  });
  await ready(app);
  const event = syntheticForm(t, {
    email: "synthetic@example.invalid",
    password: "synthetic-not-a-real-credential",
  });
  await app.find((n) => n.type === "form").props.onSubmit(event);
  app.render();
  assertCleared(app);
  assert.match(
    app.text(),
    /Your password was accepted, but this browser did not retain the sign-in session/,
  );
});

for (const status of [401, 403]) {
  test(`superseded read A HTTP ${status} clears access before pending newer read B succeeds`, async (t) => {
    const older = deferred();
    const newer = deferred();
    const { app } = fixture(t, (url) => {
      if (url === `/api/staff/reviews/${first}/`) return older.promise;
      if (url === `/api/staff/reviews/${second}/`) return newer.promise;
    });
    await ready(app);
    const firstRead = app.desk().openReview(first);
    const secondRead = app.desk().openReview(second);
    older.resolve(response({ ok: false }, status));
    await firstRead;
    app.render();
    assertCleared(app);
    assert.equal(app.desk().busy, false);
    newer.resolve(
      response({
        ok: true,
        review: savedReview(second, "Synthetic second brief"),
      }),
    );
    await secondRead;
    app.render();
    assertCleared(app);
    assert.equal(app.desk().busy, false);
  });

  test(`pending status HTTP ${status} still clears access after a new selection`, async (t) => {
    const patch = deferred();
    const { app, calls } = fixture(t, (_url, options) => {
      if (options.method === "PATCH") return patch.promise;
    });
    await ready(app);
    await app.desk().openReview(first);
    app.render();
    const updating = app.desk().updateStatus("closed");
    await app.desk().openReview(second);
    app.render();
    assert.equal(app.desk().review.reference, second);
    const count = calls.length;
    patch.resolve(response({ ok: false }, status));
    await updating;
    app.render();
    assertCleared(app);
    assert.equal(calls.length, count);
    assert.equal(app.desk().busy, false);
  });

  for (const operation of ["list", "operations", "status"]) {
    test(`superseded ${operation} HTTP ${status} invalidates a pending newer success`, async (t) => {
      const older = deferred();
      const newer = deferred();
      let delay = false;
      let requests = 0;
      const { app } = fixture(t, (url, options) => {
        const matches =
          operation === "list"
            ? url.includes("?offset=")
            : operation === "status"
              ? options.method === "PATCH"
              : url === "/api/staff/operations/";
        if (delay && matches)
          return ++requests === 1 ? older.promise : newer.promise;
      });
      await ready(app);
      await app.desk().openReview(first);
      app.render();
      delay = true;
      const firstRequest =
        operation === "list"
          ? app.desk().loadReviews(25)
          : operation === "status"
            ? app.desk().updateStatus("reviewing")
            : app.desk().loadOperations();
      const secondRequest =
        operation === "list"
          ? app.desk().loadReviews(50)
          : operation === "status"
            ? app.desk().updateStatus("closed")
            : app.desk().loadOperations();
      older.resolve(response({ ok: false }, status));
      await firstRequest;
      app.render();
      assertCleared(app);
      newer.resolve(
        response({ ok: true, reviews: summaries, operations: metadata }),
      );
      await secondRequest;
      app.render();
      assertCleared(app);
      assert.equal(app.desk().busy, false);
    });
  }

  for (const action of ["enroll", "verify"]) {
    test(`superseded MFA ${action} HTTP ${status} clears access and discards newer enrollment`, async (t) => {
      const older = deferred();
      const newer = deferred();
      let requests = 0;
      const { app } = fixture(t, (url, options) => {
        if (url === "/api/staff/mfa/" && options.method === "POST")
          return ++requests === 1 ? older.promise : newer.promise;
      });
      await ready(app);
      const event = syntheticForm(t, { code: "synthetic-code" });
      const firstAction =
        action === "enroll" ? app.desk().enroll() : app.desk().verify(event);
      const secondAction = app.desk().enroll();
      older.resolve(response({ ok: false }, status));
      await firstAction;
      app.render();
      assertCleared(app);
      newer.resolve(
        response({
          ok: true,
          factorId: "synthetic-factor",
          secret: "stale-synthetic-non-seed",
        }),
      );
      await secondAction;
      app.render();
      assertCleared(app);
      assert.equal(app.desk().busy, false);
      assert.doesNotMatch(app.text(), /stale-synthetic/);
    });
  }

  for (const operation of [
    "list",
    "read",
    "status",
    "operations",
    "session",
    "mfa",
    "action",
  ]) {
    test(`old-epoch ${operation} HTTP ${status} cannot eject a newly verified login/session`, async (t) => {
      const pending = deferred();
      let delay = false;
      const { app } = fixture(t, (url, options) => {
        const matches =
          operation === "list"
            ? url.endsWith("?offset=25")
            : operation === "read"
              ? url === `/api/staff/reviews/${second}/`
              : operation === "status"
                ? options.method === "PATCH"
                : operation === "operations"
                  ? url === "/api/staff/operations/"
                  : operation === "session"
                    ? url === "/api/staff/auth/" && options.method !== "POST"
                    : url === "/api/staff/mfa/" &&
                      (operation === "action"
                        ? options.method === "POST"
                        : options.method !== "POST");
        if (delay && matches) return pending.promise;
        if (delay && operation === "mfa" && url.endsWith("?offset=50"))
          return response({ ok: false, mfaRequired: true }, 403);
      });
      await ready(app);
      await app.desk().openReview(first);
      app.render();
      delay = true;
      const event = syntheticForm(t, {
        email: "synthetic@example.invalid",
        password: "synthetic-not-a-real-credential",
        factorId: "synthetic-factor",
        code: "synthetic-code",
      });
      const oldRequest =
        operation === "list"
          ? app.desk().loadReviews(25)
          : operation === "read"
            ? app.desk().openReview(second)
            : operation === "status"
              ? app.desk().updateStatus("closed")
              : operation === "operations"
                ? app.desk().loadOperations()
                : operation === "session"
                  ? app.desk().verify(event)
                  : operation === "mfa"
                    ? app.desk().loadReviews(50)
                    : app.desk().enroll();
      await settle();
      delay = false;
      const signingIn = app.desk().login(event);
      app.render();
      await signingIn;
      await ready(app);
      await app.desk().openReview(first);
      app.render();
      assert.equal(app.desk().state, "reviews");
      assert.ok(app.desk().operations);
      pending.resolve(response({ ok: false, mfaRequired: true }, status));
      await oldRequest;
      app.render();
      assert.equal(app.desk().state, "reviews");
      assert.equal(app.desk().review.reference, first);
      assert.equal(app.desk().reviews.length, 25);
      assert.ok(app.desk().operations);
      assert.equal(app.button("Sign in"), undefined);
      assert.equal(app.button("Verify MFA"), undefined);
      assert.equal(app.desk().busy, false);
    });
  }
}

for (const operation of ["list", "read", "status"]) {
  test(`superseded ${operation} retains the existing non-HTTP MFA-required containment predicate`, async (t) => {
    const older = deferred();
    const newer = deferred();
    let delay = false;
    let requests = 0;
    const { app } = fixture(t, (url, options) => {
      const matches =
        operation === "list"
          ? url.includes("?offset=")
          : operation === "status"
            ? options.method === "PATCH"
            : url === `/api/staff/reviews/${first}/` ||
              url === `/api/staff/reviews/${second}/`;
      if (delay && matches)
        return ++requests === 1 ? older.promise : newer.promise;
    });
    await ready(app);
    await app.desk().openReview(first);
    app.render();
    delay = true;
    const firstRequest =
      operation === "list"
        ? app.desk().loadReviews(25)
        : operation === "status"
          ? app.desk().updateStatus("reviewing")
          : app.desk().openReview(first);
    const secondRequest =
      operation === "list"
        ? app.desk().loadReviews(50)
        : operation === "status"
          ? app.desk().updateStatus("closed")
          : app.desk().openReview(second);
    older.resolve(response({ ok: true, mfaRequired: true }));
    await firstRequest;
    app.render();
    assert.equal(app.desk().state, "mfa");
    assert.equal(app.desk().review, undefined);
    assert.deepEqual(app.desk().reviews, []);
    assert.equal(app.desk().operations, undefined);
    assert.match(app.text(), /Existing authenticator/);
    newer.resolve(
      response({
        ok: true,
        reviews: summaries,
        review: savedReview(second),
      }),
    );
    await secondRequest;
    app.render();
    assert.equal(app.desk().state, "mfa");
    assert.equal(app.desk().review, undefined);
    assert.deepEqual(app.desk().reviews, []);
    assert.equal(app.desk().busy, false);
  });
}

for (const status of [401, 403]) {
  test(`superseded read malformed HTTP ${status} denial retains its status and clears access`, async (t) => {
    const older = deferred();
    const newer = deferred();
    const { app } = fixture(t, (url) => {
      if (url === `/api/staff/reviews/${first}/`) return older.promise;
      if (url === `/api/staff/reviews/${second}/`) return newer.promise;
    });
    await ready(app);
    const firstRead = app.desk().openReview(first);
    const secondRead = app.desk().openReview(second);
    older.resolve(new Response("PRIVATE SYNTHETIC MALFORMED BODY", { status }));
    await firstRead;
    app.render();
    assertCleared(app);
    newer.resolve(response({ ok: true, review: savedReview(second) }));
    await secondRead;
    app.render();
    assertCleared(app);
    assert.doesNotMatch(app.text(), /PRIVATE SYNTHETIC MALFORMED BODY/);
  });
}

for (const status of [401, 403]) {
  for (const action of ["login", "logout"]) {
    test(`superseded ${action} HTTP ${status} still revokes same-epoch action access`, async (t) => {
      const pending = deferred();
      const { app, calls } = fixture(t, (url, options) => {
        if (url === "/api/staff/auth/" && options.method === "POST")
          return pending.promise;
        if (url === "/api/staff/mfa/" && options.method === "POST")
          return response({
            ok: true,
            factorId: "synthetic-factor",
            secret: "synthetic-newer-action-non-seed",
          });
      });
      await ready(app);
      const event = syntheticForm(t, {
        email: "synthetic@example.invalid",
        password: "synthetic-not-a-real-credential",
      });
      const older =
        action === "login" ? app.desk().login(event) : app.desk().logout();
      await app.desk().enroll();
      app.render();
      assert.equal(
        app.desk().enrollment.secret,
        "synthetic-newer-action-non-seed",
      );
      const count = calls.length;
      pending.resolve(response({ ok: false }, status));
      await older;
      app.render();
      assertCleared(app);
      assert.equal(app.desk().busy, false);
      assert.equal(calls.length, count);
    });
  }
}

test("superseded enrollment success cannot replace newer enrollment or clear its busy state", async (t) => {
  const older = deferred();
  const newer = deferred();
  let requests = 0;
  const { app } = fixture(t, (url, options) => {
    if (url === "/api/staff/mfa/" && options.method === "POST")
      return ++requests === 1 ? older.promise : newer.promise;
  });
  await ready(app);
  const firstAction = app.desk().enroll();
  const secondAction = app.desk().enroll();
  older.resolve(
    response({
      ok: true,
      factorId: "synthetic-older-factor",
      secret: "synthetic-older-non-seed",
    }),
  );
  await firstAction;
  app.render();
  assert.equal(app.desk().enrollment, undefined);
  assert.equal(app.desk().busy, true);
  newer.resolve(
    response({
      ok: true,
      factorId: "synthetic-newer-factor",
      secret: "synthetic-newer-non-seed",
    }),
  );
  await secondAction;
  app.render();
  assert.equal(app.desk().enrollment.factorId, "synthetic-newer-factor");
  assert.equal(app.desk().enrollment.secret, "synthetic-newer-non-seed");
  assert.equal(app.desk().busy, false);
});

for (const enabled of [false, true]) {
  test(`operations display separates configured delivery from dispatch ${enabled ? "on" : "off"}`, async () => {
    const oldFetch = globalThis.fetch;
    const oldWindow = globalThis.window;
    globalThis.window = { location: { search: "" } };
    globalThis.fetch = async (url) => {
      if (url === "/api/staff/auth/")
        return response({ ok: true, mfaRequired: false });
      if (url.startsWith("/api/staff/reviews/"))
        return response({ ok: true, reviews: [] });
      if (url === "/api/staff/operations/")
        return response({
          ok: true,
          operations: {
            ...metadata,
            deliveryConfigured: true,
            notificationDispatchEnabled: enabled,
          },
        });
      throw new Error("Unexpected synthetic endpoint");
    };
    try {
      const app = harness();
      app.render();
      await settle();
      app.render();
      await settle();
      app.render();
      assert.match(
        app.text(),
        /Configured — execution and delivery not verified/,
      );
      assert.match(
        app.text(),
        enabled
          ? /Enabled — scheduler and inbox receipt still need verification/
          : /Disabled — worker leaves queued jobs untouched/,
      );
      assert.match(
        app.text(),
        /Unknown — cannot be verified from configuration/,
      );
      app.unmount();
    } finally {
      globalThis.fetch = oldFetch;
      globalThis.window = oldWindow;
    }
  });
}
