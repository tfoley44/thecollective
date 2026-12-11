import { timingSafeEqual } from "node:crypto";

export function studioJSON(
  status: number,
  message: string,
  extra: Record<string, unknown> = {},
): Response {
  return Response.json(
    { ok: status >= 200 && status < 300, message, ...extra },
    {
      status,
      headers: {
        "Cache-Control": "no-store, private",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}

export function checkStudioOrigin(
  request: Request,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const allowed = new Set([new URL(request.url).origin]);
  // Both deployment ingresses must overwrite forwarded-host before the application.
  // This is only an origin check, never a source for public links or redirects.
  const hosts = [
    request.headers.get("host"),
    request.headers.get("x-forwarded-host"),
  ];
  for (const host of hosts) {
    if (host && /^[a-z0-9.\-]+(?::\d{1,5})?$/i.test(host)) {
      allowed.add(`https://${host}`);
      if (/^(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(host))
        allowed.add(`http://${host}`);
    }
  }
  for (const value of [
    env.STUDIO_SITE_URL,
    env.NEXT_PUBLIC_SITE_URL,
    ...(env.STUDIO_ALLOWED_ORIGINS || "").split(","),
    env.VERCEL_URL ? `https://${env.VERCEL_URL}` : "",
    env.VERCEL_BRANCH_URL ? `https://${env.VERCEL_BRANCH_URL}` : "",
  ]) {
    if (!value) continue;
    try {
      allowed.add(new URL(value.trim()).origin);
    } catch {
      /* Invalid configuration cannot grant an origin. */
    }
  }
  return allowed.has(origin);
}

export async function readStudioJSON(
  request: Request,
  maxBytes = 32_000,
): Promise<unknown> {
  if (Number(request.headers.get("content-length")) > maxBytes)
    throw new RangeError("Request too large");
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError("Missing request body");
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw new RangeError("Request too large");
      }
      body += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } finally {
    reader.releaseLock();
  }
}

export function constantTimeSecret(
  candidate: string,
  expected: string | undefined,
): boolean {
  if (!expected || expected.length < 32 || !candidate) return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
