import { z } from "zod";
import {
  authorizeStudioStaff,
  createStudioStaffAuth,
  StudioStaffError,
  studioStaffResponse,
} from "./studio-staff";
import { createStudioRPC, StudioDatabaseError } from "./studio-db";
import {
  studioNotificationsConfigured,
  studioNotificationDispatchEnabled,
  studioStorageEnabled,
} from "./studio-leads";
import { checkStudioOrigin, studioJSON } from "./studio-security";

const aggregateCount = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const studioNotificationHealthSchema = z
  .object({
    statuses: z
      .object({
        pending: aggregateCount,
        leased: aggregateCount,
        sent: aggregateCount,
        dead: aggregateCount,
        blocked: aggregateCount,
        cancelled: aggregateCount,
      })
      .strict(),
    retryCount: aggregateCount,
    expiredLeases: aggregateCount,
    oldestPendingAgeSeconds: aggregateCount.nullable(),
  })
  .strict();

export type StudioNotificationHealth = z.infer<
  typeof studioNotificationHealthSchema
>;
export type StudioOperationsStatus = {
  storageEnabled: boolean;
  deliveryConfigured: boolean;
  notificationDispatchEnabled: boolean;
  marketingDispatchEnabled: false;
  confirmationDispatchEnabled: false;
  schedulerConfigured: "unknown";
  notificationHealth: StudioNotificationHealth;
};
type OperationsOptions = NonNullable<
  Parameters<typeof createStudioStaffAuth>[1]
>;

function operationsFailure(error: unknown): Response {
  if (error instanceof StudioStaffError)
    return studioStaffResponse(
      studioJSON(
        error.status,
        error.mfaRequired
          ? "Verify MFA before opening operations status."
          : error.status === 503
            ? "Operations status is unavailable."
            : "An authorized individual staff account is required.",
        {
          mfaRequired: error.mfaRequired,
          ...(error.status === 503 ? { unavailable: true } : {}),
        },
      ),
    );
  if (error instanceof StudioDatabaseError && error.code === "denied")
    return studioStaffResponse(
      studioJSON(403, "An authorized individual staff account is required."),
    );
  // Never return provider errors, partial configuration, or invented zero counts.
  return studioStaffResponse(
    studioJSON(503, "Operations status is unavailable. Refresh to try again.", {
      unavailable: true,
    }),
  );
}

export async function handleStudioStaffOperations(
  request: Request,
  options: OperationsOptions = {},
): Promise<Response> {
  const env = options.env ?? process.env;
  if (request.method !== "GET") {
    const denied = studioStaffResponse(studioJSON(405, "Use GET."));
    denied.headers.set("Allow", "GET");
    return denied;
  }
  // Same-origin browser GETs normally omit Origin; reject cross-site fetches and
  // validate an Origin when supplied using the existing site-origin helper.
  if (
    request.headers.get("sec-fetch-site") === "cross-site" ||
    (request.headers.has("origin") && !checkStudioOrigin(request, env))
  )
    return studioStaffResponse(
      studioJSON(403, "Use the staff area on this website."),
    );

  let ctx: ReturnType<typeof createStudioStaffAuth> | undefined;
  try {
    ctx = createStudioStaffAuth(request, options);
    const rpc = options.rpc ?? createStudioRPC(env);
    const staff = await authorizeStudioStaff(ctx.auth, rpc, true);
    const result = await rpc<unknown>("studio_notification_health", {
      p_actor_id: staff.userId,
    });
    const checked = studioNotificationHealthSchema.safeParse(result);
    if (!checked.success) throw new StudioDatabaseError();
    const operations: StudioOperationsStatus = {
      storageEnabled: studioStorageEnabled(env),
      deliveryConfigured: studioNotificationsConfigured(env),
      notificationDispatchEnabled: studioNotificationDispatchEnabled(env),
      marketingDispatchEnabled: false,
      confirmationDispatchEnabled: false,
      // Credentials do not prove a scheduler exists, invokes the worker, or runs.
      schedulerConfigured: "unknown",
      notificationHealth: checked.data,
    };
    return ctx.finish(
      studioJSON(200, "Operations metadata loaded.", { operations }),
    );
  } catch (error) {
    const response = operationsFailure(error);
    return ctx ? ctx.finish(response) : response;
  }
}
