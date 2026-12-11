import type { Summary } from "../lib/types";
import { button } from "./styles";
export default function ReviewList({
  reviews,
  offset,
  busy,
  openReview,
  loadReviews,
}: {
  reviews: Summary[];
  offset: number;
  busy: boolean;
  openReview: (reference: string) => Promise<void>;
  loadReviews: (page: number) => Promise<boolean>;
}) {
  return (
    <aside>
      <h2 className="mb-3 text-xl font-semibold">Saved requests</h2>
      <ul className="space-y-3">
        {reviews.map((item) => (
          <li key={item.reference}>
            <button
              disabled={busy}
              onClick={() => openReview(item.reference)}
              className="w-full rounded-lg border p-3 text-left hover:bg-slate-50"
            >
              <span className="block text-sm font-semibold">
                {item.status} · {new Date(item.created_at).toLocaleDateString()}
              </span>
              <span className="break-all font-mono text-xs">
                {item.reference}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {!reviews.length && <p>No requests on this page.</p>}
      <div className="mt-4 flex gap-2">
        <button
          className={button}
          disabled={busy || offset === 0}
          onClick={() => void loadReviews(Math.max(0, offset - 25))}
        >
          Previous
        </button>
        <button
          className={button}
          disabled={busy || reviews.length < 25 || offset >= 1000}
          onClick={() => void loadReviews(offset + 25)}
        >
          Next
        </button>
      </div>
    </aside>
  );
}
