import type { Result } from "./types";

// Preserve the server's public copy, but never render an arbitrary provider body.
const publicMessages = new Set([
  "Verify MFA before opening saved records.",
  "Verify MFA before opening operations status.",
  "Staff access is not configured.",
  "An authorized individual staff account is required.",
  "The request is too large.",
  "The request could not be read.",
  "Staff operation could not be confirmed.",
  "Submit from this website.",
  "Submit as JSON.",
  "Use GET or POST.",
  "Use the staff area on this website.",
  "Staff session verified.",
  "Review the login form.",
  "Signed out on this device.",
  "Please wait before trying to sign in again.",
  "Staff login verified.",
  "MFA factors loaded.",
  "Please wait before trying MFA again.",
  "Review the MFA form.",
  "An authenticator is already enrolled. Verify it or use the staff recovery procedure.",
  "Scan this secret with your individual authenticator, then verify a code.",
  "The MFA code could not be verified.",
  "MFA verified.",
  "Use the staff review controls.",
  "Invalid review reference.",
  "Please wait before requesting more records.",
  "Invalid page.",
  "Review summaries loaded.",
  "Invalid review status.",
  "Review status updated.",
  "Review not found.",
  "Approved review loaded.",
  "Operations status is unavailable.",
  "Operations status is unavailable. Refresh to try again.",
  "Operations metadata loaded.",
  "Use GET.",
]);

export async function api(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<Result> {
  const response = await fetch(`/api/staff/${path}`, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    headers: body ? { "Content-Type": "application/json" } : {},
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  // A malformed denial body must still clear protected state using HTTP status.
  const data = await response.json().catch(() => ({}));
  const result = data && typeof data === "object" ? data : {};
  return {
    ...result,
    ok: response.ok && result.ok === true,
    message: publicMessages.has(result.message) ? result.message : "",
    httpStatus: response.status,
  };
}

export function authorizationLost(data: Result) {
  return data.httpStatus === 401 || data.httpStatus === 403;
}
