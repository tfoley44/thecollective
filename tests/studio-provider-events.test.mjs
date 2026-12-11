import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const compiled = mkdtempSync(join(tmpdir(), "foley-studio-provider-events-"));
execFileSync(
  process.execPath,
  [
    join(root, "node_modules/typescript/bin/tsc"),
    join(root, "lib/studio-provider-events.ts"),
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
const events = require(join(compiled, "studio-provider-events.js"));
const db = require(join(compiled, "studio-db.js"));
after(() => rmSync(compiled, { recursive: true, force: true }));
const key = Buffer.alloc(32, 3);
const env = {
  NODE_ENV: "test",
  STUDIO_PROVIDER_EVENTS_ENABLED: "true",
  STUDIO_PROVIDER_WEBHOOK_SECRET: `whsec_${key.toString("base64")}`,
  STUDIO_SUPABASE_URL: "https://synthetic.supabase.invalid",
  STUDIO_SUPABASE_SERVICE_KEY: "synthetic-service-key",
  STUDIO_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  STUDIO_EMAIL_HMAC_KEY: Buffer.alloc(32, 2).toString("base64"),
  STUDIO_WORKER_SECRET: "synthetic-worker-secret-32-characters-minimum",
  RESEND_API_KEY: "synthetic-resend-key",
  STUDIO_STORAGE_ENABLED: "false",
};
const now = Date.UTC(2026, 11, 10, 23, 0, 0);
const timestamp = String(Math.floor(now / 1000));
const event = (type = "email.bounced", changes = {}) => ({
  type,
  created_at: "2026-12-09T01:02:03.004Z",
  data: {
    email_id: "56761188-7520-42d8-8898-ff6fc54ce618",
    created_at: "2026-12-08T01:02:03Z",
    from: "Synthetic <sender@example.com>",
    to: ["customer@example.com"],
    subject: "SYNTHETIC PRIVATE SUBJECT",
    bounce: { message: "SYNTHETIC SMTP PRIVATE DIAGNOSTIC", type: "Permanent" },
  },
  ...changes,
});
const signature = (
  raw,
  id = "msg_fixture",
  time = timestamp,
  secretKey = key,
) =>
  createHmac("sha256", secretKey)
    .update(`${id}.${time}.`)
    .update(raw)
    .digest("base64");
function signedHeaders(raw, overrides = {}) {
  const id = overrides["svix-id"] ?? "msg_fixture";
  const time = overrides["svix-timestamp"] ?? timestamp;
  return {
    "content-type": "application/json",
    "svix-id": id,
    "svix-timestamp": time,
    "svix-signature": `v1,${signature(raw, id, time)}`,
    ...overrides,
  };
}
function request(raw = JSON.stringify(event()), headers = {}, method = "POST") {
  return new Request(
    "https://studio.example/api/idea-studio/provider-events/",
    {
      method,
      headers: signedHeaders(raw, headers),
      ...(method === "GET" ? {} : { body: raw }),
    },
  );
}
function mock(outcome = "applied") {
  const calls = [];
  return {
    calls,
    env,
    now: () => now,
    rpc: async (name, args) => {
      calls.push({ name, args });
      return outcome;
    },
  };
}
async function rejected(req, status, testEnv = env) {
  const options = mock();
  const response = await events.handleStudioProviderEvents(req, {
    ...options,
    env: testEnv,
  });
  assert.equal(response.status, status);
  assert.equal(options.calls.length, 0, "Rejected input touched the database");
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.match(response.headers.get("x-robots-tag"), /noindex/);
  assert.equal((await response.json()).ok, false);
}

test("activation is default off, exact true, independent of storage and provider API credentials", async () => {
  assert.equal(events.studioProviderEventsConfigured(env), true);
  assert.equal(events.studioProviderEventsEnabled(env), true);
  for (const switchValue of [undefined, "false", "TRUE", "1", " true "]) {
    const disabled = { ...env, STUDIO_PROVIDER_EVENTS_ENABLED: switchValue };
    assert.equal(events.studioProviderEventsEnabled(disabled), false);
    await rejected(request(), 503, disabled);
  }
  assert.equal(
    events.studioProviderEventsEnabled({ ...env, RESEND_API_KEY: undefined }),
    true,
  );
});

test("activation requires a supported independent whsec secret and existing DB/crypto configuration", async () => {
  for (const changed of [
    { STUDIO_PROVIDER_WEBHOOK_SECRET: undefined },
    { STUDIO_PROVIDER_WEBHOOK_SECRET: "invalid" },
    { STUDIO_PROVIDER_WEBHOOK_SECRET: key.toString("base64") },
    {
      STUDIO_PROVIDER_WEBHOOK_SECRET: `whsec_${Buffer.alloc(15).toString("base64")}`,
    },
    {
      STUDIO_PROVIDER_WEBHOOK_SECRET: `whsec_${Buffer.alloc(65).toString("base64")}`,
    },
    { STUDIO_SUPABASE_SERVICE_KEY: undefined },
    { STUDIO_ENCRYPTION_KEY: undefined },
    { STUDIO_EMAIL_HMAC_KEY: env.STUDIO_ENCRYPTION_KEY },
  ]) {
    const bad = { ...env, ...changed };
    assert.equal(events.studioProviderEventsConfigured(bad), false);
    await rejected(request(), 503, bad);
  }
});

test("handler accepts documented provider-style short and unpadded signing material", async () => {
  for (const secret of [
    "whsec_plJ3nmyCDGBKInavdOK15jsl",
    `whsec_${Buffer.alloc(16, 4).toString("base64")}`,
    `whsec_${key.toString("base64").replace(/=+$/, "")}`,
    `whsec_${Buffer.alloc(64, 4).toString("base64")}`,
  ]) {
    const raw = JSON.stringify(event());
    const secretBytes = Buffer.from(secret.slice(6), "base64");
    const options = {
      ...mock(),
      env: { ...env, STUDIO_PROVIDER_WEBHOOK_SECRET: secret },
    };
    assert.equal(events.studioProviderEventsConfigured(options.env), true);
    const result = await events.handleStudioProviderEvents(
      request(raw, {
        "svix-signature": `v1,${signature(raw, "msg_fixture", timestamp, secretBytes)}`,
      }),
      options,
    );
    assert.equal(result.status, 200);
    assert.equal(options.calls.length, 1);
  }
});

test("signing key cannot be reused from crypto, worker, database service or Resend credentials", async () => {
  for (const field of [
    "STUDIO_WORKER_SECRET",
    "STUDIO_SUPABASE_SERVICE_KEY",
    "RESEND_API_KEY",
  ]) {
    await rejected(request(), 503, {
      ...env,
      [field]: env.STUDIO_PROVIDER_WEBHOOK_SECRET,
    });
  }
  for (const field of ["STUDIO_ENCRYPTION_KEY", "STUDIO_EMAIL_HMAC_KEY"])
    await rejected(request(), 503, {
      ...env,
      STUDIO_PROVIDER_WEBHOOK_SECRET: `whsec_${env[field]}`,
    });
});

test("manual HMAC verification matches the published Svix test vector (legacy key format)", () => {
  // Official how-manual example, not generated by our signing fixture.
  const body = '{"event_type":"ping","data":{"success":true}}';
  const headers = new Headers({
    "svix-id": "msg_loFOjxBNrRLzqYUf",
    "svix-timestamp": "1731705121",
    "svix-signature": "v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=",
  });
  assert.equal(
    events.verifyStudioProviderSignature(
      Buffer.from(body),
      headers,
      "whsec_plJ3nmyCDGBKInavdOK15jsl",
      1731705121 * 1000,
    ),
    "msg_loFOjxBNrRLzqYUf",
  );
});

test("raw whitespace, escaping and multibyte JSON are signed without reserialization", async () => {
  const body = JSON.stringify(event(), null, 2).replace(
    "SYNTHETIC PRIVATE SUBJECT",
    "SYNTHETIC 漢 \\u0061 SUBJECT",
  );
  const options = mock();
  const result = await events.handleStudioProviderEvents(
    request(body),
    options,
  );
  assert.equal(result.status, 200);
  assert.equal(options.calls.length, 1);
  await rejected(
    request(body, {
      "svix-signature": `v1,${signature(JSON.stringify(JSON.parse(body)))}`,
    }),
    401,
  );
});

test("bounce and complaint pass only fixed kind, provider ID and keyed fingerprints to RPC", async () => {
  for (const type of ["email.bounced", "email.complained"]) {
    const options = mock();
    const result = await events.handleStudioProviderEvents(
      request(JSON.stringify(event(type))),
      options,
    );
    assert.equal(result.status, 200);
    const { name, args } = options.calls[0];
    assert.equal(name, "studio_apply_provider_event");
    assert.deepEqual(Object.keys(args).sort(), [
      "p_event_id_hash",
      "p_fingerprint",
      "p_kind",
      "p_provider_id",
      "p_recipient_hmacs",
    ]);
    assert.match(args.p_event_id_hash, /^[a-f0-9]{64}$/);
    assert.match(args.p_fingerprint, /^[a-f0-9]{64}$/);
    assert.equal(args.p_kind, type);
    assert.deepEqual(args.p_recipient_hmacs, [
      db.studioEmailIdentity("customer@example.com", env),
    ]);
    const retained = JSON.stringify(args);
    for (const privateValue of [
      "customer@example.com",
      "sender@example.com",
      "msg_fixture",
      "PRIVATE SUBJECT",
      "PRIVATE DIAGNOSTIC",
    ])
      assert.ok(!retained.includes(privateValue));
    assert.deepEqual(await result.json(), {
      ok: true,
      message: "Provider event accepted.",
    });
  }
});

test("recipient HMACs use existing normalization and deduplicate impacted recipients", async () => {
  const options = mock();
  const payload = event();
  payload.data.to = ["Customer@EXAMPLE.COM", "customer@example.com"];
  assert.equal(
    (
      await events.handleStudioProviderEvents(
        request(JSON.stringify(payload)),
        options,
      )
    ).status,
    200,
  );
  assert.deepEqual(options.calls[0].args.p_recipient_hmacs, [
    db.studioEmailIdentity("customer@example.com", env),
  ]);
});

test("multiple distinct recipient addresses cannot ambiguously suppress a confirmation contact", async () => {
  const payload = event();
  payload.data.to = ["customer@example.com", "other@example.com"];
  await rejected(request(JSON.stringify(payload)), 400);
});

test("forged signatures and altered event IDs, timestamps, recipients or event kind fail before RPC", async () => {
  const raw = JSON.stringify(event());
  const forged = `v1,${Buffer.alloc(32, 9).toString("base64")}`;
  for (const headers of [
    { "svix-signature": forged },
    { "svix-signature": `v1,${signature(raw, "other_id")}` },
    { "svix-signature": `v1,${signature(raw, "msg_fixture", "1234")}` },
    {
      "svix-signature": `v1,${signature(raw, "msg_fixture", timestamp, Buffer.alloc(32, 4))}`,
    },
  ])
    await rejected(request(raw, headers), 401);
  const signed = signedHeaders(raw);
  await rejected(
    request(raw.replace("customer@example.com", "wrong@example.com"), signed),
    401,
  );
  await rejected(
    request(raw.replace("email.bounced", "email.complained"), signed),
    401,
  );
});

test("malformed, missing, duplicate-combined and oversized signature headers fail before RPC", async () => {
  const raw = JSON.stringify(event());
  const good = signature(raw);
  for (const headers of [
    { "svix-id": "" },
    { "svix-id": "msg_fixture, msg_other" },
    { "svix-id": "x".repeat(201) },
    { "svix-timestamp": "" },
    { "svix-timestamp": `${timestamp}, ${timestamp}` },
    { "svix-timestamp": `0${timestamp}` },
    { "svix-timestamp": "1e9" },
    { "svix-timestamp": "9999999999999999999999999999" },
    { "svix-signature": "" },
    { "svix-signature": good },
    { "svix-signature": "v1,***" },
    { "svix-signature": "v1,AAAA" },
    { "svix-signature": `v1,${good.slice(0, -1)}` },
    { "svix-signature": `v1,${good}, v1,${good}` },
    { "svix-signature": `v1,${good} broken` },
    { "svix-signature": `v1,${good}  v1,${good}` },
    { "svix-signature": `v1,${good} v1,AAAA` },
    { "svix-signature": `v1,${good} v0,${good}` },
    { "svix-signature": `v2,${good}` },
    { "svix-signature": Array(17).fill(`v1,${good}`).join(" ") },
    { "svix-signature": "x".repeat(4097) },
  ])
    await rejected(request(raw, headers), 401);
  const req = request(raw);
  req.headers.delete("svix-id");
  await rejected(req, 401);
});

test("multiple rotation v1 signatures accept any valid one and ignore well-formed unknown versions", async () => {
  const raw = JSON.stringify(event());
  const good = signature(raw);
  const bad = Buffer.alloc(32, 9).toString("base64");
  for (const signatures of [
    `v1,${bad} v1,${good}`,
    `v1,${good} v1,${bad}`,
    `v2,${bad} v1,${good}`,
  ]) {
    const options = mock();
    const result = await events.handleStudioProviderEvents(
      request(raw, { "svix-signature": signatures }),
      options,
    );
    assert.equal(result.status, 200);
    assert.equal(options.calls.length, 1);
  }
});

test("attempt timestamps reject past/future replays outside a symmetric five-minute tolerance", async () => {
  const raw = JSON.stringify(event());
  for (const offset of [-301, 301, -3600, 3600])
    await rejected(
      request(raw, { "svix-timestamp": String(Number(timestamp) + offset) }),
      401,
    );
  for (const offset of [-300, 300]) {
    const options = mock();
    assert.equal(
      (
        await events.handleStudioProviderEvents(
          request(raw, {
            "svix-timestamp": String(Number(timestamp) + offset),
          }),
          options,
        )
      ).status,
      200,
    );
  }
});

test("signature authenticates before JSON parsing, and signed malformed payloads never touch RPC", async () => {
  for (const raw of [
    "{broken",
    "null",
    "[]",
    "",
    JSON.stringify({ ...event(), created_at: "bad" }),
  ]) {
    await rejected(request(raw), 400);
    await rejected(request(raw, { "svix-signature": "v1,AAAA" }), 401);
  }
  const invalidUtf8 = Buffer.from([0xff, 0xfe, 0x7b, 0x7d]);
  await rejected(request(invalidUtf8), 400);
  for (const data of [
    {},
    { email_id: "provider", to: [] },
    { email_id: "provider", to: ["not-an-email"] },
    { email_id: "provider", to: Array(51).fill("customer@example.com") },
    { email_id: "x".repeat(201), to: ["customer@example.com"] },
    { email_id: "customer@example.com", to: ["customer@example.com"] },
  ])
    await rejected(
      request(JSON.stringify(event("email.bounced", { data }))),
      400,
    );
});

test("streaming body cap counts bytes even with missing/lying content length and cancels overflow", async () => {
  const base = JSON.stringify(event());
  const atLimit =
    base +
    " ".repeat(
      events.STUDIO_PROVIDER_EVENT_MAX_BYTES - Buffer.byteLength(base),
    );
  assert.equal(
    Buffer.byteLength(atLimit),
    events.STUDIO_PROVIDER_EVENT_MAX_BYTES,
  );
  assert.equal(
    (await events.handleStudioProviderEvents(request(atLimit), mock())).status,
    200,
  );
  const oversized = "漢".repeat(events.STUDIO_PROVIDER_EVENT_MAX_BYTES);
  for (const headers of [
    {},
    { "content-length": "1" },
    { "content-length": String(events.STUDIO_PROVIDER_EVENT_MAX_BYTES + 1) },
  ])
    await rejected(request(oversized, headers), 413);
  await rejected(request("{}", { "content-length": "-1" }), 400);
  let cancelled = false;
  const req = new Request(
    "https://studio.example/api/idea-studio/provider-events/",
    {
      method: "POST",
      headers: signedHeaders("unused"),
      duplex: "half",
      body: new ReadableStream({
        pull(controller) {
          controller.enqueue(new Uint8Array(32_001));
        },
        cancel() {
          cancelled = true;
        },
      }),
    },
  );
  await rejected(req, 413);
  assert.equal(cancelled, true);
});

test("method/media guards fail closed; server-to-server processing requires no Origin", async () => {
  await rejected(request(undefined, {}, "GET"), 405);
  for (const headers of [
    { "content-type": "text/plain" },
    { "content-encoding": "gzip" },
  ])
    await rejected(request(undefined, headers), 415);
  const options = mock();
  const req = request();
  assert.equal(req.headers.has("origin"), false);
  req.headers.set("origin", "https://not-this-website.invalid");
  req.headers.set("sec-fetch-site", "cross-site");
  assert.equal(
    (await events.handleStudioProviderEvents(req, options)).status,
    200,
  );
});

test("unsupported delivered/opened/removed events cannot restore permission or hit the DB", async () => {
  for (const type of [
    "email.delivered",
    "email.sent",
    "email.opened",
    "suppression.removed",
  ]) {
    const options = mock();
    const result = await events.handleStudioProviderEvents(
      request(JSON.stringify(event(type))),
      options,
    );
    assert.equal(result.status, 200);
    assert.equal(options.calls.length, 0);
  }
});

test("duplicates acknowledge; conflicts are fixed; unknown/early mappings remain retryable", async () => {
  for (const [outcome, status] of [
    ["applied", 200],
    ["duplicate", 200],
    ["ignored", 200],
    ["conflict", 409],
    ["unmapped", 503],
    [null, 503],
    ["unexpected", 503],
  ]) {
    const response = await events.handleStudioProviderEvents(
      request(),
      mock(outcome),
    );
    assert.equal(response.status, status);
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.match(response.headers.get("x-robots-tag"), /noindex/);
    if (status === 503) assert.equal(response.headers.get("retry-after"), "60");
  }
});

test("DB failure never leaks raw recipient, body, signature, keys or error text", async () => {
  const response = await events.handleStudioProviderEvents(request(), {
    env,
    now: () => now,
    rpc: async () => {
      throw new Error(
        `private customer@example.com ${env.STUDIO_PROVIDER_WEBHOOK_SECRET}`,
      );
    },
  });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    ok: false,
    message: "Provider event processing could not be confirmed.",
  });
});

test("synthetic local signed HTTP requests preserve raw body and return retryable/duplicate/conflict statuses", async () => {
  const retained = new Map();
  let mapped = false;
  const rpc = async (name, args) => {
    assert.equal(name, "studio_apply_provider_event");
    if (!mapped) return "unmapped";
    const previous = retained.get(args.p_event_id_hash);
    if (previous)
      return previous === args.p_fingerprint ? "duplicate" : "conflict";
    retained.set(args.p_event_id_hash, args.p_fingerprint);
    return "applied";
  };
  const server = createServer(async (incoming, outgoing) => {
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const req = new Request(`http://127.0.0.1${incoming.url}`, {
      method: incoming.method,
      headers: incoming.headers,
      body: Buffer.concat(chunks),
    });
    const result = await events.handleStudioProviderEvents(req, {
      env,
      rpc,
      now: () => now,
    });
    outgoing.writeHead(result.status, Object.fromEntries(result.headers));
    outgoing.end(await result.text());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/idea-studio/provider-events/`;
    const raw = JSON.stringify(event(), null, 2);
    const send = (body = raw, headers = signedHeaders(body)) =>
      fetch(url, { method: "POST", headers, body });
    assert.equal((await send()).status, 503);
    assert.equal(retained.size, 0);
    mapped = true;
    assert.equal((await send()).status, 200);
    const retry = await send();
    assert.equal(retry.status, 200);
    assert.match(retry.headers.get("x-robots-tag"), /noindex/);
    assert.match(retry.headers.get("cache-control"), /no-store/);
    assert.equal(retained.size, 1);
    assert.equal(
      (await send(JSON.stringify(event("email.complained")))).status,
      409,
    );
    assert.equal(
      (await send(raw, { ...signedHeaders(raw), "svix-signature": "v1,AAAA" }))
        .status,
      401,
    );
    assert.equal(retained.size, 1);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("route is a thin dynamic Node wrapper and implementation has no logging/provider dispatch", () => {
  const route = readFileSync(
    join(root, "app/api/idea-studio/provider-events/route.ts"),
    "utf8",
  );
  assert.match(route, /export const runtime = "nodejs"/);
  assert.match(route, /export const dynamic = "force-dynamic"/);
  assert.match(route, /return handleStudioProviderEvents\(request\)/);
  const implementation = readFileSync(
    join(root, "lib/studio-provider-events.ts"),
    "utf8",
  );
  assert.doesNotMatch(
    implementation,
    /console\.|fetch\(|checkStudioOrigin|api\.resend\.com/,
  );
});
