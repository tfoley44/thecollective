import type { StudioBrief } from "../../lib/idea-studio";

export type BriefDraft = { [Key in keyof StudioBrief]: string };

export const listFields = [
  "firstRelease",
  "later",
  "assumptions",
  "questions",
  "risks",
  "nextSteps",
  "discoveryAgenda",
] as const;

export function briefToDraft(brief: StudioBrief): BriefDraft {
  return Object.fromEntries(
    Object.entries(brief).map(([key, value]) => [
      key,
      Array.isArray(value) ? value.join("\n") : value,
    ]),
  ) as BriefDraft;
}

// Keep raw editing state separate: typing a blank line must not erase it.
// Normalization happens only when exporting or explicitly approving a review.
export function draftToBrief(draft: BriefDraft): StudioBrief {
  const result = { ...draft } as unknown as StudioBrief;
  for (const key of listFields) {
    result[key] = draft[key]
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  }
  return result;
}
