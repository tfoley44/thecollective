import { createServerClient, type CookieOptions } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { briefSchema } from "./idea-studio";
import {
  studioJSON,
  checkStudioOrigin,
  readStudioJSON,
} from "./studio-security";
import {
  createStudioRPC,
  databaseConfigured,
  decryptStudioField,
  studioSiteURL,
  takeStudioLimitWithRPC,
  studioNetworkKey,
  StudioDatabaseError,
  type StudioEnv,
  type StudioRPC,
  type EncryptedStudioField,
} from "./studio-db";

export class StudioStaffError extends Error {
  constructor(
    public readonly status: 401 | 403 | 503,
    public readonly mfaRequired = false,
  ) {
    super("Staff authorization required");
  }
}
type StaffOptions = {
  env?: StudioEnv;
  rpc?: StudioRPC;
  authClient?: SupabaseClient;
};
type AuthContext = {
  auth: SupabaseClient;
  finish: (response: Response) => Response;
};
export function studioStaffResponse(response: Response): Response {
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("Vary", "Cookie");
  return response;
}
function cookieValue(cookie: string) {
  try {
    return decodeURIComponent(cookie);
  } catch {
    return "";
  }
}
export function createStudioStaffAuth(
  request: Request,
  options: StaffOptions = {},
): AuthContext {
  const env = options.env ?? process.env;
  if (!databaseConfigured(env) || !env.STUDIO_SUPABASE_PUBLISHABLE_KEY?.trim())
    throw new StudioStaffError(503);
  const secure = studioSiteURL(env).protocol === "https:";
  if (options.authClient)
    return { auth: options.authClient, finish: studioStaffResponse };
  const jar = new Map<string, string>();
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0)
      jar.set(part.slice(0, i).trim(), cookieValue(part.slice(i + 1).trim()));
  }
  const changes: { name: string; value: string; options: CookieOptions }[] = [];
  const auth = createServerClient(
    env.STUDIO_SUPABASE_URL!,
    env.STUDIO_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookieOptions: {
        name: "studio-staff-auth",
        path: "/",
        httpOnly: true,
        secure,
        partitioned: secure,
        sameSite: secure ? "none" : "lax",
      },
      cookies: {
        getAll: () => [...jar].map(([name, value]) => ({ name, value })),
        setAll: (values) => {
          for (const item of values) {
            jar.set(item.name, item.value);
            changes.push(item);
          }
        },
      },
      global: {
        fetch: (url, init) =>
          fetch(url, { ...init, signal: AbortSignal.timeout(12_000) }),
      },
    },
  );
  return {
    auth,
    finish: (response) => {
      // Always force these attributes, including SDK-generated chunk/deletion cookies.
      for (const item of changes) {
        if (!/^[A-Za-z0-9_.-]+$/.test(item.name))
          throw new StudioStaffError(503);
        let value = `${item.name}=${encodeURIComponent(item.value)}; Path=/; HttpOnly; SameSite=${secure ? "None" : "Lax"}`;
        if (secure) value += "; Secure; Partitioned";
        if (item.options.maxAge !== undefined)
          value += `; Max-Age=${Math.floor(item.options.maxAge)}`;
        if (item.options.expires)
          value += `; Expires=${item.options.expires.toUTCString()}`;
        response.headers.append("Set-Cookie", value);
      }
      return studioStaffResponse(response);
    },
  };
}
export async function authorizeStudioStaff(
  auth: SupabaseClient,
  rpc: StudioRPC,
  requireMfa = true,
): Promise<{ userId: string; aal: string }> {
  // getSession supplies a candidate only; nothing in its decoded/unverified user is trusted.
  const sessionResult = await auth.auth.getSession();
  const token = sessionResult.data.session?.access_token;
  if (sessionResult.error || !token) throw new StudioStaffError(401);
  // Ask Auth to verify the exact candidate, including revocation/deleted-user checks.
  const userResult = await auth.auth.getUser(token);
  if (userResult.error || !userResult.data.user)
    throw new StudioStaffError(401);
  const claimsResult = await auth.auth.getClaims(token);
  if (
    claimsResult.error ||
    !claimsResult.data?.claims ||
    claimsResult.data.claims.sub !== userResult.data.user.id
  )
    throw new StudioStaffError(401);
  const member = await rpc<boolean>("studio_staff_membership", {
    p_user_id: userResult.data.user.id,
  });
  if (member !== true) throw new StudioStaffError(403);
  // The aal value is read only from the claims returned for the same verified token.
  const aal = claimsResult.data.claims.aal;
  if (requireMfa && aal !== "aal2") throw new StudioStaffError(403, true);
  return {
    userId: userResult.data.user.id,
    aal: typeof aal === "string" ? aal : "unknown",
  };
}
function failure(error: unknown): Response {
  if (error instanceof StudioStaffError)
    return studioStaffResponse(
      studioJSON(
        error.status,
        error.mfaRequired
          ? "Verify MFA before opening saved records."
          : error.status === 503
            ? "Staff access is not configured."
            : "An authorized individual staff account is required.",
        { mfaRequired: error.mfaRequired },
      ),
    );
  if (error instanceof RangeError)
    return studioStaffResponse(studioJSON(413, "The request is too large."));
  if (error instanceof SyntaxError)
    return studioStaffResponse(
      studioJSON(400, "The request could not be read."),
    );
  return studioStaffResponse(
    studioJSON(503, "Staff operation could not be confirmed."),
  );
}
function mutationCheck(request: Request, env: StudioEnv): Response | null {
  if (!checkStudioOrigin(request, env))
    return studioStaffResponse(studioJSON(403, "Submit from this website."));
  if (
    request.headers.get("content-type")?.split(";")[0].trim() !==
    "application/json"
  )
    return studioStaffResponse(studioJSON(415, "Submit as JSON."));
  return null;
}
export async function handleStudioStaffAuth(
  request: Request,
  options: StaffOptions = {},
): Promise<Response> {
  const env = options.env ?? process.env;
  if (!["POST", "GET"].includes(request.method))
    return studioStaffResponse(studioJSON(405, "Use GET or POST."));
  if (request.headers.get("sec-fetch-site") === "cross-site")
    return studioStaffResponse(
      studioJSON(403, "Use the staff area on this website."),
    );
  if (request.method === "POST") {
    const denied = mutationCheck(request, env);
    if (denied) return denied;
  }
  let ctx: AuthContext | undefined;
  try {
    ctx = createStudioStaffAuth(request, options);
    const rpc = options.rpc ?? createStudioRPC(env);
    if (request.method === "GET") {
      const staff = await authorizeStudioStaff(ctx.auth, rpc, false);
      return ctx.finish(
        studioJSON(200, "Staff session verified.", {
          mfaRequired: staff.aal !== "aal2",
        }),
      );
    }
    const parsed = z
      .discriminatedUnion("action", [
        z
          .object({
            action: z.literal("login"),
            email: z.email().max(254),
            password: z.string().min(1).max(200),
          })
          .strict(),
        z.object({ action: z.literal("logout") }).strict(),
      ])
      .safeParse(await readStudioJSON(request, 2048));
    if (!parsed.success)
      return ctx.finish(studioJSON(400, "Review the login form."));
    if (parsed.data.action === "logout") {
      const result = await ctx.auth.auth.signOut({ scope: "local" });
      if (result.error) throw new StudioStaffError(503);
      return ctx.finish(studioJSON(200, "Signed out on this device."));
    }
    if (
      !(await takeStudioLimitWithRPC(
        studioNetworkKey(request),
        "staff_login",
        10,
        600,
        rpc,
      ))
    )
      return ctx.finish(
        studioJSON(429, "Please wait before trying to sign in again."),
      );
    const signed = await ctx.auth.auth.signInWithPassword({
      email: parsed.data.email,
      password: parsed.data.password,
    });
    if (signed.error) throw new StudioStaffError(401);
    try {
      const staff = await authorizeStudioStaff(ctx.auth, rpc, false);
      return ctx.finish(
        studioJSON(200, "Staff login verified.", {
          mfaRequired: staff.aal !== "aal2",
        }),
      );
    } catch (error) {
      await ctx.auth.auth.signOut({ scope: "local" });
      throw error;
    }
  } catch (error) {
    return ctx ? ctx.finish(failure(error)) : failure(error);
  }
}
export async function handleStudioStaffMfa(
  request: Request,
  options: StaffOptions = {},
): Promise<Response> {
  const env = options.env ?? process.env;
  if (!["GET", "POST"].includes(request.method))
    return studioStaffResponse(studioJSON(405, "Use GET or POST."));
  if (request.headers.get("sec-fetch-site") === "cross-site")
    return studioStaffResponse(
      studioJSON(403, "Use the staff area on this website."),
    );
  if (request.method === "POST") {
    const denied = mutationCheck(request, env);
    if (denied) return denied;
  }
  let ctx: AuthContext | undefined;
  try {
    ctx = createStudioStaffAuth(request, options);
    const rpc = options.rpc ?? createStudioRPC(env);
    await authorizeStudioStaff(ctx.auth, rpc, false);
    if (request.method === "GET") {
      const factors = await ctx.auth.auth.mfa.listFactors();
      if (factors.error) throw new StudioStaffError(503);
      return ctx.finish(
        studioJSON(200, "MFA factors loaded.", {
          factors: factors.data.all
            .filter((f) => f.factor_type === "totp")
            .map((f) => ({
              id: f.id,
              status: f.status,
              name: f.friendly_name ?? "Authenticator",
            })),
        }),
      );
    }
    if (
      !(await takeStudioLimitWithRPC(
        studioNetworkKey(request),
        "staff_mfa",
        12,
        600,
        rpc,
      ))
    )
      return ctx.finish(
        studioJSON(429, "Please wait before trying MFA again."),
      );
    const parsed = z
      .discriminatedUnion("action", [
        z.object({ action: z.literal("enroll") }).strict(),
        z
          .object({
            action: z.literal("verify"),
            factorId: z.uuid(),
            code: z.string().regex(/^\d{6}$/),
          })
          .strict(),
      ])
      .safeParse(await readStudioJSON(request, 2048));
    if (!parsed.success)
      return ctx.finish(studioJSON(400, "Review the MFA form."));
    if (parsed.data.action === "enroll") {
      const factors = await ctx.auth.auth.mfa.listFactors();
      if (factors.error) throw new StudioStaffError(503);
      // No MFA reset/un-enrollment endpoint; recovery requires the approved administrator procedure.
      if (factors.data.all.some((f) => f.factor_type === "totp"))
        return ctx.finish(
          studioJSON(
            409,
            "An authenticator is already enrolled. Verify it or use the staff recovery procedure.",
          ),
        );
      const result = await ctx.auth.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "Foley Studio staff",
      });
      if (result.error) throw new StudioStaffError(503);
      return ctx.finish(
        studioJSON(
          200,
          "Scan this secret with your individual authenticator, then verify a code.",
          {
            factorId: result.data.id,
            qrCode: result.data.totp.qr_code,
            secret: result.data.totp.secret,
          },
        ),
      );
    }
    const factorId = parsed.data.factorId;
    const factors = await ctx.auth.auth.mfa.listFactors();
    if (
      factors.error ||
      !factors.data.all.some(
        (f) => f.id === factorId && f.factor_type === "totp",
      )
    )
      throw new StudioStaffError(403);
    const result = await ctx.auth.auth.mfa.challengeAndVerify({
      factorId: parsed.data.factorId,
      code: parsed.data.code,
    });
    if (result.error)
      return ctx.finish(studioJSON(400, "The MFA code could not be verified."));
    await authorizeStudioStaff(ctx.auth, rpc, true);
    return ctx.finish(studioJSON(200, "MFA verified."));
  } catch (error) {
    return ctx ? ctx.finish(failure(error)) : failure(error);
  }
}
const snapshotSchema = z
  .object({
    name: z.string().min(2).max(100),
    email: z.email().max(254),
    company: z.string().max(150),
    mode: z.enum(["idea", "plan", "improve"]),
    source: z.enum(["ai", "manual"]),
    brief: briefSchema,
  })
  .strict();
export async function handleStudioStaffReviews(
  request: Request,
  reference?: string,
  options: StaffOptions = {},
): Promise<Response> {
  const env = options.env ?? process.env;
  if (request.method !== "GET" && !(reference && request.method === "PATCH"))
    return studioStaffResponse(
      studioJSON(405, "Use the staff review controls."),
    );
  if (request.headers.get("sec-fetch-site") === "cross-site")
    return studioStaffResponse(
      studioJSON(403, "Use the staff area on this website."),
    );
  if (request.method === "PATCH") {
    const denied = mutationCheck(request, env);
    if (denied) return denied;
  }
  if (reference && !z.uuid().safeParse(reference).success)
    return studioStaffResponse(studioJSON(400, "Invalid review reference."));
  let ctx: AuthContext | undefined;
  try {
    ctx = createStudioStaffAuth(request, options);
    const rpc = options.rpc ?? createStudioRPC(env);
    const staff = await authorizeStudioStaff(ctx.auth, rpc, true);
    if (
      !(await takeStudioLimitWithRPC(
        staff.userId,
        "staff_records",
        120,
        600,
        rpc,
      ))
    )
      return ctx.finish(
        studioJSON(429, "Please wait before requesting more records."),
      );
    if (!reference) {
      const offset = Number(
        new URL(request.url).searchParams.get("offset") ?? "0",
      );
      if (!Number.isInteger(offset) || offset < 0 || offset > 1000)
        return ctx.finish(studioJSON(400, "Invalid page."));
      const reviews = await rpc<unknown>("studio_staff_list", {
        p_actor_id: staff.userId,
        p_offset: offset,
      });
      const checked = z
        .array(
          z
            .object({
              reference: z.uuid(),
              status: z.enum(["new", "reviewing", "contacted", "closed"]),
              created_at: z.string(),
            })
            .strict(),
        )
        .max(25)
        .safeParse(reviews);
      if (!checked.success) throw new StudioDatabaseError();
      return ctx.finish(
        studioJSON(200, "Review summaries loaded.", {
          reviews: checked.data,
          offset,
        }),
      );
    }
    if (request.method === "PATCH") {
      const parsed = z
        .object({ status: z.enum(["new", "reviewing", "contacted", "closed"]) })
        .strict()
        .safeParse(await readStudioJSON(request, 1024));
      if (!parsed.success)
        return ctx.finish(studioJSON(400, "Invalid review status."));
      const changed = await rpc<boolean>("studio_staff_status", {
        p_actor_id: staff.userId,
        p_reference: reference,
        p_status: parsed.data.status,
      });
      return ctx.finish(
        studioJSON(
          changed === true ? 200 : 404,
          changed === true ? "Review status updated." : "Review not found.",
        ),
      );
    }
    const record = await rpc<{
      reference: string;
      request_id: string;
      encrypted_snapshot: EncryptedStudioField;
      status: string;
      created_at: string;
      consent_state: string;
      suppressed: boolean;
      notification_status: string;
    } | null>("studio_staff_read", {
      p_actor_id: staff.userId,
      p_reference: reference,
    });
    if (!record) return ctx.finish(studioJSON(404, "Review not found."));
    // Successful RPC commits the access audit before this application-level decryption.
    const snapshot = snapshotSchema.parse(
      decryptStudioField(
        record.encrypted_snapshot,
        `review:${record.request_id}`,
        env,
      ),
    );
    return ctx.finish(
      studioJSON(200, "Approved review loaded.", {
        review: {
          reference: record.reference,
          status: record.status,
          createdAt: record.created_at,
          consentState: record.consent_state,
          suppressed: record.suppressed,
          notificationStatus: record.notification_status,
          snapshot,
        },
      }),
    );
  } catch (error) {
    return ctx ? ctx.finish(failure(error)) : failure(error);
  }
}
