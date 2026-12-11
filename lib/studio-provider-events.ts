import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  createStudioRPC,
  databaseConfigured,
  studioEmailIdentity,
  studioHmac,
  type StudioEnv,
  type StudioRPC,
} from "./studio-db";
import { studioJSON } from "./studio-security";

// Server only. No provider API calls, event registration, delivery or marketing dispatch.
// Contract checked 2026-12-10 against:
// https://resend.com/docs/webhooks/verify-webhooks-requests
// https://resend.com/docs/webhooks/emails/{bounced,complained}
// https://docs.svix.com/receiving/verifying-payloads/how-manual
export const STUDIO_PROVIDER_EVENT_MAX_BYTES = 64_000;
export const STUDIO_PROVIDER_EVENT_TOLERANCE_SECONDS = 300;
type Options = { env?: StudioEnv; rpc?: StudioRPC; now?: () => number };
type Outcome = "applied" | "duplicate" | "ignored" | "unmapped" | "conflict";

function canonicalBase64(value: string): Buffer {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 === 1)
    throw new Error("Invalid provider authentication");
  const bytes = Buffer.from(value, "base64");
  const canonical = bytes.toString("base64");
  if (value !== canonical && value !== canonical.replace(/=+$/, ""))
    throw new Error("Invalid provider authentication");
  return bytes;
}
function signingKey(secret: string | undefined): Buffer {
  if (!secret?.startsWith("whsec_") || secret.length > 128)
    throw new Error("Invalid provider authentication");
  const key = canonicalBase64(secret.slice(6));
  // Svix signing secrets can be shorter than the Studio's 32-byte data keys.
  if (key.length < 16 || key.length > 64)
    throw new Error("Invalid provider authentication");
  return key;
}
export function studioProviderEventsConfigured(
  env: StudioEnv = process.env,
): boolean {
  if (!databaseConfigured(env)) return false;
  try {
    const secret = env.STUDIO_PROVIDER_WEBHOOK_SECRET!;
    const key = signingKey(secret);
    for (const other of [
      env.STUDIO_ENCRYPTION_KEY,
      env.STUDIO_EMAIL_HMAC_KEY,
      env.STUDIO_WORKER_SECRET,
      env.STUDIO_SUPABASE_SERVICE_KEY,
      env.RESEND_API_KEY,
    ]) {
      if (!other) continue;
      if (other === secret || other === secret.slice(6)) return false;
      // Also disallow reuse with different base64 padding/prefix representations.
      try {
        const bytes = canonicalBase64(other.replace(/^whsec_/, ""));
        if (bytes.length === key.length && timingSafeEqual(bytes, key))
          return false;
      } catch {
        // Non-base64 worker/API tokens cannot alias the decoded signing key.
      }
    }
    return true;
  } catch {
    return false;
  }
}
export function studioProviderEventsEnabled(
  env: StudioEnv = process.env,
): boolean {
  return (
    env.STUDIO_PROVIDER_EVENTS_ENABLED === "true" &&
    studioProviderEventsConfigured(env)
  );
}

/** Verify raw bytes, not parsed/re-serialized JSON. Returns the authenticated event ID. */
export function verifyStudioProviderSignature(
  body: Uint8Array,
  headers: Headers,
  secret: string,
  now = Date.now(),
): string {
  const id = headers.get("svix-id") ?? "";
  const timestamp = headers.get("svix-timestamp") ?? "";
  const signatures = headers.get("svix-signature") ?? "";
  if (
    !/^[A-Za-z0-9_-]{1,200}$/.test(id) ||
    !/^[1-9][0-9]{0,11}$/.test(timestamp) ||
    !Number.isFinite(now) ||
    signatures.length > 4096
  )
    throw new Error("Invalid provider authentication");
  const seconds = Number(timestamp);
  if (
    !Number.isSafeInteger(seconds) ||
    Math.abs(Math.floor(now / 1000) - seconds) >
      STUDIO_PROVIDER_EVENT_TOLERANCE_SECONDS
  )
    throw new Error("Invalid provider authentication");
  const candidates = signatures.split(" ");
  if (candidates.length > 16)
    throw new Error("Invalid provider authentication");
  const expected = createHmac("sha256", signingKey(secret))
    .update(`${id}.${timestamp}.`, "utf8")
    .update(body)
    .digest();
  let matched = false;
  for (const candidate of candidates) {
    const parsed = /^(v[1-9][0-9]{0,2}),([A-Za-z0-9+/]+={0,2})$/.exec(
      candidate,
    );
    if (!parsed || parsed[2].length > 512)
      throw new Error("Invalid provider authentication");
    const signature = canonicalBase64(parsed[2]);
    if (parsed[1] !== "v1") continue;
    // A malformed candidate is not rescued by a valid signature elsewhere.
    if (signature.length !== 32 || signature.toString("base64") !== parsed[2])
      throw new Error("Invalid provider authentication");
    const equal = timingSafeEqual(expected, signature);
    matched = equal || matched;
  }
  if (!matched) throw new Error("Invalid provider authentication");
  return id;
}

async function readRawBody(request: Request): Promise<Buffer> {
  const length = request.headers.get("content-length");
  if (length !== null) {
    if (!/^(0|[1-9][0-9]*)$/.test(length)) throw new SyntaxError();
    if (Number(length) > STUDIO_PROVIDER_EVENT_MAX_BYTES)
      throw new RangeError();
  }
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > STUDIO_PROVIDER_EVENT_MAX_BYTES) {
        await reader.cancel();
        throw new RangeError();
      }
      chunks.push(chunk.value);
    }
    return Buffer.concat(chunks, bytes);
  } finally {
    reader.releaseLock();
  }
}
const envelopeSchema = z.object({
  type: z
    .string()
    .regex(/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/)
    .max(100),
  created_at: z.iso.datetime({ offset: true }),
  data: z.record(z.string(), z.unknown()),
});
const recipientSchema = z.object({
  email_id: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/),
  to: z.array(z.email().max(254)).min(1).max(50),
});
function response(status: number, message: string): Response {
  const result = studioJSON(status, message);
  result.headers.set("X-Robots-Tag", "noindex, nofollow");
  if (status === 503) result.headers.set("Retry-After", "60");
  return result;
}

export async function handleStudioProviderEvents(
  request: Request,
  options: Options = {},
): Promise<Response> {
  const env = options.env ?? process.env;
  if (request.method !== "POST")
    return response(405, "Use provider event POST.");
  if (!studioProviderEventsEnabled(env))
    return response(503, "Provider event processing is not enabled.");
  // This is server-to-server authentication: there is deliberately no Origin check.
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
      "application/json" ||
    (request.headers.has("content-encoding") &&
      request.headers.get("content-encoding") !== "identity")
  )
    return response(415, "Submit an unencoded JSON provider event.");
  let raw: Buffer;
  try {
    raw = await readRawBody(request);
  } catch (error) {
    return response(
      error instanceof RangeError ? 413 : 400,
      error instanceof RangeError
        ? "Provider event is too large."
        : "Invalid provider event.",
    );
  }
  let eventId: string;
  try {
    eventId = verifyStudioProviderSignature(
      raw,
      request.headers,
      env.STUDIO_PROVIDER_WEBHOOK_SECRET!,
      (options.now ?? Date.now)(),
    );
  } catch {
    return response(401, "Invalid provider authentication.");
  }
  let text: string;
  let event: z.infer<typeof envelopeSchema>;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      raw,
    );
    event = envelopeSchema.parse(JSON.parse(text));
  } catch {
    return response(400, "Invalid provider event.");
  }
  if (event.type !== "email.bounced" && event.type !== "email.complained")
    return response(200, "Provider event accepted.");
  const data = recipientSchema.safeParse(event.data);
  if (!data.success) return response(400, "Invalid provider event.");
  const recipients = [
    ...new Set(data.data.to.map((email) => studioEmailIdentity(email, env))),
  ];
  // Confirmation-only mapping is single-recipient. A multi-recipient message's
  // `to` list does not identify which address bounced/complained.
  if (recipients.length !== 1)
    return response(400, "Ambiguous provider event recipient.");
  try {
    const rpc = options.rpc ?? createStudioRPC(env);
    const outcome = await rpc<Outcome>("studio_apply_provider_event", {
      p_event_id_hash: studioHmac(eventId, "provider-event-id", env),
      p_fingerprint: studioHmac(text, "provider-event-payload", env),
      p_kind: event.type,
      p_provider_id: data.data.email_id,
      p_recipient_hmacs: recipients,
    });
    if (outcome === "conflict")
      return response(409, "Conflicting provider event.");
    if (!["applied", "duplicate", "ignored"].includes(outcome))
      // In particular, an event can arrive before its provider ID is persisted.
      // Do not acknowledge/drop it: Resend must retry/replay after reconciliation.
      return response(503, "Provider event processing could not be confirmed.");
    return response(200, "Provider event accepted.");
  } catch {
    // Never expose/log raw payloads, recipient addresses or provider/DB errors.
    return response(503, "Provider event processing could not be confirmed.");
  }
}
