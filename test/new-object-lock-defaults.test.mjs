import assert from "node:assert/strict";
import test from "node:test";
import { sourceModules } from "./helpers/watchlist-sections.mjs";

const line = (id, metadata = {}) => ({
  id,
  name: "segment",
  points: [
    { timestamp: 1000, value: 100 },
    { timestamp: 2000, value: 120 }
  ],
  ...metadata
});

function fixture(global = true) {
  const documents = new Map(),
    writes = [];
  const load = sourceModules({
    "screens/terminal/controller-transfer-guard.ts": { importWritable: () => true },
    "screens/terminal/drawing-market-context.ts": { drawingMarketContext: () => ({}) },
    "screens/terminal/workspace-annotations.ts": {
      subscribeWorkspaceAnnotations: () => () => {},
      writeWorkspaceAnnotations: async ({ owner, symbol, drawings, images }) => {
        const document = { owner, symbol, drawings: structuredClone(drawings), images };
        writes.push(document);
        documents.set(symbol, document);
      }
    }
  });
  const { TerminalEditing } = load("screens/terminal/controller-editing.ts");
  const { TerminalDrawingCreation } = load("screens/terminal/drawing-creation-draft.ts");
  const { addControllerDrawing } = load("screens/terminal/controller-drawing-create.ts");
  const { drawingObjectLocked } = load("model/drawing-lock.ts");
  const preferences = load("screens/terminal/controller-bridge.ts").defaultPreferences();
  const old = line("old"),
    other = line("other-symbol"),
    oldImage = {
      id: "old-image",
      owner: "alice",
      symbol: "ONE",
      name: "Old",
      point: { timestamp: 1000, value: 100 },
      width: 100,
      blob: new Blob()
    };
  let state = {
    owner: "alice",
    authenticated: true,
    ready: true,
    annotationReady: true,
    rows: [],
    activeTool: null,
    drawings: [old],
    images: [oldImage],
    selectedObject: null,
    preview: null,
    preferences: {
      ...preferences,
      symbol: "ONE",
      instrumentUid: "uid-ONE",
      timeframe: "1m",
      chartSettings: {
        ...preferences.chartSettings,
        drawingTools: { drawingsLocked: global, indicatorsLocked: true }
      }
    }
  };
  documents.set("TWO", { owner: "alice", symbol: "TWO", drawings: [other], images: [] });
  const chart = {
    plotSize: () => ({ width: 4000, height: 500 }),
    pointToPixel: ({ timestamp, value }) => ({ x: timestamp, y: value }),
    pixelToPoint: (timestamp, value) => ({ timestamp, value })
  };
  const update = (patch) => {
    state = { ...state, ...patch };
  };
  const controller = {
    chart,
    getSnapshot: () => state,
    update,
    notify: (message) => assert.fail(message),
    setPreview: (preview) => update({ preview })
  };
  controller.editing = new TerminalEditing({
    getState: () => state,
    getChart: () => chart,
    update,
    notify: controller.notify
  });
  controller.setDrawings = (drawings) => controller.editing.change({ drawings });
  controller.addDrawing = (drawing) => addControllerDrawing(controller, drawing);
  controller.drawingCreation = new TerminalDrawingCreation({
    getState: () => state,
    update,
    addDrawing: controller.addDrawing,
    isAlive: () => true
  });
  const flags = structuredClone(state.preferences.chartSettings.drawingTools);
  const create = (tool) => {
    update({ activeTool: tool });
    const { createDrawingInput } = load("screens/terminal/chart-drawing-touch.ts");
    return createDrawingInput(controller, ({ x, y }) => ({ timestamp: x, value: y }));
  };
  const event = { pointerType: "mouse", pointerId: 1, preventDefault() {}, stopPropagation() {} };
  const locked = (object) => drawingObjectLocked(object, state.preferences.chartSettings);
  return {
    load,
    controller,
    documents,
    writes,
    old,
    other,
    oldImage,
    flags,
    create,
    event,
    update,
    state: () => state,
    locked
  };
}

for (const global of [false, true])
  test(`fresh line preview and saved object are unlocked with global=${global}, without changing siblings or templates`, async () => {
    const f = fixture(global);
    const settings = f.state().preferences.chartSettings;
    f.update({
      preferences: {
        ...f.state().preferences,
        chartSettings: {
          ...settings,
          drawingTemplates: {
            "default:segment": {
              lock: true,
              globalLockExempt: false,
              settings: { color: "#123456" }
            }
          }
        }
      }
    });
    const input = f.create("segment");
    input.down(f.event, { x: 1000, y: 100 });
    assert.equal(f.locked(f.state().preview), false);
    input.down(f.event, { x: 2000, y: 120 });
    await f.controller.editing.flush();
    assert.equal(f.locked(f.state().drawings[1]), false);
    assert.equal(f.state().drawings[1].settings.color, "#123456");
    assert.equal(f.locked(f.old), global);
    assert.equal(f.locked(f.oldImage), global);
    assert.equal(f.state().drawings[0], f.old);
    assert.deepEqual(f.state().preferences.chartSettings.drawingTools, f.flags);
    assert.equal(f.writes.length, 1, "creation does not issue a second unlock command");
  });

for (const name of ["text", "table"])
  test(`fresh ${name} is editable before Save and remains unlocked afterwards`, async () => {
    const f = fixture(),
      input = f.create(name);
    input.down(f.event, { x: 1000, y: 100 });
    const draft = f.state().drawingCreationDraft;
    assert.ok(draft);
    assert.equal(f.locked(draft.drawing), false);
    assert.equal(f.locked(f.state().preview), false);
    const edited = {
      ...draft.drawing,
      settings: { ...draft.drawing.settings, text: "New annotation" }
    };
    assert.equal(await f.controller.drawingCreation.commit(draft.token, edited), true);
    assert.equal(f.locked(f.state().drawings[1]), false);
    assert.equal(f.locked(f.state().drawings[0]), true);
    assert.deepEqual(f.state().preferences.chartSettings.drawingTools, f.flags);
  });

test("fresh emoji uses the same unlocked one-click factory", async () => {
  const f = fixture(),
    input = f.create("emoji");
  input.down(f.event, { x: 1000, y: 100 });
  await f.controller.editing.flush();
  assert.equal(f.state().drawings[1].name, "emoji");
  assert.equal(f.locked(f.state().drawings[1]), false);
  assert.equal(f.state().drawingCreationDraft, undefined);
  assert.equal(f.locked(f.old), true);
});

test("direct annotation begin defaults only missing metadata and Save preserves a manually chosen lock", async () => {
  const f = fixture();
  f.update({ activeTool: "text" });
  const { annotationDefaults } = f.load("model/drawing-annotation.ts");
  const drawing = {
    id: "new-text",
    name: "text",
    points: [{ timestamp: 1000, value: 100 }],
    settings: { ...annotationDefaults("text"), text: "Editable" }
  };
  const token = f.controller.drawingCreation.begin(drawing);
  assert.equal(f.locked(f.state().drawingCreationDraft.drawing), false);
  const locked = { ...f.state().drawingCreationDraft.drawing, lock: true, globalLockExempt: false };
  assert.equal(await f.controller.drawingCreation.commit(token, locked), true);
  assert.equal(f.locked(f.state().drawings[1]), true);
  assert.equal(f.state().drawings[1].lock, true);
  const explicit = { ...drawing, id: "explicit-text", lock: true };
  f.controller.drawingCreation.begin(explicit);
  assert.equal(f.state().drawingCreationDraft.drawing.lock, true);
});

test("fresh image starts unlocked while the existing image and both global flags remain locked", async () => {
  const f = fixture();
  await f.controller.editing.attachImage(new File(["image"], "New.png", { type: "image/png" }));
  assert.equal(f.state().images.length, 2);
  assert.equal(f.locked(f.state().images[1]), false);
  assert.equal(f.state().images[0], f.oldImage);
  assert.equal(f.locked(f.oldImage), true);
  assert.deepEqual(f.state().preferences.chartSettings.drawingTools, f.flags);
});

test("direct add, undo/redo and serialized reload preserve fresh defaults and other symbols", async () => {
  const f = fixture(),
    untouched = structuredClone(f.documents.get("TWO"));
  await f.controller.addDrawing(line("fresh"));
  assert.equal(f.locked(f.state().drawings[1]), false);
  await f.controller.editing.undo();
  assert.equal(f.state().drawings.length, 1);
  assert.equal(f.locked(f.state().drawings[0]), true);
  await f.controller.editing.redo();
  assert.equal(f.locked(f.state().drawings[1]), false);
  const { validateBackup } = f.load("model/backup-format.ts");
  const restored = validateBackup(
    JSON.parse(
      JSON.stringify({
        application: "personal-terminal",
        schemaVersion: 2,
        drawings: [{ symbol: "ONE", items: f.state().drawings }],
        images: [],
        layout: f.state().preferences
      })
    )
  );
  f.update({ drawings: restored.drawings[0].items });
  assert.equal(f.locked(f.state().drawings[1]), false);
  assert.equal(f.locked(f.state().drawings[0]), true);
  f.update({
    preferences: { ...f.state().preferences, symbol: "TWO" },
    drawings: f.documents.get("TWO").drawings
  });
  assert.equal(f.locked(f.state().drawings[0]), true);
  assert.deepEqual(f.documents.get("TWO"), untouched);
  assert.equal(
    f.writes.some((write) => write.symbol === "TWO"),
    false
  );
  assert.deepEqual(f.state().preferences.chartSettings.drawingTools, f.flags);
});

test("clipboard accepts strict boolean exemptions and clone/paste retain explicit source lock states", async () => {
  const f = fixture();
  await f.controller.addDrawing(line("fresh"));
  const { encodeDrawingClipboard, parseObjectClipboard } = f.load("model/drawing-editing.ts");
  const fresh = f.state().drawings[1],
    text = f.controller.editing.copySelected();
  assert.ok(text);
  assert.deepEqual(parseObjectClipboard(text).drawing, fresh);
  await f.controller.editing.paste(text);
  assert.equal(f.locked(f.state().drawings[2]), false);
  const explicit = line("locked-source", { lock: true, globalLockExempt: false });
  await f.controller.editing.clone(explicit);
  assert.equal(f.locked(f.state().drawings[3]), true);
  assert.equal(f.state().drawings[3].globalLockExempt, false);
  await f.controller.editing.paste(encodeDrawingClipboard(explicit, "locked"));
  assert.equal(f.locked(f.state().drawings[4]), true);
  assert.equal(f.state().drawings[4].lock, true);
  for (const globalLockExempt of ["true", 1, null, {}, []]) {
    assert.equal(encodeDrawingClipboard({ ...fresh, globalLockExempt }, "bad"), null);
    assert.equal(
      parseObjectClipboard(
        JSON.stringify({ ...JSON.parse(text), drawing: { ...fresh, globalLockExempt } })
      ),
      null
    );
  }
});
