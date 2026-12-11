import type { StudioMode } from "./idea-studio";

const events = [
  "studio-start",
  "brief-complete",
  "planning-error",
  "review-requested",
  "review-saved",
  "review-error",
] as const;
export type StudioEvent = (typeof events)[number];

// Local integration seam only. No external collector or persistent storage.
export function trackStudioEvent(event: StudioEvent, mode: StudioMode): void {
  if (
    typeof window === "undefined" ||
    !events.includes(event) ||
    !["idea", "plan", "improve"].includes(mode)
  )
    return;
  window.dispatchEvent(
    new CustomEvent("foley:studio", { detail: { event, mode } }),
  );
}
