import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { createClient } from "@supabase/supabase-js";

// Never import this module into a client component. No browser/runtime credential fallback.
export type StudioEnv = NodeJS.ProcessEnv;
export type StudioRPC = <T = unknown>(
  name: string,
  args: Record<string, unknown>,
) => Promise<T>;
export class StudioDatabaseError extends Error {
  constructor(
    public readonly code:
      | "unconfigured"
      | "conflict"
      | "unavailable"
      | "denied" = "unavailable",
  ) {
    super(`Studio database ${code}`);
  }
}
export type EncryptedStudioField = {
  v: 1;
  alg: "A256GCM";
  nonce: string;
  ciphertext: string;
  tag: string;
};

function serverOnly() {
  if (typeof window !== "undefined") throw new StudioDatabaseError("denied");
}
function decodeKey(value: string | undefined): Buffer {
  if (!value || !/^[A-Za-z0-9+/]{43}=$/.test(value))
    throw new StudioDatabaseError("unconfigured");
  const key = Buffer.from(value, "base64");
  if (key.length !== 32 || key.toString("base64") !== value)
    throw new StudioDatabaseError("unconfigured");
  return key;
}
function keys(env: StudioEnv) {
  serverOnly();
  const encryption = decodeKey(env.STUDIO_ENCRYPTION_KEY);
  const identity = decodeKey(env.STUDIO_EMAIL_HMAC_KEY);
  if (timingSafeEqual(encryption, identity))
    throw new StudioDatabaseError("unconfigured");
  return { encryption, identity };
}
export function studioSiteURL(env: StudioEnv = process.env): URL {
  try {
    const url = new URL(env.STUDIO_SITE_URL ?? "");
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/"
    )
      throw new Error();
    if (
      url.protocol !== "https:" &&
      !(
        env.NODE_ENV !== "production" &&
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      )
    )
      throw new Error();
    return url;
  } catch {
    throw new StudioDatabaseError("unconfigured");
  }
}
export function databaseConfigured(env: StudioEnv = process.env): boolean {
  try {
    keys(env);
    const url = new URL(env.STUDIO_SUPABASE_URL ?? "");
    if (
      url.username ||
      url.password ||
      (url.protocol !== "https:" &&
        !(
          env.NODE_ENV !== "production" &&
          url.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
        ))
    )
      return false;
    return Boolean(env.STUDIO_SUPABASE_SERVICE_KEY?.trim());
  } catch {
    return false;
  }
}
export function createStudioRPC(env: StudioEnv = process.env): StudioRPC {
  if (!databaseConfigured(env)) throw new StudioDatabaseError("unconfigured");
  const client = createClient(
    env.STUDIO_SUPABASE_URL!,
    env.STUDIO_SUPABASE_SERVICE_KEY!,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        fetch: (url, options) =>
          fetch(url, { ...options, signal: AbortSignal.timeout(12_000) }),
      },
    },
  );
  return async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
    try {
      const { data, error } = await client.rpc(name, args);
      if (error)
        throw new StudioDatabaseError(
          error.message?.includes("studio_idempotency_conflict")
            ? "conflict"
            : error.code === "42501"
              ? "denied"
              : "unavailable",
        );
      return data as T;
    } catch (error) {
      if (error instanceof StudioDatabaseError) throw error;
      throw new StudioDatabaseError("unavailable");
    }
  };
}
export function normalizeStudioEmail(email: string): string {
  return email.trim().normalize("NFKC").toLowerCase();
}
export function studioHmac(
  value: string,
  purpose: string,
  env: StudioEnv = process.env,
): string {
  return createHmac("sha256", keys(env).identity)
    .update(`foley-studio:${purpose}:v1\0${value}`)
    .digest("hex");
}
export function studioEmailIdentity(
  email: string,
  env: StudioEnv = process.env,
): string {
  return studioHmac(normalizeStudioEmail(email), "email", env);
}
function aad(context: string): Buffer {
  if (!context || context.length > 256) throw new StudioDatabaseError("denied");
  return Buffer.from(`foley-studio:${context}:v1:A256GCM`, "utf8");
}
export function encryptStudioField(
  value: unknown,
  context: string,
  env: StudioEnv = process.env,
): EncryptedStudioField {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keys(env).encryption, nonce);
  cipher.setAAD(aad(context));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"),
    cipher.final(),
  ]);
  return {
    v: 1,
    alg: "A256GCM",
    nonce: nonce.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}
function strictBase64(value: unknown, expectedLength?: number): Buffer {
  if (
    typeof value !== "string" ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
      value,
    )
  )
    throw new StudioDatabaseError("denied");
  const result = Buffer.from(value, "base64");
  if (
    result.toString("base64") !== value ||
    (expectedLength !== undefined && result.length !== expectedLength)
  )
    throw new StudioDatabaseError("denied");
  return result;
}
export function decryptStudioField<T>(
  value: EncryptedStudioField,
  context: string,
  env: StudioEnv = process.env,
): T {
  try {
    if (!value || value.v !== 1 || value.alg !== "A256GCM") throw new Error();
    const decipher = createDecipheriv(
      "aes-256-gcm",
      keys(env).encryption,
      strictBase64(value.nonce, 12),
    );
    decipher.setAAD(aad(context));
    decipher.setAuthTag(strictBase64(value.tag, 16));
    return JSON.parse(
      Buffer.concat([
        decipher.update(strictBase64(value.ciphertext)),
        decipher.final(),
      ]).toString("utf8"),
    ) as T;
  } catch {
    throw new StudioDatabaseError("denied");
  }
}
export function createStudioConsentToken(
  purpose: "confirm" | "withdraw",
  env: StudioEnv = process.env,
): string {
  const random = randomBytes(32).toString("base64url");
  return `v1.${random}.${studioHmac(random, `consent-${purpose}`, env)}`;
}
export function hashStudioConsentToken(
  token: string,
  purpose: "confirm" | "withdraw",
  env: StudioEnv = process.env,
): string {
  const match = /^v1\.([A-Za-z0-9_-]{43})\.([a-f0-9]{64})$/.exec(token);
  if (!match) throw new StudioDatabaseError("denied");
  const expected = Buffer.from(
    studioHmac(match[1], `consent-${purpose}`, env),
    "hex",
  );
  if (!timingSafeEqual(expected, Buffer.from(match[2], "hex")))
    throw new StudioDatabaseError("denied");
  return createHash("sha256").update(token).digest("hex");
}
export async function takeStudioLimit(
  key: string,
  scope: string,
  limit: number,
  windowSeconds: number,
): Promise<boolean> {
  return takeStudioLimitWithRPC(
    key,
    scope,
    limit,
    windowSeconds,
    createStudioRPC(),
  );
}
export async function takeStudioLimitWithRPC(
  key: string,
  scope: string,
  limit: number,
  windowSeconds: number,
  rpc: StudioRPC,
): Promise<boolean> {
  if (
    !key ||
    key.length > 256 ||
    !/^[a-z0-9_-]{1,64}$/i.test(scope) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 10000 ||
    !Number.isInteger(windowSeconds) ||
    windowSeconds < 1 ||
    windowSeconds > 86400
  )
    throw new StudioDatabaseError("denied");
  const result = await rpc<unknown>("studio_take_limit", {
    p_key: createHash("sha256").update(key).digest("hex"),
    p_scope: scope,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (typeof result !== "boolean") throw new StudioDatabaseError("unavailable");
  return result;
}
export function studioNetworkKey(request: Request): string {
  // Deployment must strip attacker-supplied forwarding headers. Unknown clients share a conservative bucket.
  return (
    request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
    "unverified-network"
  );
}
