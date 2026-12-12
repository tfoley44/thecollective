import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const ts = require("typescript");
const filename = fileURLToPath(
  new URL("../../lib/studio-events.ts", import.meta.url),
);
const module = new Module(filename);
module._compile(
  ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText,
  filename,
);
const { trackStudioEvent } = module.exports;
test("local Studio events contain only the fixed event name and mode", () => {
  const previous = globalThis.window;
  const received = [];
  globalThis.window = {
    dispatchEvent: (event) => {
      received.push(event);
      return true;
    },
  };
  try {
    trackStudioEvent("brief-complete", "idea");
    assert.equal(received[0].type, "foley:studio");
    assert.deepEqual(received[0].detail, {
      event: "brief-complete",
      mode: "idea",
    });
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});
test("unknown event names or mode values cannot carry content through the hook", () => {
  const previous = globalThis.window;
  const received = [];
  globalThis.window = {
    dispatchEvent: (event) => {
      received.push(event);
      return true;
    },
  };
  try {
    trackStudioEvent("confidential prompt", "idea");
    trackStudioEvent("studio-start", "confidential contact");
    assert.equal(received.length, 0);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});
