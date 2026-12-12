import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const project = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(resolve(project, "package.json"));
const ts = require("typescript");

// Deterministic hook/element inspection, not a browser or a DOM simulation.
// Event handlers run unchanged; network calls are always mocked.
function componentHarness(file, exportName, initialProps) {
  const slots = [];
  let cursor = 0;
  let effects = [];
  let tree;
  const equalDeps = (left, right) =>
    left &&
    right &&
    left.length === right.length &&
    left.every((value, index) => Object.is(value, right[index]));
  const hooks = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots))
        slots[index] = typeof initial === "function" ? initial() : initial;
      return [
        slots[index],
        (value) => {
          slots[index] =
            typeof value === "function" ? value(slots[index]) : value;
        },
      ];
    },
    useRef(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
    useMemo(callback, deps) {
      const index = cursor++;
      if (!equalDeps(slots[index]?.deps, deps))
        slots[index] = { deps, value: callback() };
      return slots[index].value;
    },
    useEffect(callback, deps) {
      const index = cursor++;
      if (!equalDeps(slots[index]?.deps, deps)) {
        effects.push(() => {
          slots[index]?.cleanup?.();
          slots[index] = { deps, cleanup: callback() };
        });
      }
    },
  };
  const loaded = new Map();
  function load(relative) {
    const filename = resolve(project, relative);
    if (loaded.has(filename)) return loaded.get(filename).exports;
    const instance = new Module(filename);
    instance.filename = filename;
    instance.paths = Module._nodeModulePaths(dirname(filename));
    loaded.set(filename, instance);
    const ordinary = instance.require.bind(instance);
    instance.require = (specifier) => {
      if (specifier === "react") return hooks;
      if (specifier.endsWith(".module.css"))
        return new Proxy({}, { get: (_, key) => String(key) });
      if (specifier.startsWith(".")) {
        for (const extension of [".ts", ".tsx"]) {
          const path = resolve(dirname(filename), `${specifier}${extension}`);
          try {
            readFileSync(path);
          } catch {
            continue;
          }
          return load(path);
        }
      }
      return ordinary(specifier);
    };
    instance._compile(
      ts.transpileModule(readFileSync(filename, "utf8"), {
        fileName: filename,
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2020,
          jsx: ts.JsxEmit.ReactJSX,
          esModuleInterop: true,
        },
      }).outputText,
      filename,
    );
    return instance.exports;
  }
  const component = load(file)[exportName];
  let props = initialProps;
  return {
    render(nextProps = props) {
      props = nextProps;
      cursor = 0;
      effects = [];
      tree = component(props);
      for (const effect of effects) effect();
      return tree;
    },
    find(predicate) {
      return elements(tree).find(predicate);
    },
    byId(id) {
      return elements(tree).find((node) => node.props?.id === id);
    },
    button(label) {
      return elements(tree).find(
        (node) => node.type === "button" && text(node).includes(label),
      );
    },
    text() {
      return text(tree);
    },
    load,
  };
}
function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object") return [];
  return [node, ...elements(node.props?.children)];
}
function text(node) {
  if (Array.isArray(node)) return node.map(text).join("");
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!node || typeof node !== "object") return "";
  return text(node.props?.children);
}
const settle = () => new Promise((done) => setImmediate(done));
const change = (node, value) =>
  node.props.onChange({ target: { value, checked: value } });
const studio = (capabilities = { ai: false, secureReview: false }) =>
  componentHarness("components/idea-studio/idea-studio.tsx", "IdeaStudio", {
    capabilities,
  });
const description = "Help neighborhood volunteers coordinate food collection.";

for (const mode of ["idea", "plan", "improve"]) {
  test(`${mode}: complete local UI path reveals the editable brief with zero network calls`, async () => {
    const oldFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = () => {
      calls++;
      throw new Error("Local path must not fetch");
    };
    try {
      const app = studio();
      app.render();
      change(
        app.find((node) => node.type === "input" && node.props.value === mode),
        mode,
      );
      app.render();
      change(app.byId("studio-description"), description);
      app.render();
      app
        .find((node) => node.type === "form")
        .props.onSubmit({ preventDefault() {} });
      app.render();
      assert.equal(
        elements(app.render()).filter((node) => node.type === "textarea")
          .length,
        4,
      );
      change(app.byId("studio-question-workflow"), "Claim a collection slot.");
      app.render();
      app
        .find((node) => node.type === "form")
        .props.onSubmit({ preventDefault() {} });
      app.render();
      const editor = app.find((node) => node.type?.name === "BriefEditor");
      assert.equal(editor.props.source, "manual");
      assert.match(editor.props.draft.firstRelease, /Claim a collection slot/);
      assert.equal(
        app.find((node) => node.type?.name === "ReviewForm").props.mode,
        mode,
      );
      assert.equal(calls, 0);
    } finally {
      globalThis.fetch = oldFetch;
    }
  });
}

test("local validation errors retain the description and do not change stage", () => {
  const app = studio();
  app.render();
  change(app.byId("studio-description"), "too short");
  app.render();
  app
    .find((node) => node.type === "form")
    .props.onSubmit({ preventDefault() {} });
  app.render();
  assert.equal(app.byId("studio-description").props.value, "too short");
  assert.match(app.text(), /20–8,000 characters/);
});

test("back/edit navigation preserves raw brief edits until explicit replacement", () => {
  const app = studio();
  app.render();
  change(app.byId("studio-description"), description);
  app.render();
  app
    .find((node) => node.type === "form")
    .props.onSubmit({ preventDefault() {} });
  app.render();
  app
    .find((node) => node.type === "form")
    .props.onSubmit({ preventDefault() {} });
  app.render();
  const original = app.find((node) => node.type?.name === "BriefEditor");
  original.props.onChange({
    ...original.props.draft,
    summary: "My approved edited words",
    firstRelease: "One\n\nTwo\n",
  });
  app.render();
  app.button("Edit planning answers").props.onClick();
  app.render();
  assert.equal(app.button("Create non-AI guided brief").props.disabled, true);
  app.button("Return to edited brief").props.onClick();
  app.render();
  const edited = app.find((node) => node.type?.name === "BriefEditor");
  assert.equal(edited.props.draft.summary, "My approved edited words");
  assert.equal(edited.props.draft.firstRelease, "One\n\nTwo\n");
});

test("AI consent is enforced in the handler, not just by the disabled button", async () => {
  const oldFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => {
    calls++;
    throw new Error("Consent missing");
  };
  try {
    const app = studio({ ai: true, secureReview: false });
    app.render();
    change(app.byId("studio-description"), description);
    app.render();
    app.button("Continue with AI assistance").props.onClick();
    await settle();
    app.render();
    assert.equal(calls, 0);
    assert.match(app.text(), /explicitly agree to AI processing/);
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test("AI malformed response preserves input and allows local guidance", async () => {
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async (_, request) => {
    assert.equal(JSON.parse(request.body).aiConsent, true);
    return Response.json({
      ok: true,
      source: "ai",
      questions: [{ id: "unexpected", label: "Bad", help: "Bad" }],
    });
  };
  try {
    const app = studio({ ai: true, secureReview: false });
    app.render();
    change(app.byId("studio-description"), description);
    app.render();
    change(
      app.find(
        (node) => node.type === "input" && node.props.type === "checkbox",
      ),
      true,
    );
    app.render();
    app.button("Continue with AI assistance").props.onClick();
    await settle();
    app.render();
    assert.equal(app.byId("studio-description").props.value, description);
    assert.match(app.text(), /could not safely use/);
    assert.equal(
      app.button("Continue with non-AI guidance").props.disabled,
      false,
    );
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test("AI cancellation preserves input and honestly states the processing boundary", async () => {
  const oldFetch = globalThis.fetch;
  globalThis.fetch = (_, request) =>
    new Promise((_, reject) =>
      request.signal.addEventListener("abort", () =>
        reject(new DOMException("Aborted", "AbortError")),
      ),
    );
  try {
    const app = studio({ ai: true, secureReview: false });
    app.render();
    change(app.byId("studio-description"), description);
    app.render();
    change(
      app.find(
        (node) => node.type === "input" && node.props.type === "checkbox",
      ),
      true,
    );
    app.render();
    app.button("Continue with AI assistance").props.onClick();
    app.render();
    app.button("Cancel AI request").props.onClick();
    await settle();
    app.render();
    assert.equal(app.byId("studio-description").props.value, description);
    assert.match(app.text(), /cannot undo data already sent/);
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test("review sends the edited snapshot, retains failures, reuses retry UUID, and changes UUID after editing", async () => {
  const oldFetch = globalThis.fetch;
  const submissions = [];
  globalThis.fetch = async (_, request) => {
    submissions.push(JSON.parse(request.body));
    return submissions.length < 3
      ? Response.json(
          { ok: false, message: "Storage unavailable" },
          { status: 503 },
        )
      : Response.json({
          ok: true,
          message: "Approved snapshot saved.",
          reference: "synthetic-reference",
        });
  };
  try {
    const helper = studio();
    const shared = helper.load("lib/idea-studio.ts");
    const draftHelper = helper.load("components/idea-studio/draft.ts");
    const brief = shared.createManualBrief({
      mode: "idea",
      description,
      audience: "Volunteers",
      problem: "Spreadsheets",
      workflow: "Claim a slot",
      integrations: "",
      budget: "",
      timing: "",
    });
    const editedDraft = {
      ...draftHelper.briefToDraft(brief),
      summary: "The exact edited final snapshot",
    };
    const app = componentHarness(
      "components/idea-studio/review-form.tsx",
      "ReviewForm",
      {
        draft: editedDraft,
        mode: "idea",
        source: "manual",
        configured: true,
        onBusyChange() {},
      },
    );
    app.render();
    app.button("Open optional review form").props.onClick();
    app.render();
    change(app.byId("studio-review-name"), "Jamie Example");
    app.render();
    change(app.byId("studio-review-email"), "jamie@example.com");
    app.render();
    const checkboxes = () =>
      elements(app.render()).filter(
        (node) => node.type === "input" && node.props.type === "checkbox",
      );
    change(checkboxes()[0], true);
    app.render();
    change(checkboxes()[2], true);
    app.render();
    await app
      .find((node) => node.type === "form")
      .props.onSubmit({ preventDefault() {} });
    app.render();
    assert.match(app.text(), /Storage unavailable/);
    assert.equal(
      app.byId("studio-review-email").props.value,
      "jamie@example.com",
    );
    assert.doesNotMatch(app.text(), /request was received/);
    await app
      .find((node) => node.type === "form")
      .props.onSubmit({ preventDefault() {} });
    app.render();
    assert.equal(submissions[0].requestId, submissions[1].requestId);
    assert.equal(
      submissions[0].brief.summary,
      "The exact edited final snapshot",
    );
    assert.equal(submissions[0].marketingOptIn, false);
    assert.equal(submissions[0].privacyAccepted, true);
    assert.equal("description" in submissions[0], false);
    change(app.byId("studio-review-company"), "Changed company");
    app.render();
    change(checkboxes()[2], true);
    app.render();
    await app
      .find((node) => node.type === "form")
      .props.onSubmit({ preventDefault() {} });
    app.render();
    assert.notEqual(submissions[2].requestId, submissions[1].requestId);
    assert.match(app.text(), /request was received/);
    assert.match(app.text(), /synthetic-reference/);
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test("edited brief copy and download use exact local Markdown without network", async () => {
  const helper = studio();
  const shared = helper.load("lib/idea-studio.ts");
  const draftHelper = helper.load("components/idea-studio/draft.ts");
  const editedDraft = {
    ...draftHelper.briefToDraft(
      shared.createManualBrief({
        mode: "idea",
        description,
        audience: "Volunteers",
        problem: "Spreadsheets",
        workflow: "Claim a slot",
        integrations: "",
        budget: "",
        timing: "",
      }),
    ),
    summary: "My exact edited local summary",
  };
  const expected = shared.briefToMarkdown(
    draftHelper.draftToBrief(editedDraft),
    "manual",
  );
  const originalNavigator = Object.getOwnPropertyDescriptor(
    globalThis,
    "navigator",
  );
  const originalDocument = Object.getOwnPropertyDescriptor(
    globalThis,
    "document",
  );
  const originalFetch = globalThis.fetch;
  const originalCreateURL = URL.createObjectURL;
  let copied;
  let blob;
  let clicked = false;
  let removed = false;
  const link = {
    click() {
      clicked = true;
    },
    remove() {
      removed = true;
    },
  };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      clipboard: {
        async writeText(value) {
          copied = value;
        },
      },
    },
  });
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      createElement(tag) {
        assert.equal(tag, "a");
        return link;
      },
      body: {
        appendChild(node) {
          assert.equal(node, link);
        },
      },
    },
  });
  globalThis.fetch = () => {
    throw new Error("Local export must not fetch");
  };
  URL.createObjectURL = (value) => {
    blob = value;
    return "blob:synthetic-local-export";
  };
  try {
    const app = componentHarness(
      "components/idea-studio/brief-editor.tsx",
      "BriefEditor",
      {
        draft: editedDraft,
        source: "manual",
        disabled: false,
        onChange() {},
      },
    );
    app.render();
    await app.button("Copy Markdown").props.onClick();
    app.render();
    assert.equal(copied, expected);
    app.button("Download .md").props.onClick();
    app.render();
    assert.equal(await blob.text(), expected);
    assert.equal(link.download, "foley-app-planning-brief.md");
    assert.equal(clicked && removed, true);
    assert.match(app.text(), /ready to download/);
  } finally {
    if (originalNavigator)
      Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete globalThis.navigator;
    if (originalDocument)
      Object.defineProperty(globalThis, "document", originalDocument);
    else delete globalThis.document;
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateURL;
  }
});

test("clipboard refusal preserves edited brief and exposes manual copy fallback", async () => {
  const helper = studio();
  const shared = helper.load("lib/idea-studio.ts");
  const draftHelper = helper.load("components/idea-studio/draft.ts");
  const draft = draftHelper.briefToDraft(
    shared.createManualBrief({
      mode: "idea",
      description,
      audience: "",
      problem: "",
      workflow: "",
      integrations: "",
      budget: "",
      timing: "",
    }),
  );
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      clipboard: {
        async writeText() {
          throw new Error("Unavailable");
        },
      },
    },
  });
  try {
    const app = componentHarness(
      "components/idea-studio/brief-editor.tsx",
      "BriefEditor",
      {
        draft,
        source: "manual",
        disabled: false,
        onChange() {},
      },
    );
    app.render();
    await app.button("Copy Markdown").props.onClick();
    app.render();
    assert.equal(
      app.byId("studio-copy-markdown").props.value,
      shared.briefToMarkdown(draftHelper.draftToBrief(draft), "manual"),
    );
    assert.match(app.text(), /Clipboard access is unavailable/);
    assert.ok(app.button("Download .md"));
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else delete globalThis.navigator;
  }
});
