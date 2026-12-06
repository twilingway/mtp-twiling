import test from "node:test";
import assert from "node:assert/strict";
import {
  load,
  make,
  controller,
  preferences,
  model,
  tick
} from "./technical-pane-capture-order-fixture.mjs";

const { moveTechnicalIndicatorToPane: move, technicalInstanceLabel: label } = load(
  "screens/terminal/technical-indicator-widget-actions.js"
);
const { removeLegacyIndicator: remove } = load(
  "screens/terminal/legacy-indicator-widget-actions.js"
);

test("indicator widget moves one study to an existing pane, retaining all other studies and pane settings", async () => {
  const a = make("rsi", "a", { params: { length: 7 }, order: 0 });
  const b = make("atr", "b", { order: 4 });
  const c = controller([a, b], preferences(["a", "b"], 0.35));
  await move(c, "a", "pane:b");
  const p = c.getSnapshot().preferences;
  assert.deepEqual(p.technicalIndicators[0].pane, { kind: "pane", id: "b" });
  assert.equal(p.technicalIndicators[0].params.length, 7);
  assert.equal(p.technicalIndicators[0].order, 5);
  assert.equal(p.technicalIndicators[1], b);
  assert.deepEqual(p.technicalPaneLayout, preferences(["b"], 0.35));
  assert.deepEqual(
    model.technicalIndicatorGroups(p.technicalIndicators)[0].instances.map(({ id }) => id),
    ["b", "a"]
  );
  assert.equal(c.listeners.size, 0);
});

test("price and fresh-pane moves preserve instance settings and restore a readable persisted layout", async () => {
  const a = make("atr", "a", {
    params: { length: 10 },
    styles: { value: { color: "#112233", width: 2, visible: true } }
  });
  const c = controller([a], preferences(["a"], 0.3));
  await move(c, "a", "price");
  let p = c.getSnapshot().preferences;
  assert.deepEqual(p.technicalIndicators[0].pane, { kind: "overlay" });
  assert.deepEqual(p.technicalPaneLayout, []);
  await move(c, "a", "new");
  p = JSON.parse(JSON.stringify(c.getSnapshot().preferences));
  assert.equal(p.technicalIndicators[0].pane.kind, "pane");
  assert.notEqual(p.technicalIndicators[0].pane.id, "a");
  assert.equal(p.technicalPaneLayout[0].paneId, p.technicalIndicators[0].pane.id);
  assert.equal(p.technicalIndicators[0].params.length, 10);
  assert.deepEqual(p.technicalIndicators[0].styles, a.styles);
});

test("stale destinations, duplicate moves and unavailable studies never create phantom panes", async () => {
  const c = controller([make("atr", "a")], preferences(["a"]));
  await move(c, "a", "pane:removed");
  await move(c, "a", "pane:a");
  await move(c, "missing", "new");
  assert.equal(c.writes.length, 0);
});

test("queued widget commands are cancelled after an import or account boundary", async () => {
  for (const boundary of [
    (c) => c.update({ importingBackup: true }),
    (c) => c.update({ owner: "other" })
  ]) {
    const c = controller([make("atr", "a")], preferences(["a"]));
    let release;
    c.gate = new Promise((resolve) => {
      release = resolve;
    });
    const pending = move(c, "a", "price");
    await tick();
    boundary(c);
    release();
    await pending;
    assert.equal(c.writes.length, 0);
    assert.equal(c.listeners.size, 0);
  }
});

test("legacy widget removal disables and removes exactly one indicator and respects busy state", async () => {
  const c = controller([]);
  c.update({
    preferences: {
      ...c.getSnapshot().preferences,
      indicators: { ma: true, ema: true, mtpAll: false },
      chartSettings: { theme: "dark" }
    }
  });
  await remove(c, "ma");
  const p = c.getSnapshot().preferences;
  assert.equal(p.indicators.ma, false);
  assert.equal(p.indicators.ema, true);
  assert.deepEqual(p.chartSettings.removedIndicators, ["ma"]);
  assert.equal(p.chartSettings.theme, "dark");
  c.update({ backupBusy: true });
  await remove(c, "ema");
  assert.equal(c.writes.length, 1);
  assert.equal(c.listeners.size, 0);
});

test("ATR widget labels keep legacy smoothing explicit and honor status inputs preference", () => {
  const instance = make("atr", "atr", { params: { length: 14 } });
  assert.equal(label({ ...instance, params: { length: 14 } }), "ATR 14, RMA");
  assert.equal(label({ ...instance, display: { statusLineInputs: false } }), "ATR");
});
