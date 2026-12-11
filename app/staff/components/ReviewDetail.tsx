import type { Review } from "../lib/types";
import { control } from "./styles";
export default function ReviewDetail({
  review,
  busy,
  updateStatus,
}: {
  review?: Review;
  busy: boolean;
  updateStatus: (status: string) => Promise<void>;
}) {
  return (
    <article>
      {review ? (
        <>
          <h2 className="text-2xl font-semibold">
            {review.snapshot.brief.title}
          </h2>
          <dl className="my-5 grid grid-cols-[100px_1fr] gap-2 text-sm">
            <dt>Name</dt>
            <dd>{review.snapshot.name}</dd>
            <dt>Email</dt>
            <dd className="break-all">{review.snapshot.email}</dd>
            <dt>Company</dt>
            <dd>{review.snapshot.company || "Not supplied"}</dd>
            <dt>Source</dt>
            <dd>
              {review.snapshot.source} · {review.snapshot.mode}
            </dd>
            <dt>Consent</dt>
            <dd>
              {review.consentState}
              {review.suppressed ? " — suppressed" : ""}
            </dd>
            <dt>Notification</dt>
            <dd>{review.notificationStatus}</dd>
          </dl>
          <label className="mb-6 block">
            Review status
            <select
              className={control}
              value={review.status}
              disabled={busy}
              onChange={(event) => updateStatus(event.target.value)}
            >
              {["new", "reviewing", "contacted", "closed"].map((status) => (
                <option key={status}>{status}</option>
              ))}
            </select>
          </label>
          <p className="mb-5 text-sm text-slate-500">
            Approved final snapshot only. Planning draft, not a quote or
            feasibility guarantee.
          </p>
          {Object.entries(review.snapshot.brief)
            .filter(([key]) => key !== "title")
            .map(([key, value]) => (
              <section key={key} className="mb-5">
                <h3 className="mb-2 font-semibold">
                  {key.replace(/([A-Z])/g, " $1")}
                </h3>
                {Array.isArray(value) ? (
                  <ul className="list-disc space-y-2 pl-5">
                    {value.map((text, i) => (
                      <li key={i} className="whitespace-pre-wrap break-words">
                        {text}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="whitespace-pre-wrap break-words">{value}</p>
                )}
              </section>
            ))}
        </>
      ) : (
        <p>
          Choose a saved request. Access is checked and audited for every record
          operation.
        </p>
      )}
    </article>
  );
}
