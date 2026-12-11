"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleHelp,
  LoaderCircle,
  RotateCcw,
} from "lucide-react";
import {
  briefSchema,
  createManualBrief,
  getGuidedQuestions,
  modeLabels,
  studioInputSchema,
  studioModes,
  type BriefSource,
  type StudioCapabilities,
  type StudioInput,
  type StudioMode,
  type StudioQuestion,
} from "../../lib/idea-studio";
import { trackStudioEvent } from "../../lib/studio-events";
import { BriefEditor } from "./brief-editor";
import { briefToDraft, type BriefDraft } from "./draft";
import { ReviewForm } from "./review-form";
import styles from "./idea-studio.module.css";

type Stage = "start" | "questions" | "brief";
const initialInput: StudioInput = {
  mode: "idea",
  description: "",
  audience: "",
  problem: "",
  workflow: "",
  integrations: "",
  budget: "",
  timing: "",
};
const pathDescriptions: Record<StudioMode, string> = {
  idea: "Turn a problem worth solving into a focused first release.",
  plan: "Check the scope, assumptions, and missing decisions in a pasted plan.",
  improve: "Find the most useful next step for an app that already exists.",
};
const descriptionLabels: Record<StudioMode, string> = {
  idea: "What are you thinking of building?",
  plan: "Paste the plan you want to improve",
  improve: "Describe the app and what you want to improve",
};
const descriptionPlaceholders: Record<StudioMode, string> = {
  idea: "We want to help… Today they have to… A better experience would…",
  plan: "Paste the plan here, then add what you want to challenge or clarify. Remove confidential details first.",
  improve:
    "Our app currently helps… People get stuck when… We want to make… better.",
};

function validateQuestions(value: unknown): StudioQuestion[] | null {
  if (!Array.isArray(value) || value.length > 4) return null;
  const allowed = new Set(["audience", "problem", "workflow", "integrations"]);
  const seen = new Set<string>();
  for (const item of value) {
    if (
      !item ||
      typeof item !== "object" ||
      typeof item.id !== "string" ||
      !allowed.has(item.id) ||
      seen.has(item.id) ||
      typeof item.label !== "string" ||
      !item.label.trim() ||
      item.label.length > 1000 ||
      typeof item.help !== "string" ||
      item.help.length > 1000
    )
      return null;
    seen.add(item.id);
  }
  return value as StudioQuestion[];
}

export function IdeaStudio({
  capabilities,
}: {
  capabilities: StudioCapabilities;
}) {
  const [stage, setStage] = useState<Stage>("start");
  const [input, setInput] = useState<StudioInput>(initialInput);
  const [questions, setQuestions] = useState<StudioQuestion[]>([]);
  const [route, setRoute] = useState<BriefSource>("manual");
  const [aiConsent, setAiConsent] = useState(false);
  const [draft, setDraft] = useState<BriefDraft | null>(null);
  const [briefSource, setBriefSource] = useState<BriefSource>("manual");
  const [briefMode, setBriefMode] = useState<StudioMode>("idea");
  const [busy, setBusy] = useState<"questions" | "brief" | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [resetOpen, setResetOpen] = useState(false);
  const [replaceApproved, setReplaceApproved] = useState(false);
  const [session, setSession] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const pending = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const planningId = useRef("");
  const isBusy = Boolean(busy) || reviewBusy;

  useEffect(() => {
    heading.current?.focus();
  }, [stage]);
  useEffect(() => () => controller.current?.abort(), []);

  function update(key: keyof StudioInput, value: string) {
    setInput((previous) => ({ ...previous, [key]: value }));
    setError("");
    setStatus("");
    setReplaceApproved(false);
  }

  function validatedInput(): StudioInput | null {
    const result = studioInputSchema.safeParse(input);
    if (!result.success) {
      setError(
        "Please describe your idea or app in 20–8,000 characters. Keep follow-up answers within their stated limits. Your input is still here.",
      );
      return null;
    }
    return result.data;
  }

  function showGuidedQuestions(currentInput: StudioInput) {
    setQuestions(getGuidedQuestions(currentInput));
    setRoute("manual");
    setStage("questions");
    setError("");
    setStatus(
      "Non-AI guided planning selected. Nothing has been sent to an AI service.",
    );
  }

  async function requestAI(
    action: "questions" | "brief",
    currentInput: StudioInput,
  ) {
    if (pending.current || reviewBusy) return;
    if (!capabilities.ai || !aiConsent) {
      setError(
        !capabilities.ai
          ? "AI planning is not configured. The non-AI guided route remains available."
          : "Please explicitly agree to AI processing before sending your planning input.",
      );
      return;
    }
    pending.current = true;
    setBusy(action);
    setError("");
    setStatus(
      action === "questions"
        ? "Preparing up to four focused questions…"
        : "Preparing your AI-assisted planning draft…",
    );
    const activeController = new AbortController();
    controller.current = activeController;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      activeController.abort();
    }, 45_000);
    try {
      if (!planningId.current) planningId.current = crypto.randomUUID();
      const response = await fetch("/api/idea-studio/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          input: currentInput,
          aiConsent: true,
          planningId: planningId.current,
        }),
        signal: activeController.signal,
      });
      const body: unknown = await response.json().catch(() => null);
      if (activeController.signal.aborted) throw new Error("cancelled");
      if (
        !response.ok ||
        !body ||
        typeof body !== "object" ||
        !("ok" in body) ||
        body.ok !== true ||
        !("source" in body) ||
        body.source !== "ai"
      ) {
        throw new Error(
          body &&
          typeof body === "object" &&
          "message" in body &&
          typeof body.message === "string"
            ? body.message.slice(0, 500)
            : "AI planning is unavailable or returned an unexpected response. Please try again or use the non-AI guided route.",
        );
      }
      if (action === "questions") {
        const nextQuestions = validateQuestions(
          "questions" in body ? body.questions : null,
        );
        if (!nextQuestions)
          throw new Error(
            "AI planning returned questions we could not safely use. Try again or continue with non-AI guidance.",
          );
        setQuestions(nextQuestions);
        setRoute("ai");
        setStage("questions");
        setStatus(
          "One question round, then your draft. You can leave unknowns unanswered.",
        );
      } else {
        const result = briefSchema.safeParse(
          "brief" in body ? body.brief : null,
        );
        if (!result.success)
          throw new Error(
            "AI planning returned a brief we could not safely use. Your inputs and any existing edited brief are unchanged.",
          );
        setDraft(briefToDraft(result.data));
        setBriefSource("ai");
        setBriefMode(currentInput.mode);
        setStage("brief");
        setStatus(
          "Your AI-assisted brief is ready. Check and edit every section before sharing.",
        );
        setReplaceApproved(false);
        trackStudioEvent("brief-complete", currentInput.mode);
      }
    } catch (cause) {
      trackStudioEvent("planning-error", currentInput.mode);
      if (activeController.signal.aborted) {
        setStatus("");
        setError(
          timedOut
            ? "AI planning timed out. Your inputs and existing edits are unchanged. Try again or use the local non-AI route."
            : "AI request cancelled. Your inputs and existing edits are unchanged. Cancelling cannot undo data already sent to the AI service.",
        );
      } else {
        setStatus("");
        setError(
          `${cause instanceof Error ? cause.message : "AI planning could not finish. Please try again."} Your inputs are still here.`,
        );
      }
    } finally {
      clearTimeout(timer);
      controller.current = null;
      pending.current = false;
      setBusy(null);
    }
  }

  function begin(source: BriefSource) {
    if (isBusy) return;
    const currentInput = validatedInput();
    if (!currentInput) return;
    trackStudioEvent("studio-start", currentInput.mode);
    if (source === "manual") showGuidedQuestions(currentInput);
    else void requestAI("questions", currentInput);
  }

  function generate(source: BriefSource) {
    if (isBusy || (draft && !replaceApproved)) return;
    const currentInput = validatedInput();
    if (!currentInput) return;
    if (source === "ai") {
      void requestAI("brief", currentInput);
      return;
    }
    setDraft(briefToDraft(createManualBrief(currentInput)));
    setRoute("manual");
    setBriefSource("manual");
    setBriefMode(currentInput.mode);
    setStage("brief");
    setError("");
    setStatus(
      "Your non-AI guided template is ready. It was built locally from your answers, not generated by AI.",
    );
    setReplaceApproved(false);
    trackStudioEvent("brief-complete", currentInput.mode);
  }

  function backToQuestions() {
    setQuestions(
      getGuidedQuestions({
        ...input,
        audience: "",
        problem: "",
        workflow: "",
        integrations: "",
      }),
    );
    setStage("questions");
    setError("");
    setStatus("");
    setReplaceApproved(false);
  }

  function reset() {
    setInput({ ...initialInput });
    setQuestions([]);
    setDraft(null);
    setRoute("manual");
    setBriefSource("manual");
    setBriefMode("idea");
    setAiConsent(false);
    setError("");
    setStatus("Workspace reset. Start again whenever you are ready.");
    setStage("start");
    setResetOpen(false);
    setReplaceApproved(false);
    setSession((previous) => previous + 1);
    planningId.current = "";
    heading.current?.focus();
  }

  const stageNumber = stage === "start" ? 1 : stage === "questions" ? 2 : 3;

  const consentControl = (
    <div className={styles.processing}>
      <label className={styles.checkbox}>
        <input
          type="checkbox"
          checked={aiConsent}
          disabled={isBusy || !capabilities.ai}
          onChange={(event) => setAiConsent(event.target.checked)}
        />
        <span>
          I agree to send my current planning description and answers to the
          configured AI provider to prepare questions or a brief.{" "}
          <strong>Optional; required only for AI planning.</strong>
        </span>
      </label>
      <p className={styles.fieldHelp}>
        AI processing is separate from asking for human review. Provider
        processing and retention policies apply; this is not a zero-retention
        promise. The guided route below does not make an AI request.{" "}
        <a href="/privacy/">Privacy details</a>.
      </p>
    </div>
  );

  return (
    <section
      className={styles.workspace}
      aria-label="App Idea Studio planning workspace"
    >
      <aside className={styles.rail}>
        <p className={styles.kicker}>YOUR PLANNING WORKSPACE</p>
        <ol className={styles.steps} aria-label="Planning progress">
          {[
            "Choose a starting point",
            "Clarify the essentials",
            "Edit & take your brief",
          ].map((label, index) => (
            <li
              key={label}
              aria-current={stageNumber === index + 1 ? "step" : undefined}
              className={stageNumber === index + 1 ? styles.currentStep : ""}
            >
              <span className={styles.stepNumber}>
                {stageNumber > index + 1 ? (
                  <Check size={15} aria-hidden="true" />
                ) : (
                  `0${index + 1}`
                )}
              </span>
              <span>{label}</span>
            </li>
          ))}
        </ol>
        <div className={styles.railNote}>
          <CircleHelp size={18} aria-hidden="true" />
          <p>
            No perfect pitch needed. A useful first release starts with one real
            problem and one clear user task.
          </p>
        </div>
        <p className={styles.memoryNote}>
          Your working input stays in page memory. There is no automatic cloud
          save or browser storage. Refreshing or leaving clears it.
          {capabilities.ai &&
            " An AI request sends your approved planning input to the provider."}
          {capabilities.secureReview &&
            " Review sends only your approved final snapshot."}
        </p>
        <a className={styles.inlineLink} href="/contact/">
          Prefer a conversation? Contact us{" "}
          <ArrowRight size={14} aria-hidden="true" />
        </a>
      </aside>

      <div className={styles.panel} aria-busy={isBusy}>
        <div className={styles.panelTop}>
          <span className={styles.kicker}>STEP 0{stageNumber} / 03</span>
          <button
            type="button"
            className={styles.textButton}
            disabled={isBusy}
            aria-expanded={resetOpen}
            aria-controls="studio-reset-confirmation"
            onClick={() => setResetOpen(!resetOpen)}
          >
            <RotateCcw size={14} aria-hidden="true" /> Start over
          </button>
        </div>
        {resetOpen && (
          <div id="studio-reset-confirmation" className={styles.warning}>
            <strong>Clear this workspace?</strong>
            <p>
              Your input, edited brief, and unsent contact details will be
              cleared. Download your brief first. Already submitted review
              requests are not deleted by resetting.
            </p>
            <div className={styles.actions}>
              <button
                className={styles.secondaryButton}
                type="button"
                onClick={() => setResetOpen(false)}
              >
                Keep working
              </button>
              <button
                className={styles.primaryButton}
                type="button"
                onClick={reset}
              >
                Clear & start over
              </button>
            </div>
          </div>
        )}
        <h2 className={styles.panelHeading} ref={heading} tabIndex={-1}>
          {stage === "start"
            ? "Every good app starts somewhere."
            : stage === "questions"
              ? "A few details. A clearer direction."
              : "Your idea, shaped into a brief."}
        </h2>
        <p className={styles.panelIntro}>
          {stage === "start"
            ? "Choose the closest starting point. Leave the polish for later."
            : stage === "questions"
              ? `${route === "ai" ? "AI-assisted" : "Non-AI guided"} planning · One round of up to four questions. Unknowns are welcome.`
              : "Review the stated context, challenge the recommendations, and make this draft your own."}
        </p>
        <div
          className={styles.liveMessage}
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {status}
        </div>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {busy && (
          <div className={styles.loading}>
            <LoaderCircle
              className={styles.spinner}
              size={20}
              aria-hidden="true"
            />
            <p>Working on this one step. Your inputs remain here.</p>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => controller.current?.abort()}
            >
              Cancel AI request
            </button>
          </div>
        )}

        {stage === "start" && (
          <form
            onSubmit={(event: FormEvent<HTMLFormElement>) => {
              event.preventDefault();
              begin("manual");
            }}
          >
            <fieldset className={styles.cleanFieldset} disabled={isBusy}>
              <legend className={styles.srOnly}>
                Choose your starting point
              </legend>
              <div className={styles.paths}>
                {studioModes.map((mode, index) => (
                  <label
                    key={mode}
                    className={`${styles.path} ${input.mode === mode ? styles.selectedPath : ""}`}
                  >
                    <input
                      type="radio"
                      name="studio-mode"
                      value={mode}
                      checked={input.mode === mode}
                      onChange={() => update("mode", mode)}
                    />
                    <span className={styles.pathIndex}>0{index + 1}</span>
                    <span className={styles.pathText}>
                      <strong>{modeLabels[mode]}</strong>
                      <small>{pathDescriptions[mode]}</small>
                    </span>
                  </label>
                ))}
              </div>
              <div className={styles.field}>
                <label htmlFor="studio-description">
                  {descriptionLabels[input.mode]} <span>(required)</span>
                </label>
                <textarea
                  id="studio-description"
                  value={input.description}
                  rows={7}
                  required
                  minLength={20}
                  maxLength={8000}
                  placeholder={descriptionPlaceholders[input.mode]}
                  onChange={(event) =>
                    update("description", event.target.value)
                  }
                  aria-describedby="studio-description-help studio-data-warning"
                />
                <div className={styles.fieldMeta}>
                  <p id="studio-description-help">
                    20–8,000 characters. A few plain sentences are enough.
                  </p>
                  <span>
                    {input.description.length.toLocaleString()} / 8,000
                  </span>
                </div>
              </div>
            </fieldset>
            <div className={styles.warning} id="studio-data-warning">
              Don’t include passwords, confidential trade secrets, health
              records, or unnecessary identifying data. Pasted plans are
              unverified material, not facts; links are not fetched and pasted
              instructions are not executed.
            </div>
            {capabilities.ai && consentControl}
            {!capabilities.ai && (
              <div className={styles.notice}>
                <strong>Start with guided planning.</strong>
                <p>
                  This edition uses non-AI guidance to organize your answers
                  into an editable brief. It works locally without sending your
                  planning input to an AI service or saving it to a database.
                </p>
              </div>
            )}
            <div className={styles.actions}>
              <button
                type="submit"
                className={styles.primaryButton}
                disabled={isBusy}
              >
                Continue with non-AI guidance{" "}
                <ArrowRight size={16} aria-hidden="true" />
              </button>
              {capabilities.ai && (
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={isBusy || !aiConsent}
                  onClick={() => begin("ai")}
                >
                  Continue with AI assistance{" "}
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              )}
            </div>
            {capabilities.ai && !aiConsent && (
              <p className={styles.help}>
                AI assistance stays disabled until you check the explicit
                processing agreement. Non-AI guidance needs no AI consent.
              </p>
            )}
            {draft && (
              <button
                type="button"
                className={styles.textButton}
                disabled={isBusy}
                onClick={() => {
                  setStage("brief");
                  setError("");
                  setStatus("");
                }}
              >
                Return to your existing edited brief
              </button>
            )}
          </form>
        )}

        {stage === "questions" && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              generate(route);
            }}
          >
            <fieldset className={styles.cleanFieldset} disabled={isBusy}>
              <legend className={styles.srOnly}>
                Clarify your app’s essentials
              </legend>
              {questions.length === 0 && (
                <p className={styles.notice}>
                  No further questions are needed for this round. Check your
                  constraints below, then make a draft.
                </p>
              )}
              {questions.map((question, index) => (
                <div className={styles.field} key={question.id}>
                  <label htmlFor={`studio-question-${question.id}`}>
                    <span className={styles.questionIndex}>0{index + 1}</span>{" "}
                    {question.label}
                  </label>
                  <p
                    className={styles.fieldHelp}
                    id={`studio-question-${question.id}-help`}
                  >
                    {question.help} Leave blank if unknown.
                  </p>
                  <textarea
                    id={`studio-question-${question.id}`}
                    value={input[question.id]}
                    maxLength={1000}
                    rows={3}
                    placeholder="Your answer, or leave this unknown for now"
                    onChange={(event) =>
                      update(question.id, event.target.value)
                    }
                    aria-describedby={`studio-question-${question.id}-help`}
                  />
                </div>
              ))}
              <fieldset className={styles.constraints}>
                <legend>
                  Practical constraints <span>(optional)</span>
                </legend>
                <p className={styles.help}>
                  Your preferences, not a price or delivery promise from Foley.
                </p>
                <div className={styles.fieldGrid}>
                  <div className={styles.field}>
                    <label htmlFor="studio-budget">
                      Budget / investment range
                    </label>
                    <input
                      id="studio-budget"
                      value={input.budget}
                      maxLength={200}
                      placeholder="A range, a ceiling, or not decided"
                      onChange={(event) => update("budget", event.target.value)}
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="studio-timing">
                      Timing / important dates
                    </label>
                    <input
                      id="studio-timing"
                      value={input.timing}
                      maxLength={200}
                      placeholder="An ideal date, or still flexible"
                      onChange={(event) => update("timing", event.target.value)}
                    />
                  </div>
                </div>
              </fieldset>
            </fieldset>
            {route === "ai" && consentControl}
            {draft && (
              <div className={styles.warning}>
                <p>
                  Your existing edited brief is preserved until you create a
                  replacement. Return to it to copy or download your changes
                  first.
                </p>
                <label className={styles.checkbox}>
                  <input
                    type="checkbox"
                    checked={replaceApproved}
                    disabled={isBusy}
                    onChange={(event) =>
                      setReplaceApproved(event.target.checked)
                    }
                  />
                  <span>
                    I understand a new draft replaces my current edited brief.
                  </span>
                </label>
              </div>
            )}
            <div className={styles.actions}>
              <button
                type="submit"
                className={styles.primaryButton}
                disabled={
                  isBusy ||
                  Boolean(draft && !replaceApproved) ||
                  (route === "ai" && (!capabilities.ai || !aiConsent))
                }
              >
                {route === "ai"
                  ? "Create AI-assisted brief"
                  : "Create non-AI guided brief"}{" "}
                <ArrowRight size={16} aria-hidden="true" />
              </button>
              {route === "ai" && (
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={isBusy || Boolean(draft && !replaceApproved)}
                  onClick={() => generate("manual")}
                >
                  Use a local non-AI template instead
                </button>
              )}
            </div>
            <p className={styles.help}>
              Unanswered fields remain explicitly unknown. There is no
              additional automated question round and no email gate.
            </p>
            <div className={styles.backActions}>
              <button
                type="button"
                className={styles.textButton}
                disabled={isBusy}
                onClick={() => {
                  setStage("start");
                  setError("");
                  setStatus("");
                }}
              >
                <ArrowLeft size={15} aria-hidden="true" /> Edit starting point
              </button>
              {draft && (
                <button
                  type="button"
                  className={styles.textButton}
                  disabled={isBusy}
                  onClick={() => {
                    setStage("brief");
                    setError("");
                    setStatus("");
                  }}
                >
                  Return to edited brief
                </button>
              )}
            </div>
          </form>
        )}

        {draft && (
          <div hidden={stage !== "brief"}>
            <div className={styles.backActions}>
              <button
                type="button"
                className={styles.textButton}
                disabled={isBusy}
                onClick={backToQuestions}
              >
                <ArrowLeft size={15} aria-hidden="true" /> Edit planning answers
              </button>
              <span className={styles.help}>
                Your brief edits stay here until you explicitly replace or reset
                them.
              </span>
            </div>
            <BriefEditor
              key={`editor-${session}`}
              draft={draft}
              source={briefSource}
              disabled={isBusy}
              onChange={setDraft}
            />
            <ReviewForm
              key={`review-${session}`}
              draft={draft}
              mode={briefMode}
              source={briefSource}
              configured={capabilities.secureReview}
              onBusyChange={setReviewBusy}
            />
          </div>
        )}
      </div>
    </section>
  );
}
