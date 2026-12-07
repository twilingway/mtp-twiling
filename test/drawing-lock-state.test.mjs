import assert from "node:assert/strict";
import test from "node:test";
import { sourceModules } from "./helpers/watchlist-sections.mjs";

const drawing = (id) => ({
  id,
  name: "segment",
  points: [
    { timestamp: 1000, value: 10 },
    { timestamp: 2000, value: 20 }
  ]
});

test("fresh lock defaults keep shared modes and older lock metadata unchanged", () => {
  const { initialDrawingLock, withInitialDrawingLock, drawingObjectLocked } =
    sourceModules()("model/drawing-lock.js");
  for (const drawingsLocked of [false, true]) {
    const settings = { drawingTools: { drawingsLocked, indicatorsLocked: true } };
    const before = structuredClone(settings),
      old = drawing("old");
    const fresh = { ...drawing("fresh"), ...initialDrawingLock(settings) };
    assert.equal(drawingObjectLocked(fresh, settings), false);
    assert.equal(drawingObjectLocked(old, settings), drawingsLocked);
    assert.deepEqual(settings, before);
    assert.equal(Object.hasOwn(old, "globalLockExempt"), false);
    for (const metadata of [
      { lock: true },
      { lock: false },
      { globalLockExempt: true },
      { globalLockExempt: false }
    ]) {
      const explicit = { ...drawing("explicit"), ...metadata };
      assert.equal(withInitialDrawingLock(explicit, settings), explicit);
    }
    const missing = drawing("missing");
    assert.deepEqual(withInitialDrawingLock(missing, settings), {
      ...missing,
      ...initialDrawingLock(settings)
    });
  }
});

test("individual unlock persists and one undo/redo preserves the other globally locked objects", async () => {
  const writes = [];
  const load = sourceModules({
    "services/storage.ts": {
      saveAnnotationDocument: async (owner, symbol, drawings, images) =>
        writes.push(structuredClone({ owner, symbol, drawings, images }))
    }
  });
  const { TerminalEditing } = load("screens/terminal/controller-editing.js");
  const { TerminalDrawingTools } = load("screens/terminal/controller-drawing-tools.js");
  const { drawingObjectLocked } = load("model/drawing-lock.js");
  let state = {
    owner: "alice",
    rows: [],
    preferences: {
      symbol: "ONE",
      chartSettings: { drawingTools: { drawingsLocked: true, indicatorsLocked: true } }
    },
    drawings: [drawing("first"), drawing("second")],
    images: [],
    selectedObject: "first"
  };
  const controller = {
    getSnapshot: () => state,
    editing: new TerminalEditing({
      getState: () => state,
      getChart: () => null,
      update: (patch) => {
        state = { ...state, ...patch };
      },
      notify: (message) => assert.fail(message)
    })
  };
  const tools = new TerminalDrawingTools(controller);
  await tools.toggleSelectedLock();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].drawings[0].globalLockExempt, true);
  assert.equal(drawingObjectLocked(state.drawings[0], state.preferences.chartSettings), false);
  assert.equal(drawingObjectLocked(state.drawings[1], state.preferences.chartSettings), true);
  await controller.editing.undo();
  assert.equal(drawingObjectLocked(state.drawings[0], state.preferences.chartSettings), true);
  await controller.editing.redo();
  assert.equal(drawingObjectLocked(state.drawings[0], state.preferences.chartSettings), false);
  assert.equal(drawingObjectLocked(state.drawings[1], state.preferences.chartSettings), true);
  assert.equal(state.preferences.chartSettings.drawingTools.drawingsLocked, true);
  assert.equal(state.preferences.chartSettings.drawingTools.indicatorsLocked, true);
  assert.equal(state.selectedObject, "first");
});

test("strict backups and image rehydration preserve only boolean global-lock exemptions", () => {
  const load = sourceModules();
  const { validateBackup } = load("model/backup-format.js");
  const { sanitizeDriveBackup } = load("services/drive/backup.js");
  const { imageAsset } = load("services/types.js");
  const backup = {
    application: "personal-terminal",
    schemaVersion: 2,
    drawings: [{ symbol: "ONE", items: [{ ...drawing("first"), globalLockExempt: true }] }],
    images: [
      {
        id: "photo",
        symbol: "ONE",
        name: "Photo",
        type: "image/png",
        point: { timestamp: 1000, value: 10 },
        width: 100,
        data: "",
        globalLockExempt: true
      }
    ]
  };
  const clean = sanitizeDriveBackup(backup);
  assert.equal(clean.drawings[0].items[0].globalLockExempt, true);
  assert.equal(clean.images[0].globalLockExempt, true);
  assert.equal(validateBackup(clean).images[0].globalLockExempt, true);
  const image = imageAsset({ ...backup.images[0], owner: "alice", blob: new Blob() });
  assert.equal(image.globalLockExempt, true);
  for (const invalid of ["true", 1, null, {}]) {
    assert.throws(() =>
      validateBackup({
        ...backup,
        drawings: [{ symbol: "ONE", items: [{ ...drawing("first"), globalLockExempt: invalid }] }]
      })
    );
    assert.throws(() =>
      validateBackup({ ...backup, images: [{ ...backup.images[0], globalLockExempt: invalid }] })
    );
  }
});
