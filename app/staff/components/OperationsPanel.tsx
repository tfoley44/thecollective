import type { StudioOperationsStatus } from "../lib/types";
import { button } from "./styles";
export default function OperationsPanel({
  operations,
  operationsMessage,
  operationsBusy,
  busy,
  loadOperations,
}: {
  operations?: StudioOperationsStatus;
  operationsMessage: string;
  operationsBusy: boolean;
  busy: boolean;
  loadOperations: () => Promise<void>;
}) {
  return (
    <section
      className="mb-8 rounded-lg border border-slate-200 p-5"
      aria-labelledby="studio-operations-heading"
      aria-busy={operationsBusy}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="studio-operations-heading" className="text-xl font-semibold">
          Notification operations
        </h2>
        <button
          className={button}
          disabled={busy || operationsBusy}
          onClick={() => void loadOperations()}
        >
          Refresh operations status
        </button>
      </div>
      <p className="mt-3 text-sm" role="status" aria-live="polite">
        {operationsMessage || "Checking operations metadata…"}
      </p>
      {operations && (
        <>
          <h3 className="mt-5 font-semibold">Configuration readiness</h3>
          <dl className="mt-2 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[240px_1fr]">
            <dt>Secure review storage</dt>
            <dd>{operations.storageEnabled ? "Enabled" : "Not enabled"}</dd>
            <dt>Team-notification delivery</dt>
            <dd>
              {operations.deliveryConfigured
                ? "Configured — execution and delivery not verified"
                : "Not configured"}
            </dd>
            <dt>Team-notification dispatch</dt>
            <dd>
              {operations.notificationDispatchEnabled
                ? "Enabled — scheduler and inbox receipt still need verification"
                : "Disabled — worker leaves queued jobs untouched"}
            </dd>
            <dt>Scheduler</dt>
            <dd>Unknown — cannot be verified from configuration</dd>
            <dt>Marketing dispatch</dt>
            <dd>Disabled</dd>
            <dt>Consent-confirmation dispatch</dt>
            <dd>Disabled</dd>
          </dl>
          <h3 className="mt-5 font-semibold">Team-review queue snapshot</h3>
          <dl className="mt-2 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[240px_1fr]">
            <dt>Pending</dt>
            <dd>{operations.notificationHealth.statuses.pending}</dd>
            <dt>Leased for processing</dt>
            <dd>{operations.notificationHealth.statuses.leased}</dd>
            <dt>Sent (provider accepted)</dt>
            <dd>{operations.notificationHealth.statuses.sent}</dd>
            <dt>Dead (attempts exhausted)</dt>
            <dd>{operations.notificationHealth.statuses.dead}</dd>
            <dt>Blocked</dt>
            <dd>{operations.notificationHealth.statuses.blocked}</dd>
            <dt>Cancelled</dt>
            <dd>{operations.notificationHealth.statuses.cancelled}</dd>
            <dt>Pending retry jobs</dt>
            <dd>{operations.notificationHealth.retryCount}</dd>
            <dt>Expired leases</dt>
            <dd>{operations.notificationHealth.expiredLeases}</dd>
            <dt>Oldest pending age</dt>
            <dd>
              {operations.notificationHealth.oldestPendingAgeSeconds === null
                ? "No pending jobs"
                : `${operations.notificationHealth.oldestPendingAgeSeconds} seconds`}
            </dd>
          </dl>
          <p className="mt-4 text-sm text-slate-600">
            Configuration is not evidence of scheduler execution. Sent means
            provider acceptance, not inbox delivery. Pending retries include
            backoff waits. Refresh reads metadata only; it does not run the
            worker, send messages, or change jobs. Dead jobs and expired leases
            need an operator review through the approved procedure.
          </p>
        </>
      )}
    </section>
  );
}
