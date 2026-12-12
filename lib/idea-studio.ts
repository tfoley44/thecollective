import { z } from "zod";

export const studioModes = ["idea", "plan", "improve"] as const;
export type StudioMode = (typeof studioModes)[number];
export const modeLabels: Record<StudioMode, string> = {
  idea: "I have an idea",
  plan: "I already have an AI-generated plan",
  improve: "I want to improve an existing app",
};
const field = z.string().trim().max(1200);
export const studioInputSchema = z
  .object({
    mode: z.enum(studioModes),
    description: z.string().trim().min(20).max(8000),
    audience: field.default(""),
    problem: field.default(""),
    workflow: field.default(""),
    integrations: field.default(""),
    budget: z.string().trim().max(200).default(""),
    timing: z.string().trim().max(200).default(""),
  })
  .strict();
export type StudioInput = z.infer<typeof studioInputSchema>;
const short = z.string().trim().min(1).max(1000);
const items = z.array(short).max(10);
export const briefSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    summary: short,
    audience: short,
    problem: short,
    userJourney: short,
    firstRelease: items.min(1),
    later: items,
    assumptions: items,
    questions: items,
    risks: items,
    nextSteps: items.min(1),
    discoveryAgenda: items.min(1),
  })
  .strict();
export type StudioBrief = z.infer<typeof briefSchema>;
export type BriefSource = "ai" | "manual";
export type StudioQuestion = {
  id: "audience" | "problem" | "workflow" | "integrations";
  label: string;
  help: string;
};
export type StudioCapabilities = { ai: boolean; secureReview: boolean };
// Fits the schema's maximum edited snapshot even with UTF-8/JSON escaping.
export const STUDIO_REVIEW_MAX_BYTES = 512_000;
export function reviewPayloadByteSize(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}
export const reviewSchema = z
  .object({
    requestId: z.string().uuid(),
    name: z.string().trim().min(2).max(100),
    email: z.string().trim().email().max(254),
    company: z.string().trim().max(150).default(""),
    mode: z.enum(studioModes),
    source: z.enum(["ai", "manual"]),
    brief: briefSchema,
    marketingOptIn: z.boolean(),
    privacyAccepted: z.literal(true),
    website: z.string().max(0).default(""),
  })
  .strict();
export type ReviewSubmission = z.infer<typeof reviewSchema>;
export const MARKETING_TEXT =
  "I’d like occasional app-development insights and updates from The Foley Collective by email. I can unsubscribe at any time.";
export const CONSENT_VERSION = "foley-app-insights-v1";

export function getGuidedQuestions(input: StudioInput): StudioQuestion[] {
  const questions: StudioQuestion[] = [
    {
      id: "audience",
      label: "Who needs this, and in what situation?",
      help: "A specific group is more useful than ‘everyone’.",
    },
    {
      id: "problem",
      label:
        input.mode === "improve"
          ? "Where do people get stuck in the existing app?"
          : "What problem should the first release solve?",
      help: "Describe the current workaround and what should get better.",
    },
    {
      id: "workflow",
      label: "What is the one task someone should be able to finish?",
      help: "For example: request a booking, receive approval, and see confirmation.",
    },
    {
      id: "integrations",
      label: "What systems or sensitive information are involved?",
      help: "Mention payments, existing software, permissions, or personal data. ‘None known’ is fine.",
    },
  ];
  return questions.filter((q) => !input[q.id]).slice(0, 4);
}

export function createManualBrief(input: StudioInput): StudioBrief {
  return {
    title:
      input.mode === "improve"
        ? "Your next-release planning draft"
        : "Your first-release planning draft",
    summary: input.description.slice(0, 1000),
    audience:
      input.audience || "Not specified — identify one initial user group.",
    problem:
      input.problem ||
      "Not specified — validate the problem with prospective users.",
    userJourney:
      input.workflow ||
      "Not specified — choose one task and define its starting point and successful outcome.",
    firstRelease: [
      input.workflow
        ? `Support this stated core task: ${input.workflow.slice(0, 800)}`
        : "Define one core task before choosing the first-release features.",
    ],
    later: [
      "Treat additional features as unprioritized until their value is validated.",
    ],
    assumptions: [
      "This is a guided template built from your answers, not AI analysis or a feasibility assessment.",
    ],
    questions: getGuidedQuestions(input).map((q) => q.label),
    risks: [
      input.integrations
        ? `Review these stated integration/data dependencies: ${input.integrations.slice(0, 800)}`
        : "Integration, privacy, and access requirements have not yet been assessed.",
    ],
    nextSteps: [
      "Talk to prospective users and validate the core task before commissioning a build.",
    ],
    discoveryAgenda: [
      "Review the stated problem, first-release scope, dependencies, and practical constraints with the Foley team.",
      `Budget: ${input.budget || "not specified"}. Timing: ${input.timing || "not specified"}. These are visitor constraints, not a quote.`,
    ],
  };
}

export function briefToMarkdown(
  brief: StudioBrief,
  source: BriefSource,
): string {
  const sections: [string, string | string[]][] = [
    ["Summary", brief.summary],
    ["Intended users", brief.audience],
    ["Problem", brief.problem],
    ["Main user journey", brief.userJourney],
    ["First release", brief.firstRelease],
    ["Later", brief.later],
    ["Assumptions", brief.assumptions],
    ["Open questions", brief.questions],
    ["Risks to review", brief.risks],
    ["Next validation steps", brief.nextSteps],
    ["Human discovery agenda", brief.discoveryAgenda],
  ];
  return `# ${brief.title}\n\nThe Foley Collective — ${source === "ai" ? "AI-assisted" : "non-AI guided"} planning draft. Not a binding quote or feasibility guarantee.\n\n${sections.map(([label, value]) => `## ${label}\n\n${Array.isArray(value) ? value.map((x) => `- ${x}`).join("\n") || "None specified." : value}`).join("\n\n")}\n`;
}
