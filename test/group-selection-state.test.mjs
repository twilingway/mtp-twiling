import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const root = fileURLToPath(new URL("../src/", import.meta.url));
const plain = (value) => JSON.parse(JSON.stringify(value));
const drawing = (id, patch = {}) => ({
  id,
  name: "segment",
  points: [
    { timestamp: 100, value: 10 },
    { timestamp: 200, value: 20 }
  ],
  ...patch
});

function fixture() {
  const writes = [];
  const storage = {
    saveAnnotationDocument: async (owner, symbol, drawings, images) => {
      writes.push({ owner, symbol, drawings: plain(drawings), images });
    },
    savePreferences: async () => {}
  };
  const context = vm.createContext({
    structuredClone,
    crypto,
    Blob,
    console,
    EventTarget,
    Event,
    AbortController,
    AbortSignal,
    DOMException,
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    window: { addEventListener() {}, removeEventListener() {} }
  });
  const cache = new Map();
  function load(relative) {
    const file = path.resolve(root, relative).replace(/\.js$/, ".ts");
    const key = path.relative(root, file).replaceAll(path.sep, "/");
    assert.ok(!key.startsWith("../"));
    if (["services/storage.ts", "services/storage-v2.ts"].includes(key)) return storage;
    if (key === "services/storage-db.ts")
      return new Proxy({}, { get: () => () => assert.fail("unexpected IndexedDB access") });
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {} };
    cache.set(file, module);
    const code = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
    }).outputText;
    new vm.Script(`(function(require,module,exports){${code}\n})`, { filename: file }).runInContext(
      context
    )(
      (spec) => load(path.relative(root, path.resolve(path.dirname(file), spec))),
      module,
      module.exports
    );
    return module.exports;
  }
  const { TerminalController } = load("screens/terminal/controller.ts");
  const controller = new TerminalController();
  controller.update({ drawings: [drawing("a"), drawing("b"), drawing("c")] });
  return { controller, writes, load };
}

test("controller normalizes a marquee group, preserves unrelated updates, and replaces it on single selection", () => {
  const { controller } = fixture();
  try {
    controller.selectObjects(["b", "a", "b", "missing"]);
    let state = controller.getSnapshot();
    assert.deepEqual(plain(state.selectedObjects), ["b", "a"]);
    assert.equal(state.selectedObject, null);
    const ids = state.selectedObjects;
    controller.update({ hoveredDrawingId: "c" });
    controller.setContext(null);
    assert.equal(controller.getSnapshot().selectedObjects, ids, "ticks do not rebuild selection");
    controller.selectObject("c");
    state = controller.getSnapshot();
    assert.equal(state.selectedObject, "c");
    assert.deepEqual(plain(state.selectedObjects), []);
    controller.selectObjects(["a", "b"]);
    controller.update({ drawings: state.drawings.filter((item) => item.id !== "a") });
    assert.deepEqual(plain(controller.getSnapshot().selectedObjects), ["b"]);
    assert.equal(controller.getSnapshot().selectedObject, "b");
    controller.selectObjects([]);
    assert.equal(controller.getSnapshot().selectedObject, null);
  } finally {
    controller.dispose();
  }
});

test("owner, instrument, interval, tool and import transitions clear transient group selection", () => {
  const { controller, load } = fixture();
  try {
    const { normalizeDrawingSelection } = load("screens/terminal/controller-drawing-selection.ts");
    const base = controller.getSnapshot();
    const previous = { ...base, selectedObjects: ["a", "b"], selectedObject: null };
    const patches = [
      { owner: "other" },
      { preferences: { ...base.preferences, symbol: "OTHER" } },
      { preferences: { ...base.preferences, instrumentUid: "other" } },
      { preferences: { ...base.preferences, timeframe: "4h" } },
      { activeTool: "segment" },
      { importingBackup: true },
      { importRecoveryRequired: true },
      { profileTransition: true },
      { selectedObject: null }
    ];
    for (const patch of patches) {
      const state = normalizeDrawingSelection(previous, { ...previous, ...patch }, patch);
      assert.equal(state.selectedObject, null, JSON.stringify(patch));
      assert.deepEqual(plain(state.selectedObjects), [], JSON.stringify(patch));
    }
  } finally {
    controller.dispose();
  }
});

test("group deletion is one undo operation and restores the complete selected group", async () => {
  const { controller, writes } = fixture();
  try {
    controller.selectObjects(["a", "b"]);
    await controller.tools.deleteSelectedObjects();
    assert.deepEqual(
      controller.getSnapshot().drawings.map((item) => item.id),
      ["c"]
    );
    assert.deepEqual(plain(controller.getSnapshot().selectedObjects), []);
    assert.equal(writes.length, 1);
    await controller.editing.undo();
    assert.deepEqual(
      controller.getSnapshot().drawings.map((item) => item.id),
      ["a", "b", "c"]
    );
    assert.deepEqual(plain(controller.getSnapshot().selectedObjects), ["a", "b"]);
    assert.equal(controller.getSnapshot().selectedObject, null);
    await controller.editing.undo();
    assert.equal(writes.length, 2, "selection itself does not create an undo step");
    await controller.editing.redo();
    assert.deepEqual(
      controller.getSnapshot().drawings.map((item) => item.id),
      ["c"]
    );
  } finally {
    controller.dispose();
  }
});

test("group deletion preserves locked drawings and global locks unless explicit deleteLocked is set", async () => {
  const { controller } = fixture();
  try {
    controller.update({ drawings: [drawing("a"), drawing("b", { lock: true }), drawing("c")] });
    controller.selectObjects(["a", "b"]);
    await controller.tools.deleteSelectedObjects();
    assert.deepEqual(
      controller.getSnapshot().drawings.map((item) => item.id),
      ["b", "c"]
    );
    assert.equal(controller.getSnapshot().selectedObject, "b");
    await controller.editing.undo();
    let state = controller.getSnapshot();
    controller.update({
      preferences: {
        ...state.preferences,
        chartSettings: {
          ...state.preferences.chartSettings,
          drawingTools: { drawingsLocked: true }
        }
      }
    });
    await controller.tools.deleteSelectedObjects();
    assert.equal(controller.getSnapshot().drawings.length, 3);
    state = controller.getSnapshot();
    controller.update({
      preferences: {
        ...state.preferences,
        chartSettings: {
          ...state.preferences.chartSettings,
          drawingTools: { drawingsLocked: true, deleteLocked: true }
        }
      }
    });
    await controller.tools.deleteSelectedObjects();
    assert.deepEqual(
      controller.getSnapshot().drawings.map((item) => item.id),
      ["c"]
    );
  } finally {
    controller.dispose();
  }
});

test("deferred deletion cannot remove a new selection or objects from another scope", async () => {
  for (const replacement of ["selection", "scope"]) {
    const { controller } = fixture();
    try {
      let release;
      controller.editing.flush = () =>
        new Promise((resolve) => {
          release = resolve;
        });
      controller.selectObjects(["a", "b"]);
      const deleting = controller.tools.deleteSelectedObjects();
      if (replacement === "selection") controller.selectObjects(["b", "c"]);
      else
        controller.update({
          preferences: { ...controller.getSnapshot().preferences, symbol: "OTHER" }
        });
      release();
      await deleting;
      assert.equal(controller.getSnapshot().drawings.length, 3);
    } finally {
      controller.dispose();
    }
  }
});

test("undo of an ordinary single-object change still restores its scalar selection", async () => {
  const { controller } = fixture();
  try {
    controller.selectObject("a");
    await controller.tools.deleteObject("a");
    await controller.editing.undo();
    assert.equal(controller.getSnapshot().selectedObject, "a");
    assert.deepEqual(plain(controller.getSnapshot().selectedObjects), []);
  } finally {
    controller.dispose();
  }
});

test("tree deletion preserves unrelated group selection and prunes a deleted member with undo", async () => {
  const { controller } = fixture();
  try {
    controller.selectObjects(["a", "b"]);
    await controller.tools.deleteObject("c");
    assert.deepEqual(plain(controller.getSnapshot().selectedObjects), ["a", "b"]);
    await controller.tools.deleteObject("b");
    assert.deepEqual(plain(controller.getSnapshot().selectedObjects), ["a"]);
    assert.equal(controller.getSnapshot().selectedObject, "a");
    await controller.editing.undo();
    assert.deepEqual(plain(controller.getSnapshot().selectedObjects), ["a", "b"]);
    assert.equal(controller.getSnapshot().selectedObject, null);
    assert.deepEqual(
      controller.getSnapshot().drawings.map((item) => item.id),
      ["a", "b"]
    );
  } finally {
    controller.dispose();
  }
});
