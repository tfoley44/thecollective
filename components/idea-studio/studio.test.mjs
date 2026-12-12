import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const here = dirname(fileURLToPath(import.meta.url));
const project = resolve(here, "../..");
const require = createRequire(resolve(project, "package.json"));
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const loaded = new Map();

// No browser, new dependencies, real AI requests, or real review submissions.
// Transpile owned TS components in memory for pure helpers and server rendering.
function load(relativePath) {
  const filename = resolve(project, relativePath);
  if (loaded.has(filename)) return loaded.get(filename).exports;
  const instance = new Module(filename);
  instance.filename = filename;
  instance.paths = Module._nodeModulePaths(dirname(filename));
  loaded.set(filename, instance);
  const ordinaryRequire = instance.require.bind(instance);
  instance.require = (specifier) => {
    if (specifier.endsWith(".module.css")) {
      return new Proxy({}, { get: (_, key) => String(key) });
    }
    if (specifier.startsWith(".")) {
      const path = resolve(dirname(filename), specifier);
      for (const extension of [".ts", ".tsx"]) {
        try {
          readFileSync(`${path}${extension}`);
        } catch {
          continue;
        }
        return load(`${path}${extension}`);
      }
    }
    return ordinaryRequire(specifier);
  };
  const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
    fileName: filename,
  });
  instance._compile(outputText, filename);
  return instance.exports;
}

const shared = load("lib/idea-studio.ts");
const draftHelpers = load("components/idea-studio/draft.ts");
const { IdeaStudio } = load("components/idea-studio/idea-studio.tsx");
const { BriefEditor } = load("components/idea-studio/brief-editor.tsx");
const { ReviewForm } = load("components/idea-studio/review-form.tsx");
const input = {
  mode: "idea",
  description: "Help local volunteers coordinate weekly food collection.",
  audience: "Local volunteers",
  problem: "Coordinators currently use separate spreadsheets.",
  workflow: "Claim a collection slot and confirm completion.",
  integrations: "None known",
  budget: "Not yet decided",
  timing: "Flexible",
};
const manualBrief = shared.createManualBrief(input);
const draft = draftHelpers.briefToDraft(manualBrief);

for (const mode of shared.studioModes) {
  test(`${mode}: local guidance creates a schema-valid brief with no backend`, () => {
    const current = { ...input, mode };
    assert.equal(shared.studioInputSchema.safeParse(current).success, true);
    assert.equal(
      shared.briefSchema.safeParse(shared.createManualBrief(current)).success,
      true,
    );
    assert.match(
      shared.briefToMarkdown(shared.createManualBrief(current), "manual"),
      /non-AI guided/,
    );
    assert.match(
      shared.createManualBrief(current).assumptions[0],
      /not AI analysis/,
    );
  });
}

test("questions are bounded and answered material is not asked again", () => {
  const all = shared.getGuidedQuestions({
    ...input,
    audience: "",
    problem: "",
    workflow: "",
    integrations: "",
  });
  assert.equal(all.length, 4);
  assert.deepEqual(
    shared
      .getGuidedQuestions({ ...input, audience: "" })
      .map((item) => item.id),
    ["audience"],
  );
  assert.deepEqual(shared.getGuidedQuestions(input), []);
});

test("unknown answers remain visible and budget/timing stay optional", () => {
  const unknown = {
    ...input,
    audience: "",
    problem: "",
    workflow: "",
    integrations: "",
    budget: "",
    timing: "",
  };
  const brief = shared.createManualBrief(unknown);
  assert.equal(shared.briefSchema.safeParse(brief).success, true);
  assert.match(brief.audience, /Not specified/);
  assert.equal(brief.questions.length, 4);
  assert.match(brief.discoveryAgenda.join(" "), /not specified/);
});

test("raw list editing preserves blank lines while export normalizes only its snapshot", () => {
  const edited = {
    ...draft,
    title: "My edited title",
    firstRelease: "First priority\n\nSecond priority\n",
  };
  const converted = draftHelpers.draftToBrief(edited);
  assert.equal(edited.firstRelease, "First priority\n\nSecond priority\n");
  assert.deepEqual(converted.firstRelease, [
    "First priority",
    "Second priority",
  ]);
  const markdown = shared.briefToMarkdown(converted, "manual");
  assert.match(markdown, /# My edited title/);
  assert.match(markdown, /- First priority\n- Second priority/);
});

test("invalid edits can still export locally but fail the shared review schema", () => {
  const edited = { ...draft, title: "", firstRelease: "" };
  const brief = draftHelpers.draftToBrief(edited);
  assert.match(shared.briefToMarkdown(brief, "manual"), /non-AI guided/);
  assert.equal(shared.briefSchema.safeParse(brief).success, false);
});

test("unconfigured initial workspace honestly disables AI without disabling local guidance", () => {
  const html = renderToStaticMarkup(
    React.createElement(IdeaStudio, {
      capabilities: { ai: false, secureReview: false },
    }),
  );
  assert.match(html, /Start with guided planning/);
  assert.match(html, /Continue with non-AI guidance/);
  assert.doesNotMatch(html, /Continue with AI assistance/);
  assert.doesNotMatch(html, /type="checkbox"/);
  assert.doesNotMatch(html, /I agree to send my current planning/);
  assert.equal((html.match(/type="radio"/g) || []).length, 3);
  assert.doesNotMatch(html, /type="email"/);
});

test("configured AI still requires an initially unchecked explicit processing agreement", () => {
  const html = renderToStaticMarkup(
    React.createElement(IdeaStudio, {
      capabilities: { ai: true, secureReview: false },
    }),
  );
  assert.match(
    html,
    /I agree to send my current planning description and answers/,
  );
  assert.match(html, /disabled=""[^>]*>Continue with AI assistance/);
  assert.doesNotMatch(html, /type="checkbox"[^>]*checked=""/);
});

test("brief offers copy and download, not an email gate or an AI claim for the template", () => {
  const html = renderToStaticMarkup(
    React.createElement(BriefEditor, {
      draft,
      source: "manual",
      disabled: false,
      onChange() {},
    }),
  );
  assert.match(html, /Copy Markdown/);
  assert.match(html, /Download .md/);
  assert.match(html, /Non-AI guided template/);
  assert.match(html, /not a binding quote/i);
  assert.doesNotMatch(html, /type="email"/);
});

test("untrusted plan and brief text is escaped, never rendered as executable HTML", () => {
  const edited = {
    ...draft,
    summary: '<script>alert("no")</script><img src=x onerror=alert(1)>',
  };
  const html = renderToStaticMarkup(
    React.createElement(BriefEditor, {
      draft: edited,
      source: "manual",
      disabled: false,
      onChange() {},
    }),
  );
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /<img src=x/);
});

test("unconfigured review explains the storage boundary and offers ordinary contact only", () => {
  const html = renderToStaticMarkup(
    React.createElement(ReviewForm, {
      draft,
      mode: "idea",
      source: "manual",
      configured: false,
      onBusyChange() {},
    }),
  );
  assert.match(
    html,
    /Online brief submission is not available in this edition/,
  );
  assert.match(html, /your brief is not attached or sent automatically/);
  assert.match(html, /Take your brief. Start a conversation/);
  assert.match(html, /href="\/contact\/"/);
  assert.doesNotMatch(html, /mailto:/);
  assert.doesNotMatch(html, /<form/);
  assert.doesNotMatch(
    html,
    /<input|<button|Submit approved brief|Open optional review/,
  );
});

test("review is separate, starts collapsed, and all consent choices start unchecked", () => {
  const html = renderToStaticMarkup(
    React.createElement(ReviewForm, {
      draft,
      mode: "idea",
      source: "manual",
      configured: true,
      onBusyChange() {},
    }),
  );
  assert.match(html, /OPTIONAL/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /id="studio-review-form" hidden=""/);
  assert.doesNotMatch(html, /type="checkbox"[^>]*checked=""/);
  assert.match(html, /interaction are not\s+included separately/);
  assert.match(html, /marketing|occasional app-development/);
});

test("planning-only capabilities require no Studio credentials or remote calls", () => {
  const { getStudioCapabilities } = load("lib/studio-server.ts");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error("Planning-only capability inspection must not fetch");
  };
  try {
    for (const env of [
      {},
      {
        STUDIO_AI_ENABLED: "false",
        STUDIO_STORAGE_ENABLED: "false",
        STUDIO_NOTIFICATIONS_ENABLED: "false",
        STUDIO_PROVIDER_EVENTS_ENABLED: "false",
      },
      { STUDIO_AI_ENABLED: "true", STUDIO_STORAGE_ENABLED: "true" },
    ]) {
      assert.deepEqual(getStudioCapabilities(env), {
        ai: false,
        secureReview: false,
      });
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("planning-only privacy describes this site and no automatic contact transfer", () => {
  const { default: PrivacyPage } = load("app/privacy/page.tsx");
  const oldAI = process.env.STUDIO_AI_ENABLED;
  const oldStorage = process.env.STUDIO_STORAGE_ENABLED;
  process.env.STUDIO_AI_ENABLED = "false";
  process.env.STUDIO_STORAGE_ENABLED = "false";
  try {
    const html = renderToStaticMarkup(React.createElement(PrivacyPage));
    assert.match(html, /AI planning is not enabled on this site/);
    assert.match(html, /not automatically attached or transferred/);
    assert.match(html, /Marketing campaigns are not enabled on this site/);
    assert.doesNotMatch(html, /in this preview/);
  } finally {
    if (oldAI === undefined) delete process.env.STUDIO_AI_ENABLED;
    else process.env.STUDIO_AI_ENABLED = oldAI;
    if (oldStorage === undefined) delete process.env.STUDIO_STORAGE_ENABLED;
    else process.env.STUDIO_STORAGE_ENABLED = oldStorage;
  }
});
