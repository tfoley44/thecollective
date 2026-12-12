import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const compiled = mkdtempSync(join(tmpdir(), "foley-studio-backend-"));
execFileSync(
  process.execPath,
  [
    join(root, "node_modules/typescript/bin/tsc"),
    join(root, "lib/studio-db.ts"),
    join(root, "lib/studio-leads.ts"),
    join(root, "lib/studio-staff.ts"),
    "--module",
    "commonjs",
    "--moduleResolution",
    "node",
    "--target",
    "es2022",
    "--strict",
    "--skipLibCheck",
    "--esModuleInterop",
    "--outDir",
    compiled,
  ],
  { cwd: root },
);
symlinkSync(join(root, "node_modules"), join(compiled, "node_modules"), "dir");
const require = createRequire(import.meta.url);
const db = require(join(compiled, "studio-db.js"));
const leads = require(join(compiled, "studio-leads.js"));
const staff = require(join(compiled, "studio-staff.js"));
const shared = require(join(compiled, "idea-studio.js"));
after(() => rmSync(compiled, { recursive: true, force: true }));
const env = {
  NODE_ENV: "test",
  STUDIO_STORAGE_ENABLED: "true",
  STUDIO_NOTIFICATIONS_ENABLED: "true",
  STUDIO_SUPABASE_URL: "https://synthetic.supabase.invalid",
  STUDIO_SUPABASE_SERVICE_KEY: "synthetic-service-key",
  STUDIO_SUPABASE_PUBLISHABLE_KEY: "synthetic-publishable-key",
  STUDIO_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  STUDIO_EMAIL_HMAC_KEY: Buffer.alloc(32, 2).toString("base64"),
  STUDIO_WORKER_SECRET: "synthetic-worker-secret-32-characters-minimum",
  STUDIO_SITE_URL: "https://studio.example",
  RESEND_API_KEY: "synthetic-resend-key",
  INQUIRY_FROM_EMAIL: "studio@example.com",
};
const submission = {
  requestId: "11111111-1111-4111-8111-111111111111",
  name: "Synthetic Customer",
  email: "customer@example.com",
  company: "Synthetic company",
  mode: "idea",
  source: "manual",
  brief: shared.createManualBrief(
    shared.studioInputSchema.parse({
      mode: "idea",
      description: "A synthetic brief for automated tests only.",
    }),
  ),
  marketingOptIn: false,
  privacyAccepted: true,
  website: "",
};
const request = (
  body = submission,
  headers = {},
  method = "POST",
  path = "idea-studio/reviews/",
) =>
  new Request(`https://studio.example/api/${path}`, {
    method,
    headers: {
      origin: "https://studio.example",
      "content-type": "application/json",
      ...headers,
    },
    ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
  });
const noNetwork = async () => {
  throw new Error("Unexpected outbound network request");
};
function mockDB() {
  const calls = [],
    saved = new Map(),
    consent = new Map();
  let allow = true;
  const rpc = async (name, args) => {
    calls.push({ name, args });
    if (name === "studio_take_limit") return allow;
    if (name === "studio_save_review") {
      const previous = saved.get(args.p_request_id);
      if (previous) {
        if (previous.p_payload_hash !== args.p_payload_hash)
          throw new db.StudioDatabaseError("conflict");
        return previous.p_reference;
      }
      saved.set(args.p_request_id, args);
      if (args.p_marketing_opt_in) {
        consent.set(args.p_confirm_hash, { purpose: "confirm", used: false });
        consent.set(args.p_withdraw_hash, { purpose: "withdraw", used: false });
      }
      return args.p_reference;
    }
    if (name === "studio_consume_consent_token") {
      const token = consent.get(args.p_token_hash);
      if (!token || token.used || token.purpose !== args.p_purpose)
        return false;
      token.used = true;
      return true;
    }
    throw new Error(`Unexpected RPC ${name}`);
  };
  return {
    calls,
    saved,
    consent,
    rpc,
    setAllow: (value) => {
      allow = value;
    },
  };
}
function authMock({
  aal = "aal2",
  verified = true,
  claimsVerified = true,
  mismatch = false,
  loggedIn = true,
} = {}) {
  const calls = [];
  let assurance = aal,
    signedIn = loggedIn;
  const factors = [];
  const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const auth = {
    getSession: async () => {
      calls.push("session");
      return {
        data: {
          session: signedIn
            ? {
                access_token: "same-candidate-token",
                user: { id, aal: "aal2" },
              }
            : null,
        },
        error: null,
      };
    },
    getUser: async (token) => {
      calls.push(["user", token]);
      return {
        data: { user: verified ? { id } : null },
        error: verified ? null : { message: "private error" },
      };
    },
    getClaims: async (token) => {
      calls.push(["claims", token]);
      return {
        data: claimsVerified
          ? { claims: { sub: mismatch ? "other-user" : id, aal: assurance } }
          : null,
        error: claimsVerified ? null : { message: "private error" },
      };
    },
    signInWithPassword: async () => {
      signedIn = true;
      return { data: {}, error: null };
    },
    signOut: async () => {
      signedIn = false;
      return { error: null };
    },
    mfa: {
      listFactors: async () => ({
        data: {
          all: factors,
          totp: factors.filter((f) => f.status === "verified"),
        },
        error: null,
      }),
      enroll: async () => {
        const factor = {
          id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          factor_type: "totp",
          status: "unverified",
        };
        factors.push(factor);
        return {
          data: {
            ...factor,
            totp: {
              qr_code: "data:image/svg+xml,test",
              secret: "SYNTHETICSECRET",
            },
          },
          error: null,
        };
      },
      challengeAndVerify: async () => {
        assurance = "aal2";
        factors.forEach((f) => {
          f.status = "verified";
        });
        return { data: {}, error: null };
      },
    },
  };
  return { authClient: { auth }, calls, id };
}
function staffDB({ member = true } = {}) {
  const calls = [];
  const rpc = async (name, args) => {
    calls.push({ name, args });
    if (name === "studio_staff_membership") return member;
    if (name === "studio_take_limit") return true;
    if (name === "studio_staff_list")
      return [
        {
          reference: "22222222-2222-4222-8222-222222222222",
          status: "new",
          created_at: "2026-12-07T00:00:00Z",
        },
      ];
    if (name === "studio_staff_read")
      return {
        reference: args.p_reference,
        request_id: submission.requestId,
        encrypted_snapshot: db.encryptStudioField(
          {
            name: submission.name,
            email: submission.email,
            company: submission.company,
            mode: submission.mode,
            source: submission.source,
            brief: submission.brief,
          },
          `review:${submission.requestId}`,
          env,
        ),
        status: "new",
        created_at: "2026-12-07T00:00:00Z",
        consent_state: "none",
        suppressed: false,
        notification_status: "pending",
      };
    if (name === "studio_staff_status") return true;
    throw new Error(`Unexpected staff RPC ${name}`);
  };
  return { rpc, calls };
}

test("database configuration requires canonical independent 32-byte encryption and HMAC keys", () => {
  assert.equal(db.databaseConfigured(env), true);
  for (const changed of [
    { STUDIO_SUPABASE_URL: undefined },
    { STUDIO_SUPABASE_SERVICE_KEY: "" },
    { STUDIO_ENCRYPTION_KEY: undefined },
    { STUDIO_EMAIL_HMAC_KEY: "not-base64" },
    { STUDIO_ENCRYPTION_KEY: Buffer.alloc(16).toString("base64") },
    { STUDIO_EMAIL_HMAC_KEY: env.STUDIO_ENCRYPTION_KEY },
  ])
    assert.equal(db.databaseConfigured({ ...env, ...changed }), false);
});
test("storage requires a separate default-off launch switch", () => {
  assert.equal(
    leads.studioStorageEnabled({ ...env, STUDIO_STORAGE_ENABLED: undefined }),
    false,
  );
  assert.equal(
    leads.studioStorageEnabled({ ...env, STUDIO_STORAGE_ENABLED: "false" }),
    false,
  );
  assert.equal(
    db.databaseConfigured({ ...env, STUDIO_STORAGE_ENABLED: undefined }),
    true,
  );
});
test("AES-GCM random nonces and authenticated context permit recovery with the original key", () => {
  const a = db.encryptStudioField(submission.brief, "review:test", env),
    b = db.encryptStudioField(submission.brief, "review:test", env);
  assert.notEqual(a.nonce, b.nonce);
  assert.notEqual(a.ciphertext, b.ciphertext);
  assert.deepEqual(
    db.decryptStudioField(a, "review:test", env),
    submission.brief,
  );
  assert.throws(() => db.decryptStudioField(a, "review:other", env));
  assert.throws(() =>
    db.decryptStudioField(a, "review:test", {
      ...env,
      STUDIO_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString("base64"),
    }),
  );
  assert.deepEqual(
    db.decryptStudioField(a, "review:test", env),
    submission.brief,
  );
});
test("envelope version, algorithm, nonce, ciphertext and tag tampering are rejected", () => {
  const field = db.encryptStudioField({ private: "synthetic" }, "context", env);
  for (const changed of [
    { v: 2 },
    { alg: "none" },
    { nonce: "" },
    { tag: Buffer.alloc(16).toString("base64") },
    { ciphertext: "AAAA" },
    { ciphertext: "***" },
  ])
    assert.throws(() =>
      db.decryptStudioField({ ...field, ...changed }, "context", env),
    );
});
test("email normalization and separately keyed identity hashing never produce plaintext identity", () => {
  const identity = db.studioEmailIdentity("  Customer@EXAMPLE.COM  ", env);
  assert.equal(identity, db.studioEmailIdentity("customer@example.com", env));
  assert.match(identity, /^[a-f0-9]{64}$/);
  assert.notEqual(
    identity,
    db.studioEmailIdentity("customer@example.com", {
      ...env,
      STUDIO_EMAIL_HMAC_KEY: Buffer.alloc(32, 3).toString("base64"),
    }),
  );
  assert.throws(() => db.encryptStudioField({}, "test", {}));
});
test("signed random consent tokens are purpose-bound and hashed", () => {
  const confirm = db.createStudioConsentToken("confirm", env),
    second = db.createStudioConsentToken("confirm", env);
  assert.notEqual(confirm, second);
  assert.match(
    db.hashStudioConsentToken(confirm, "confirm", env),
    /^[a-f0-9]{64}$/,
  );
  assert.throws(() => db.hashStudioConsentToken(confirm, "withdraw", env));
  assert.throws(() =>
    db.hashStudioConsentToken(
      confirm.slice(0, -1) + (confirm.endsWith("0") ? "1" : "0"),
      "confirm",
      env,
    ),
  );
});
test("rate-limit RPC hashes input, validates scope and fails closed on malformed replies", async () => {
  let args;
  assert.equal(
    await db.takeStudioLimitWithRPC(
      "synthetic-IP",
      "ai",
      4,
      600,
      async (_name, a) => {
        args = a;
        return true;
      },
    ),
    true,
  );
  assert.match(args.p_key, /^[a-f0-9]{64}$/);
  assert.notEqual(args.p_key, "synthetic-IP");
  await assert.rejects(
    db.takeStudioLimitWithRPC("key", "invalid scope", 4, 600, noNetwork),
  );
  await assert.rejects(
    db.takeStudioLimitWithRPC("key", "ai", 4, 600, async () => "true"),
  );
});
test("public limiter has no in-memory fallback when production is unconfigured", async () => {
  const names = [
    "STUDIO_SUPABASE_URL",
    "STUDIO_SUPABASE_SERVICE_KEY",
    "STUDIO_ENCRYPTION_KEY",
    "STUDIO_EMAIL_HMAC_KEY",
  ];
  const previous = names.map((n) => process.env[n]);
  names.forEach((n) => delete process.env[n]);
  try {
    await assert.rejects(
      db.takeStudioLimit("network", "ai", 5, 600),
      (e) => e.code === "unconfigured",
    );
  } finally {
    names.forEach((n, i) => {
      if (previous[i] === undefined) delete process.env[n];
      else process.env[n] = previous[i];
    });
  }
});
test("secure review commits only encrypted final snapshot plus explicit consent and notification RPC", async () => {
  const mock = mockDB();
  const response = await leads.handleStudioReview(request(), {
    env,
    rpc: mock.rpc,
    fetcher: noNetwork,
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.ok, true);
  assert.match(data.reference, /^[a-f0-9-]{36}$/);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const saved = mock.calls.find((c) => c.name === "studio_save_review").args;
  assert.equal(saved.p_consent_text, shared.MARKETING_TEXT);
  assert.equal(saved.p_consent_version, shared.CONSENT_VERSION);
  assert.equal(saved.p_marketing_opt_in, false);
  assert.ok(!JSON.stringify(saved).includes(submission.name));
  assert.ok(!JSON.stringify(saved).includes(submission.email));
  assert.ok(!JSON.stringify(saved).includes(submission.brief.summary));
  const snapshot = db.decryptStudioField(
    saved.p_snapshot,
    `review:${submission.requestId}`,
    env,
  );
  assert.deepEqual(snapshot.brief, submission.brief);
  assert.deepEqual(Object.keys(snapshot).sort(), [
    "brief",
    "company",
    "email",
    "mode",
    "name",
    "source",
  ]);
});
test("all three paths and explicitly edited final briefs can be saved without AI calls", async () => {
  for (const mode of shared.studioModes) {
    const mock = mockDB();
    const edited = {
      ...submission.brief,
      summary: "Visitor-approved edited synthetic snapshot.",
    };
    const response = await leads.handleStudioReview(
      request({ ...submission, mode, brief: edited }),
      { env, rpc: mock.rpc, fetcher: noNetwork },
    );
    assert.equal(response.status, 200);
    const saved = mock.calls.find((c) => c.name === "studio_save_review").args;
    assert.equal(
      db.decryptStudioField(
        saved.p_snapshot,
        `review:${submission.requestId}`,
        env,
      ).brief.summary,
      edited.summary,
    );
  }
});
test("same-ID same-payload retries reuse reference; changed payload returns conflict", async () => {
  const mock = mockDB();
  const first = await leads.handleStudioReview(request(), {
      env,
      rpc: mock.rpc,
    }),
    retry = await leads.handleStudioReview(request(), { env, rpc: mock.rpc });
  assert.equal((await first.json()).reference, (await retry.json()).reference);
  assert.equal(mock.saved.size, 1);
  const changed = await leads.handleStudioReview(
    request({ ...submission, name: "Changed synthetic name" }),
    { env, rpc: mock.rpc },
  );
  assert.equal(changed.status, 409);
  assert.equal((await changed.json()).ok, false);
});
test("unconfigured/off storage never writes, even with otherwise valid services", async () => {
  for (const testEnv of [{}, { ...env, STUDIO_STORAGE_ENABLED: undefined }]) {
    const response = await leads.handleStudioReview(request(), {
      env: testEnv,
      rpc: noNetwork,
    });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).ok, false);
  }
});
test("database errors never report saved success or leak provider details", async () => {
  const response = await leads.handleStudioReview(request(), {
    env,
    rpc: async (name) => {
      if (name === "studio_take_limit") return true;
      throw new Error("secret customer@example.com internal error");
    },
  });
  assert.equal(response.status, 503);
  assert.ok(!(await response.text()).includes("customer@example.com"));
});
test("honeypot, missing approval, transcript, marketing string and invalid fields are rejected", async () => {
  for (const changed of [
    { website: "spam" },
    { privacyAccepted: false },
    { marketingOptIn: "true" },
    { email: "bad" },
    { name: "x" },
    { requestId: "bad" },
    { history: ["Confidential prompt history"] },
    { brief: { ...submission.brief, title: "" } },
    { to: "attacker@example.com" },
  ]) {
    const response = await leads.handleStudioReview(
      request({ ...submission, ...changed }),
      { env, rpc: noNetwork },
    );
    assert.equal(response.status, 400);
    assert.equal((await response.json()).ok, false);
  }
});
test("review method, origin, media type and body limits are enforced", async () => {
  assert.equal(
    (
      await leads.handleStudioReview(request(submission, {}, "GET"), {
        env,
        rpc: noNetwork,
      })
    ).status,
    405,
  );
  assert.equal(
    (
      await leads.handleStudioReview(
        request(submission, { origin: "https://evil.example" }),
        { env, rpc: noNetwork },
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await leads.handleStudioReview(
        request(submission, { "sec-fetch-site": "cross-site" }),
        { env, rpc: noNetwork },
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await leads.handleStudioReview(
        request(submission, { "content-type": "text/plain" }),
        { env, rpc: noNetwork },
      )
    ).status,
    415,
  );
  assert.equal(
    (
      await leads.handleStudioReview(
        request({
          ...submission,
          company: "x".repeat(shared.STUDIO_REVIEW_MAX_BYTES + 1),
        }),
        { env, rpc: noNetwork },
      )
    ).status,
    413,
  );
  const malformed = new Request(
    "https://studio.example/api/idea-studio/reviews/",
    {
      method: "POST",
      headers: {
        origin: env.STUDIO_SITE_URL,
        "content-type": "application/json",
      },
      body: "{broken",
    },
  );
  assert.equal(
    (await leads.handleStudioReview(malformed, { env, rpc: noNetwork })).status,
    400,
  );
});
test("review rate-limit denial never reaches ingestion", async () => {
  const mock = mockDB();
  mock.setAllow(false);
  const response = await leads.handleStudioReview(request(), {
    env,
    rpc: mock.rpc,
  });
  assert.equal(response.status, 429);
  assert.equal(mock.saved.size, 0);
});
test("consent GET is scanner-safe: generic action page, no consumption and no URL token", () => {
  for (const purpose of ["confirm", "withdraw"]) {
    const response = leads.studioConsentPage(purpose);
    assert.equal(response.status, 200);
    assert.match(
      response.headers.get("content-security-policy"),
      /form-action 'self'/,
    );
    assert.match(response.headers.get("cache-control"), /no-store/);
  }
});
test("consent POST validates signature, consumes once, and withdrawal works with storage switch off", async () => {
  const mock = mockDB();
  const confirm = db.createStudioConsentToken("confirm", env),
    withdraw = db.createStudioConsentToken("withdraw", env);
  mock.consent.set(db.hashStudioConsentToken(confirm, "confirm", env), {
    purpose: "confirm",
    used: false,
  });
  mock.consent.set(db.hashStudioConsentToken(withdraw, "withdraw", env), {
    purpose: "withdraw",
    used: false,
  });
  const call = (token, purpose, testEnv = env) =>
    leads.handleStudioConsent(
      request({ token }, {}, "POST", `idea-studio/consent/${purpose}/`),
      purpose,
      { env: testEnv, rpc: mock.rpc },
    );
  assert.equal((await call(confirm, "confirm")).status, 200);
  assert.equal((await call(confirm, "confirm")).status, 400);
  assert.equal((await call(confirm, "withdraw")).status, 400);
  assert.equal(
    (
      await call(withdraw, "withdraw", {
        ...env,
        STUDIO_STORAGE_ENABLED: "false",
      })
    ).status,
    200,
  );
});
test("worker is authenticated and leaves queued jobs untouched until configured", async () => {
  assert.equal(
    (
      await leads.handleStudioWorker(request({}, {}, "GET"), {
        env,
        rpc: noNetwork,
      })
    ).status,
    405,
  );
  assert.equal(
    (await leads.handleStudioWorker(request({}), { env, rpc: noNetwork }))
      .status,
    401,
  );
  assert.equal(
    (
      await leads.handleStudioWorker(
        request({}, { authorization: `Bearer ${env.STUDIO_WORKER_SECRET}` }),
        {
          env: { ...env, RESEND_API_KEY: undefined },
          rpc: noNetwork,
          fetcher: noNetwork,
        },
      )
    ).status,
    503,
  );
});
test("independent dispatch switch blocks claims and mail even with complete worker credentials", async () => {
  for (const value of [undefined, "false", "TRUE", " true", "1", ""]) {
    const testEnv = { ...env, STUDIO_NOTIFICATIONS_ENABLED: value };
    assert.equal(leads.studioNotificationsConfigured(testEnv), true);
    assert.equal(leads.studioNotificationDispatchEnabled(testEnv), false);
    const response = await leads.handleStudioWorker(
      request({}, { authorization: `Bearer ${env.STUDIO_WORKER_SECRET}` }),
      { env: testEnv, rpc: noNetwork, fetcher: noNetwork },
    );
    assert.equal(response.status, 503);
    assert.match((await response.json()).message, /dispatch is disabled/);
    const denied = await leads.handleStudioWorker(request({}), {
      env: testEnv,
      rpc: noNetwork,
      fetcher: noNetwork,
    });
    assert.equal(denied.status, 401);
  }
});

test("enabled team-worker can process an empty batch with public saving disabled", async () => {
  const calls = [];
  const response = await leads.handleStudioWorker(
    request({}, { authorization: `Bearer ${env.STUDIO_WORKER_SECRET}` }),
    {
      env: { ...env, STUDIO_STORAGE_ENABLED: "false" },
      rpc: async (name, args) => {
        calls.push({ name, args });
        return [];
      },
      fetcher: noNetwork,
    },
  );
  assert.equal(response.status, 200);
  assert.deepEqual(calls, [
    {
      name: "studio_claim_notification_jobs",
      args: { p_limit: 1, p_lease_seconds: 120 },
    },
  ]);
  assert.deepEqual(await response.json(), {
    ok: true,
    message:
      "Notification batch processed. Provider acceptance does not guarantee inbox delivery.",
    accepted: 0,
    retry: 0,
    marketingDispatchEnabled: false,
  });
});
test("worker sends minimal fixed-recipient mail with durable per-job idempotency and no confidential brief", async () => {
  const job = {
    id: "33333333-3333-4333-8333-333333333333",
    lease_token: "44444444-4444-4444-8444-444444444444",
    review_reference: "22222222-2222-4222-8222-222222222222",
    attempts: 1,
  };
  let outgoing, finished;
  const rpc = async (name, args) => {
    if (name === "studio_claim_notification_jobs") return [job];
    if (name === "studio_finish_notification_job") {
      finished = args;
      return true;
    }
    throw new Error(name);
  };
  const response = await leads.handleStudioWorker(
    request({}, { authorization: `Bearer ${env.STUDIO_WORKER_SECRET}` }),
    {
      env,
      rpc,
      fetcher: async (url, opts) => {
        outgoing = { url, opts };
        return Response.json({ id: "synthetic-provider-id" });
      },
    },
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).accepted, 1);
  assert.equal(finished.p_provider_id, "synthetic-provider-id");
  assert.equal(
    outgoing.opts.headers["Idempotency-Key"],
    `studio-job/${job.id}`,
  );
  const payload = JSON.parse(outgoing.opts.body);
  assert.deepEqual(payload.to, ["contact@thefoleycollective.com"]);
  assert.match(payload.text, /https:\/\/studio.example\/staff\/\?review=/);
  assert.ok(!JSON.stringify(payload).includes(submission.name));
  assert.ok(!JSON.stringify(payload).includes(submission.email));
  assert.ok(!JSON.stringify(payload).includes(submission.brief.summary));
});
test("notification provider failure is durably retried, not confused with lost review data", async () => {
  let finished;
  const rpc = async (name, args) => {
    if (name === "studio_claim_notification_jobs")
      return [
        {
          id: "33333333-3333-4333-8333-333333333333",
          lease_token: "44444444-4444-4444-8444-444444444444",
          review_reference: "22222222-2222-4222-8222-222222222222",
          attempts: 1,
        },
      ];
    finished = args;
    return true;
  };
  const response = await leads.handleStudioWorker(
    request({}, { authorization: `Bearer ${env.STUDIO_WORKER_SECRET}` }),
    {
      env,
      rpc,
      fetcher: async () =>
        Response.json({ private: "not logged" }, { status: 500 }),
    },
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).retry, 1);
  assert.equal(finished.p_provider_id, null);
  assert.equal(finished.p_error, "provider_rejected");
});
test("staff requires verified user and matching verified claims, not forged session aal", async () => {
  for (const scenario of [
    { verified: false },
    { claimsVerified: false },
    { mismatch: true },
  ]) {
    const auth = authMock(scenario),
      storage = staffDB();
    await assert.rejects(
      staff.authorizeStudioStaff(auth.authClient, storage.rpc),
      (e) => e.status === 401,
    );
    assert.equal(storage.calls.length, 0);
  }
  const auth = authMock({ aal: "aal1" }),
    storage = staffDB();
  await assert.rejects(
    staff.authorizeStudioStaff(auth.authClient, storage.rpc),
    (e) => e.status === 403 && e.mfaRequired,
  );
  assert.deepEqual(
    auth.calls.filter((c) => Array.isArray(c)),
    [
      ["user", "same-candidate-token"],
      ["claims", "same-candidate-token"],
    ],
  );
});
test("unrelated signed-in and non-MFA staff cannot call record RPC", async () => {
  for (const [scenario, member] of [
    [{}, false],
    [{ aal: "aal1" }, true],
  ]) {
    const auth = authMock(scenario),
      storage = staffDB({ member });
    const response = await staff.handleStudioStaffReviews(
      request({}, {}, "GET", "staff/reviews/"),
      undefined,
      { env, rpc: storage.rpc, authClient: auth.authClient },
    );
    assert.equal(response.status, 403);
    assert.ok(storage.calls.every((c) => c.name === "studio_staff_membership"));
    assert.match(response.headers.get("x-robots-tag"), /noindex/);
  }
});
test("unauthenticated and unconfigured staff fail closed", async () => {
  const auth = authMock({ loggedIn: false }),
    storage = staffDB();
  const response = await staff.handleStudioStaffReviews(
    request({}, {}, "GET", "staff/reviews/"),
    undefined,
    { env, rpc: storage.rpc, authClient: auth.authClient },
  );
  assert.equal(response.status, 401);
  assert.equal(storage.calls.length, 0);
  assert.equal(
    (
      await staff.handleStudioStaffAuth(request({}, {}, "GET", "staff/auth/"), {
        env: {},
        rpc: noNetwork,
      })
    ).status,
    503,
  );
});
test("authorized MFA staff get only bounded summaries and individually decrypted approved record", async () => {
  const auth = authMock(),
    storage = staffDB();
  const list = await staff.handleStudioStaffReviews(
    request({}, {}, "GET", "staff/reviews/"),
    undefined,
    { env, rpc: storage.rpc, authClient: auth.authClient },
  );
  assert.equal(list.status, 200);
  assert.ok(!(await list.text()).includes(submission.email));
  const detail = await staff.handleStudioStaffReviews(
    request({}, {}, "GET", "staff/reviews/"),
    "22222222-2222-4222-8222-222222222222",
    { env, rpc: storage.rpc, authClient: auth.authClient },
  );
  assert.equal(detail.status, 200);
  const data = await detail.json();
  assert.equal(data.review.snapshot.email, submission.email);
  assert.equal(data.review.notificationStatus, "pending");
  assert.ok(!JSON.stringify(data).includes("encrypted_snapshot"));
  assert.match(detail.headers.get("cache-control"), /no-store/);
  assert.equal(
    storage.calls.filter((c) => c.name === "studio_staff_membership").length,
    2,
  );
});
test("every staff mutation checks origin and validated status without bulk export", async () => {
  const auth = authMock(),
    storage = staffDB();
  const options = { env, rpc: storage.rpc, authClient: auth.authClient },
    ref = "22222222-2222-4222-8222-222222222222";
  assert.equal(
    (
      await staff.handleStudioStaffReviews(
        request(
          { status: "closed" },
          { origin: "https://evil.example" },
          "PATCH",
          "staff/reviews/",
        ),
        ref,
        options,
      )
    ).status,
    403,
  );
  assert.equal(storage.calls.length, 0);
  assert.equal(
    (
      await staff.handleStudioStaffReviews(
        request(
          { status: "closed", export: true },
          {},
          "PATCH",
          "staff/reviews/",
        ),
        ref,
        options,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await staff.handleStudioStaffReviews(
        request({ status: "closed" }, {}, "PATCH", "staff/reviews/"),
        ref,
        options,
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await staff.handleStudioStaffReviews(
        request({}, {}, "GET", "staff/reviews/?offset=1001"),
        undefined,
        options,
      )
    ).status,
    400,
  );
});
test("individual staff login returns no tokens or credentials", async () => {
  const auth = authMock({ aal: "aal1", loggedIn: false }),
    storage = staffDB();
  const response = await staff.handleStudioStaffAuth(
    request(
      {
        action: "login",
        email: "staff@example.com",
        password: "synthetic-password",
      },
      {},
      "POST",
      "staff/auth/",
    ),
    { env, rpc: storage.rpc, authClient: auth.authClient },
  );
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.mfaRequired, true);
  assert.ok(!JSON.stringify(data).includes("same-candidate-token"));
  assert.ok(!JSON.stringify(data).includes("synthetic-password"));
});
test("staff TOTP enroll then verify permits unverified own factor and requires aal2 after verification", async () => {
  const auth = authMock({ aal: "aal1" }),
    storage = staffDB(),
    options = { env, rpc: storage.rpc, authClient: auth.authClient };
  const enrollment = await staff.handleStudioStaffMfa(
    request({ action: "enroll" }, {}, "POST", "staff/mfa/"),
    options,
  );
  assert.equal(enrollment.status, 200);
  const data = await enrollment.json();
  const verify = await staff.handleStudioStaffMfa(
    request(
      { action: "verify", factorId: data.factorId, code: "123456" },
      {},
      "POST",
      "staff/mfa/",
    ),
    options,
  );
  assert.equal(verify.status, 200);
  await staff.authorizeStudioStaff(auth.authClient, storage.rpc);
});
test("staff HTTPS cookie chunks and deletions are partitioned and secure, unlike local HTTP cookies", async () => {
  const previous = global.fetch;
  const jwt = `${Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url")}.${Buffer.from(JSON.stringify({ sub: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000), aal: "aal1" })).toString("base64url")}.synthetic`;
  global.fetch = async () =>
    Response.json({
      access_token: jwt,
      refresh_token: "synthetic-refresh-token",
      expires_in: 3600,
      token_type: "bearer",
      user: {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        email: "staff@example.com",
        aud: "authenticated",
        created_at: "2026-12-07T00:00:00Z",
        user_metadata: { synthetic_padding: "x".repeat(3500) },
      },
    });
  try {
    const ctx = staff.createStudioStaffAuth(
      new Request("http://0.0.0.0:3000/api/staff/auth/", {
        headers: { origin: "https://studio.example" },
      }),
      { env },
    );
    await ctx.auth.auth.signInWithPassword({
      email: "staff@example.com",
      password: "synthetic",
    });
    const response = ctx.finish(Response.json({ ok: true }));
    const cookies = response.headers.getSetCookie();
    assert.ok(cookies.length >= 2);
    for (const cookie of cookies) {
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /Secure/);
      assert.match(cookie, /SameSite=None/);
      assert.match(cookie, /Partitioned/);
      assert.ok(Buffer.byteLength(cookie.split(";")[0]) <= 4096);
    }
    assert.match(response.headers.get("cache-control"), /no-store/);
    await ctx.auth.auth.signOut({ scope: "local" });
    const deletions = ctx
      .finish(Response.json({ ok: true }))
      .headers.getSetCookie()
      .filter((cookie) => /Max-Age=0(?:;|$)/.test(cookie));
    assert.ok(deletions.length >= 2);
    for (const cookie of deletions) {
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /Secure/);
      assert.match(cookie, /SameSite=None/);
      assert.match(cookie, /Partitioned/);
    }
    const local = staff.createStudioStaffAuth(
      new Request("http://localhost:3000/api/staff/auth/"),
      { env: { ...env, STUDIO_SITE_URL: "http://localhost:3000" } },
    );
    await local.auth.auth.signInWithPassword({
      email: "staff@example.com",
      password: "synthetic",
    });
    const localCookies = local
      .finish(Response.json({ ok: true }))
      .headers.getSetCookie();
    assert.ok(localCookies.length >= 2);
    for (const cookie of localCookies) {
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /SameSite=Lax/);
      assert.doesNotMatch(cookie, /Secure|Partitioned|SameSite=None/);
    }
  } finally {
    global.fetch = previous;
  }
});
test("plain HTTP local staff development uses a separate insecure Lax cookie only off production", async () => {
  assert.equal(
    db.studioSiteURL({ ...env, STUDIO_SITE_URL: "http://localhost:3000" })
      .protocol,
    "http:",
  );
  assert.throws(() =>
    db.studioSiteURL({
      ...env,
      NODE_ENV: "production",
      STUDIO_SITE_URL: "http://localhost:3000",
    }),
  );
});

for (const [label, character] of [
  ["ASCII", "a"],
  ["multibyte", "漢"],
  ["JSON-escaped", "\u0001"],
]) {
  test(`maximum edited ${label} brief fits the shared review body cap`, async () => {
    const full = character.repeat(1000);
    const brief = {
      ...submission.brief,
      title: character.repeat(160),
      summary: full,
      audience: full,
      problem: full,
      userJourney: full,
    };
    for (const key of [
      "firstRelease",
      "later",
      "assumptions",
      "questions",
      "risks",
      "nextSteps",
      "discoveryAgenda",
    ])
      brief[key] = Array(10).fill(full);
    const payload = { ...submission, brief };
    assert.equal(shared.reviewSchema.safeParse(payload).success, true);
    assert.ok(
      shared.reviewPayloadByteSize(payload) <= shared.STUDIO_REVIEW_MAX_BYTES,
    );
    const mock = mockDB();
    const response = await leads.handleStudioReview(request(payload), {
      env,
      rpc: mock.rpc,
    });
    assert.equal(response.status, 200);
    assert.equal(mock.saved.size, 1);
  });
}

test("notification worker defaults to one job and only takes a larger explicit valid batch", async () => {
  for (const [body, expected] of [
    [{}, 1],
    [{ limit: 3 }, 3],
  ]) {
    let claimed;
    const response = await leads.handleStudioWorker(
      request(body, { authorization: `Bearer ${env.STUDIO_WORKER_SECRET}` }),
      {
        env,
        rpc: async (name, args) => {
          assert.equal(name, "studio_claim_notification_jobs");
          claimed = args;
          return [];
        },
        fetcher: noNetwork,
      },
    );
    assert.equal(response.status, 200);
    assert.deepEqual(claimed, { p_limit: expected, p_lease_seconds: 120 });
  }
});
