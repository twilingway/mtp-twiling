import assert from "node:assert/strict";
import test from "node:test";
import { sourceModules } from "./helpers/watchlist-sections.mjs";

const binding = { kind: "indicator", instanceId: "atr-21", outputId: "atr" };
const instance = { id: "atr-21", definitionId: "atr", visible: true, params: { length: 21 } };

function fixture() {
  const load = sourceModules({
    react: { useCallback: (fn) => fn, useSyncExternalStore: (_subscribe, snapshot) => snapshot(), useState: () => [null, () => {}] },
    "react/jsx-runtime": { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    "i18n/messages.ts": { t: (value) => value },
    "model/technical-indicators/definitions.ts": { getTechnicalIndicatorDefinition: () => ({ status: "computed", outputs: [{ id: "atr" }] }) },
    "model/technical-indicators/scalar-mtp.ts": { scalarMtpPeriods: (preset) => preset === "mtp160" ? [4, 6, 8, 160] : [4, 6, 8, 640] },
    "screens/terminal/context.tsx": { useTerminal() {} },
    "screens/terminal/TechnicalIndicatorPanels.tsx": { TechnicalObjectTree() {} }
  });
  let state = { preferences: { timeframe: "1m", chartSettings: {}, indicators: { volume: true }, technicalIndicators: [instance] } };
  let projected = true, projections = 0;
  const listeners = new Set();
  const controller = {
    getSnapshot: () => state,
    chart: { drawingSpace: () => { projections++; return projected ? { key: "pane:atr" } : null; } },
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); }
  };
  return { load, controller, listeners, state: () => state, projections: () => projections,
    project: (value) => projected = value,
    change: (patch) => { state = { ...state, ...patch }; for (const listener of listeners) listener(); },
    instances: (instances) => { state = { ...state, preferences: { ...state.preferences, technicalIndicators: instances } }; for (const listener of listeners) listener(); } };
}

test("removed configured source immediately shows unavailable despite a stale adapter resolver", () => {
  const f = fixture();
  const { drawingBindingAvailable, observeDrawingBindingAvailability } = f.load("screens/terminal/drawing-binding-availability.ts");
  const { DrawingBindingStatus } = f.load("screens/terminal/drawings/ObjectTree.tsx");
  const drawing = { id: "line", binding, name: "segment", points: [{ timestamp: 100, value: 1.2345 }, { timestamp: 200, value: -2.3456 }] };
  const original = structuredClone(drawing);
  let notifications = 0;
  const stop = observeDrawingBindingAvailability(f.controller, binding, () => notifications++);
  assert.equal(DrawingBindingStatus({ controller: f.controller, binding }), null);
  const projections = f.projections();
  f.instances([]);
  assert.equal(drawingBindingAvailable(f.controller, binding), false);
  assert.equal(f.projections(), projections, "deleted configuration overrides stale native availability");
  assert.equal(notifications, 1);
  const badge = DrawingBindingStatus({ controller: f.controller, binding });
  assert.match(badge.props.children, /Шкала недоступна/);
  assert.deepEqual(drawing, original, "availability never rewrites orphan binding or exact coordinates");
  stop();
});

test("source restore waits for native readiness and removes the badge without selecting the drawing", () => {
  const f = fixture();
  const { drawingBindingAvailable, observeDrawingBindingAvailability } = f.load("screens/terminal/drawing-binding-availability.ts");
  const { DrawingBindingStatus } = f.load("screens/terminal/drawings/ObjectTree.tsx");
  const { chartAdapterReadySignal } = f.load("screens/terminal/chart-adapter-ready.ts");
  const { notifyChartValues } = f.load("screens/terminal/chart-values-observer.ts");
  let notifications = 0;
  const stop = observeDrawingBindingAvailability(f.controller, binding, () => notifications++);
  f.instances([]);
  f.project(false);
  f.instances([instance]);
  assert.equal(drawingBindingAvailable(f.controller, binding), false);
  assert.notEqual(DrawingBindingStatus({ controller: f.controller, binding }), null);
  f.project(true);
  chartAdapterReadySignal(f.controller).publish();
  assert.equal(drawingBindingAvailable(f.controller, binding), true);
  assert.equal(DrawingBindingStatus({ controller: f.controller, binding }), null);
  assert.equal(notifications, 2);
  f.project(false);
  notifyChartValues(f.controller);
  assert.equal(notifications, 3);
  f.project(true);
  notifyChartValues(f.controller);
  assert.equal(notifications, 4, "native output reconciliation also restores the badge");
  stop();
});

test("inactive outputs and volume obey current configuration before stale native reconciliation", () => {
  const f = fixture();
  const { drawingBindingAvailable } = f.load("screens/terminal/drawing-binding-availability.ts");
  assert.equal(drawingBindingAvailable(f.controller, { ...binding, outputId: "missing" }), false);
  f.instances([{ ...instance, styles: { atr: { visible: false } } }]);
  assert.equal(drawingBindingAvailable(f.controller, binding), false);
  const mtp = { ...instance, id: "mtp", definitionId: "mtp", params: { preset: "mtp160" } };
  f.instances([mtp]);
  assert.equal(drawingBindingAvailable(f.controller, { kind: "indicator", instanceId: "mtp", outputId: "sma-640" }), false);
  f.instances([{ ...mtp, params: { preset: "mtp640" } }]);
  assert.equal(drawingBindingAvailable(f.controller, { kind: "indicator", instanceId: "mtp", outputId: "sma-640" }), true);
  f.change({ preferences: { ...f.state().preferences, indicators: { volume: false } } });
  assert.equal(drawingBindingAvailable(f.controller, { kind: "legacy-volume" }), false);
});

test("unchanged quote/crosshair/value signals do not publish badge renders and cleanup removes all subscriptions", () => {
  const f = fixture();
  const { observeDrawingBindingAvailability } = f.load("screens/terminal/drawing-binding-availability.ts");
  const { chartAdapterReadySignal } = f.load("screens/terminal/chart-adapter-ready.ts");
  const { notifyChartValues } = f.load("screens/terminal/chart-values-observer.ts");
  let notifications = 0;
  const stop = observeDrawingBindingAvailability(f.controller, binding, () => notifications++);
  const before = f.projections();
  for (let index = 0; index < 20; index++) f.change({ crosshairBar: index, rows: [index] });
  assert.equal(f.projections(), before, "volatile controller fields skip the native availability resolver");
  for (let index = 0; index < 20; index++) notifyChartValues(f.controller);
  assert.equal(notifications, 0, "stable boolean snapshots never request React commits");
  stop();
  assert.equal(f.listeners.size, 0);
  f.project(false);
  const after = f.projections();
  f.instances([]);
  notifyChartValues(f.controller);
  chartAdapterReadySignal(f.controller).publish();
  assert.equal(f.projections(), after, "state, values and adapter-ready callbacks all detached");
  assert.equal(notifications, 0);
});
