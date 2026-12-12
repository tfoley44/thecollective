import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  reviewSchema,
  MARKETING_TEXT,
  CONSENT_VERSION,
  STUDIO_REVIEW_MAX_BYTES,
  type ReviewSubmission,
} from "./idea-studio";
import {
  studioJSON,
  checkStudioOrigin,
  readStudioJSON,
  constantTimeSecret,
} from "./studio-security";
import {
  createStudioRPC,
  databaseConfigured,
  encryptStudioField,
  studioEmailIdentity,
  studioHmac,
  normalizeStudioEmail,
  createStudioConsentToken,
  hashStudioConsentToken,
  studioSiteURL,
  StudioDatabaseError,
  takeStudioLimitWithRPC,
  studioNetworkKey,
  type StudioEnv,
  type StudioRPC,
} from "./studio-db";

type Options = { env?: StudioEnv; rpc?: StudioRPC; fetcher?: typeof fetch };
export function studioStorageEnabled(env: StudioEnv = process.env): boolean {
  return env.STUDIO_STORAGE_ENABLED === "true" && databaseConfigured(env);
}
export async function saveStudioReview(
  submission: ReviewSubmission,
  origin: string,
  options: Options = {},
): Promise<string> {
  const env = options.env ?? process.env;
  if (!studioStorageEnabled(env)) throw new StudioDatabaseError("unconfigured");
  const parsed = reviewSchema.parse(submission);
  const rpc = options.rpc ?? createStudioRPC(env);
  const email = normalizeStudioEmail(parsed.email);
  const identity = { name: parsed.name, email, company: parsed.company };
  const emailHmac = studioEmailIdentity(email, env);
  const snapshot = {
    ...identity,
    mode: parsed.mode,
    source: parsed.source,
    brief: parsed.brief,
  };
  const confirm = createStudioConsentToken("confirm", env);
  const withdraw = createStudioConsentToken("withdraw", env);
  const reference = randomUUID();
  const result = await rpc<unknown>("studio_save_review", {
    p_request_id: parsed.requestId,
    p_reference: reference,
    p_payload_hash: studioHmac(
      JSON.stringify({ ...parsed, email }),
      "review-payload",
      env,
    ),
    p_email_hmac: emailHmac,
    p_identity: encryptStudioField(identity, `contact:${emailHmac}`, env),
    p_snapshot: encryptStudioField(snapshot, `review:${parsed.requestId}`, env),
    p_marketing_opt_in: parsed.marketingOptIn,
    p_consent_version: CONSENT_VERSION,
    p_consent_text: MARKETING_TEXT,
    p_origin: origin,
    p_confirm_hash: hashStudioConsentToken(confirm, "confirm", env),
    p_withdraw_hash: hashStudioConsentToken(withdraw, "withdraw", env),
    p_confirmation_payload: encryptStudioField(
      { confirm, withdraw },
      `consent:${emailHmac}`,
      env,
    ),
  });
  if (
    typeof result !== "string" ||
    !z.string().uuid().safeParse(result).success
  )
    throw new StudioDatabaseError("unavailable");
  return result;
}
export async function handleStudioReview(
  request: Request,
  options: Options = {},
): Promise<Response> {
  const env = options.env ?? process.env;
  if (request.method !== "POST")
    return studioJSON(405, "Use the Studio review form.");
  if (!checkStudioOrigin(request, env))
    return studioJSON(403, "Submit from this website.");
  if (
    request.headers.get("content-type")?.split(";")[0].trim() !==
    "application/json"
  )
    return studioJSON(415, "Submit the Studio form as JSON.");
  let input: unknown;
  try {
    input = await readStudioJSON(request, STUDIO_REVIEW_MAX_BYTES);
  } catch (error) {
    return studioJSON(
      error instanceof RangeError ? 413 : 400,
      error instanceof RangeError
        ? "This review is too large to send. Shorten the brief and try again; your brief has not been saved."
        : "The form could not be read. Your brief has not been saved.",
    );
  }
  const parsed = reviewSchema.safeParse(input);
  if (!parsed.success)
    return studioJSON(
      400,
      "Review the contact fields, approval and final brief. Your brief has not been saved.",
    );
  if (!studioStorageEnabled(env))
    return studioJSON(
      503,
      "Secure review saving is not enabled yet. Your brief has not been saved; you can still download it locally.",
    );
  try {
    const rpc = options.rpc ?? createStudioRPC(env);
    if (
      !(await takeStudioLimitWithRPC(
        studioNetworkKey(request),
        "reviews",
        5,
        600,
        rpc,
      ))
    )
      return studioJSON(429, "Please wait a few minutes before trying again.");
    const reference = await saveStudioReview(
      parsed.data,
      request.headers.get("origin")!,
      { env, rpc },
    );
    return studioJSON(
      200,
      "Your approved brief is securely saved for Foley team review. Team notification is queued separately; this does not subscribe you to marketing.",
      { reference },
    );
  } catch (error) {
    if (error instanceof StudioDatabaseError && error.code === "conflict")
      return studioJSON(
        409,
        "This request identifier was already used for different details. Start a new review request.",
      );
    return studioJSON(
      503,
      "Saving could not be confirmed. Keep your brief and retry the same request; a retry will not create a duplicate.",
    );
  }
}
export async function handleStudioConsent(
  request: Request,
  purpose: "confirm" | "withdraw",
  options: Options = {},
): Promise<Response> {
  const env = options.env ?? process.env;
  if (request.method !== "POST")
    return studioJSON(405, "Use the consent confirmation form.");
  if (!checkStudioOrigin(request, env))
    return studioJSON(403, "Submit from this website.");
  if (
    request.headers.get("content-type")?.split(";")[0].trim() !==
    "application/json"
  )
    return studioJSON(415, "Submit as JSON.");
  try {
    // Withdrawals remain available after the storage launch switch is disabled.
    if (!databaseConfigured(env)) throw new StudioDatabaseError("unconfigured");
    const rpc = options.rpc ?? createStudioRPC(env);
    if (
      !(await takeStudioLimitWithRPC(
        studioNetworkKey(request),
        "consent",
        20,
        600,
        rpc,
      ))
    )
      return studioJSON(429, "Please wait before trying again.");
    const parsed = z
      .object({ token: z.string().max(150) })
      .strict()
      .safeParse(await readStudioJSON(request, 1024));
    if (!parsed.success)
      return studioJSON(400, "The consent token is invalid.");
    const hash = hashStudioConsentToken(parsed.data.token, purpose, env);
    const changed = await rpc<boolean>("studio_consume_consent_token", {
      p_token_hash: hash,
      p_purpose: purpose,
      p_origin: request.headers.get("origin")!,
    });
    if (changed !== true)
      return studioJSON(
        400,
        "This link is invalid, expired or already used. No permission has been changed.",
      );
    return studioJSON(
      200,
      purpose === "confirm"
        ? "Your email permission is confirmed. Marketing campaigns are not enabled by this preview."
        : "Your email permission is withdrawn and future marketing is suppressed.",
    );
  } catch (error) {
    if (error instanceof RangeError)
      return studioJSON(413, "The request is too large.");
    if (
      error instanceof SyntaxError ||
      (error instanceof StudioDatabaseError && error.code === "denied")
    )
      return studioJSON(400, "The consent token is invalid.");
    return studioJSON(
      503,
      "The preference change could not be confirmed. Please try again.",
    );
  }
}
export function studioConsentPage(purpose: "confirm" | "withdraw"): Response {
  // A GET only displays an action. Token stays in the fragment, not the URL sent to this server.
  const nonce = randomUUID().replaceAll("-", "");
  const title =
    purpose === "confirm"
      ? "Confirm email permission"
      : "Withdraw email permission";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${title} — Foley</title></head><body><main><h1>${title}</h1><p>Opening this page does not change your email permission. Use the button below to ${purpose === "confirm" ? "confirm optional app-development updates" : "stop future marketing"}.</p><form id="consent"><button type="submit">${title}</button></form><p id="result" role="status"></p><noscript>JavaScript is required for this secure confirmation form. Contact the Foley team for assistance.</noscript></main><script nonce="${nonce}">const token=location.hash.slice(1);history.replaceState(null,"",location.pathname);document.getElementById("consent").addEventListener("submit",async e=>{e.preventDefault();const b=e.target.querySelector("button");b.disabled=true;try{const r=await fetch(location.pathname,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token})});const d=await r.json();document.getElementById("result").textContent=d.message;if(!r.ok)b.disabled=false;}catch{document.getElementById("result").textContent="The change could not be confirmed. Please retry.";b.disabled=false;}});</script></body></html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    },
  });
}
export function studioNotificationsConfigured(
  env: StudioEnv = process.env,
): boolean {
  try {
    studioSiteURL(env);
    return (
      databaseConfigured(env) &&
      Boolean(env.RESEND_API_KEY?.trim()) &&
      z.email().safeParse(env.INQUIRY_FROM_EMAIL).success &&
      Boolean(env.STUDIO_WORKER_SECRET && env.STUDIO_WORKER_SECRET.length >= 32)
    );
  } catch {
    return false;
  }
}
export function studioNotificationDispatchEnabled(
  env: StudioEnv = process.env,
): boolean {
  return env.STUDIO_NOTIFICATIONS_ENABLED === "true";
}
type NotificationJob = {
  id: string;
  lease_token: string;
  review_reference: string;
  attempts: number;
};
export async function handleStudioWorker(
  request: Request,
  options: Options = {},
): Promise<Response> {
  const env = options.env ?? process.env;
  if (request.method !== "POST")
    return studioJSON(405, "Use authenticated POST worker invocation.");
  if (!env.STUDIO_WORKER_SECRET || env.STUDIO_WORKER_SECRET.length < 32)
    return studioJSON(503, "Notification worker is not configured.");
  if (
    !constantTimeSecret(
      request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "",
      env.STUDIO_WORKER_SECRET,
    )
  )
    return studioJSON(401, "Worker authorization required.");
  if (!studioNotificationDispatchEnabled(env))
    return studioJSON(
      503,
      "Team-notification dispatch is disabled; queued jobs remain untouched.",
    );
  if (!studioNotificationsConfigured(env))
    return studioJSON(
      503,
      "Notification delivery is not configured; queued jobs remain untouched.",
    );
  if (
    request.headers.get("content-type")?.split(";")[0].trim() !==
    "application/json"
  )
    return studioJSON(415, "Submit a JSON worker request.");
  try {
    const parsed = z
      .object({ limit: z.number().int().min(1).max(3).default(1) })
      .strict()
      .safeParse(await readStudioJSON(request, 1024));
    if (!parsed.success) return studioJSON(400, "Invalid worker request.");
    const rpc = options.rpc ?? createStudioRPC(env);
    const jobs = await rpc<NotificationJob[]>(
      "studio_claim_notification_jobs",
      { p_limit: parsed.data.limit, p_lease_seconds: 120 },
    );
    if (!Array.isArray(jobs)) throw new StudioDatabaseError();
    let accepted = 0,
      retry = 0;
    for (const job of jobs) {
      if (
        !z.string().uuid().safeParse(job.id).success ||
        !z.string().uuid().safeParse(job.review_reference).success ||
        !z.string().uuid().safeParse(job.lease_token).success
      )
        throw new StudioDatabaseError();
      let providerId: string | null = null;
      let failure: string | null = null;
      try {
        const link = new URL(
          `/staff/?review=${job.review_reference}`,
          studioSiteURL(env),
        );
        const delivered = await (options.fetcher ?? fetch)(
          "https://api.resend.com/emails",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${env.RESEND_API_KEY}`,
              "Content-Type": "application/json",
              "Idempotency-Key": `studio-job/${job.id}`,
            },
            body: JSON.stringify({
              from: `The Foley Collective Website <${env.INQUIRY_FROM_EMAIL}>`,
              to: ["contact@thefoleycollective.com"],
              subject: "A new Foley Idea Studio review is ready",
              text: `An approved Studio brief is saved for team review.\n\nOpen the protected staff area (staff account and MFA required):\n${link}\n\nReference: ${job.review_reference}\n\nNo personal contact details or confidential brief are included in this notification.`,
            }),
            signal: AbortSignal.timeout(15_000),
          },
        );
        if (!delivered.ok) failure = "provider_rejected";
        else {
          const data: unknown = await delivered.json();
          const result = z
            .object({ id: z.string().min(1).max(200) })
            .passthrough()
            .safeParse(data);
          if (result.success) providerId = result.data.id;
          else failure = "provider_response_invalid";
        }
      } catch {
        failure = "provider_unavailable";
      }
      const finished = await rpc<boolean>("studio_finish_notification_job", {
        p_id: job.id,
        p_lease_token: job.lease_token,
        p_provider_id: providerId,
        p_error: failure,
      });
      if (finished !== true) throw new StudioDatabaseError();
      if (providerId) accepted++;
      else retry++;
    }
    return studioJSON(
      200,
      "Notification batch processed. Provider acceptance does not guarantee inbox delivery.",
      { accepted, retry, marketingDispatchEnabled: false },
    );
  } catch (error) {
    if (error instanceof RangeError)
      return studioJSON(413, "The request is too large.");
    if (error instanceof SyntaxError) return studioJSON(400, "Invalid JSON.");
    return studioJSON(
      503,
      "Notification processing could not be confirmed. Durable leases and retries remain in the database.",
    );
  }
}
