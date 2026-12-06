import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";
import { sourceModules } from "./helpers/watchlist-sections.mjs";

const load = sourceLoader({
  "i18n/messages.ts": { t: (value) => value },
  "screens/terminal/drawing-market-context.ts": { drawingMarketContext: () => ({}) }
});
const spaces = load("screens/terminal/drawing-space.ts");
const { createDrawingInput } = load("screens/terminal/chart-drawing-touch.ts");
const { findChartDrawing } = load("screens/terminal/chart-drawing-hit.ts");
const { createDrawingSelection } = load("screens/terminal/chart-drawing-selection.ts");
const { dragChartDrawing } = load("screens/terminal/chart-drawing-drag.ts");
const { paintChartDrawings } = load("screens/terminal/chart-drawing-paint.ts");
const { encodeDrawingClipboard, parseObjectClipboard } = load("model/drawing-editing.ts");
const { drawingToolSupportsBinding } = load("model/drawing-binding-policy.ts");

const bindingA = { kind: "indicator", instanceId: "atr-a", outputId: "atr" };
const bindingB = { kind: "indicator", instanceId: "atr-b", outputId: "atr" };
const line = (id, binding, value = 2) => ({
  id,
  name: "segment",
  ...(binding ? { binding } : {}),
  points: [
    { timestamp: 20, value },
    { timestamp: 120, value }
  ]
});
function fixture() {
  let generation = 1,
    removed = false;
  const space = (binding) => {
    if (binding && (removed || !["atr-a", "atr-b"].includes(binding.instanceId))) return null;
    const top = binding ? 200 : 0,
      scale = binding?.instanceId === "atr-b" ? 5 : 10;
    return {
      ...(binding ? { binding } : {}),
      key: binding ? "shared" : "main",
      generation,
      bounds: { left: 0, top, width: 400, height: binding ? 100 : 180 },
      precision: 1,
      minMove: 0.1,
      pointToPixel: ({ timestamp, value }) => ({ x: timestamp, y: top + 50 - value * scale }),
      pixelToPoint: (x, y) => ({ timestamp: x, value: (top + 50 - y) / scale })
    };
  };
  const chart = {
    plotSize: () => ({ width: 400, height: 180 }),
    pointToPixel: (point) => space().pointToPixel(point),
    pixelToPoint: (x, y) => space().pixelToPoint(x, y),
    drawingSpace: space,
    drawingSpaceAt: (x, y) =>
      x >= 0 && x < 400 && y >= 0 && y < 180
        ? space()
        : x >= 0 && x < 400 && y >= 200 && y < 300
          ? space(bindingA)
          : null
  };
  const state = {
    owner: "owner",
    activeTool: "segment",
    drawings: [],
    selectedObject: null,
    preferences: { symbol: "SBER", timeframe: "1m", chartSettings: {} }
  };
  const drawings = [],
    notices = [],
    captures = new Set();
  const controller = {
    chart,
    getSnapshot: () => state,
    setPreview: (value) => {
      state.preview = value;
    },
    addDrawing: (drawing) => drawings.push(drawing),
    notify: (message) => notices.push(message)
  };
  const element = {
    setPointerCapture: (id) => captures.add(id),
    hasPointerCapture: (id) => captures.has(id),
    releasePointerCapture: (id) => captures.delete(id),
    getBoundingClientRect: () => ({ left: 0, top: 0 })
  };
  const event = (type = "touch", x = 20, y = 230) => ({
    pointerType: type,
    pointerId: 1,
    currentTarget: element,
    target: null,
    button: 0,
    buttons: 1,
    clientX: x,
    clientY: y,
    preventDefault() {},
    stopPropagation() {}
  });
  return {
    chart,
    state,
    controller,
    drawings,
    notices,
    captures,
    event,
    move: () => generation++,
    remove: () => {
      removed = true;
      generation++;
    }
  };
}

test("binding-aware resolver uses absolute CSS bounds, signed inverse and never falls back for orphan", () => {
  const f = fixture(),
    space = spaces.resolveDrawingSpace(f.chart, bindingA);
  assert.deepEqual(space.pointToPixel({ timestamp: 20, value: -1.2345 }), { x: 20, y: 262.345 });
  assert.ok(Math.abs(space.pixelToPoint(20, 262.345).value + 1.2345) < 1e-12);
  assert.equal(spaces.resolveDrawingSpace(f.chart, { ...bindingA, instanceId: "missing" }), null);
  assert.equal(spaces.drawingSpaceAt(f.chart, { x: 10, y: 190 }), null);
  const local = spaces.localDrawingChart(f.chart, space);
  assert.deepEqual(local.plotSize(), { width: 400, height: 100 });
  assert.deepEqual(local.pointToPixel({ timestamp: 10, value: 0 }), { x: 10, y: 50 });
});

for (const pointerType of ["touch", "mouse", "pen"])
  test(`${pointerType}: creation locks chosen second ATR across neighbouring price pane`, () => {
    const f = fixture();
    const input = createDrawingInput(
      f.controller,
      (p, _temporary, space) => space.pixelToPoint(p.x, p.y),
      () => f.chart.drawingSpace(bindingB)
    );
    input.down(f.event(pointerType), { x: 20, y: 230 });
    if (pointerType === "touch") input.up(f.event(pointerType), { x: 120, y: 100 });
    else input.down(f.event(pointerType), { x: 120, y: 100 });
    assert.deepEqual(f.drawings[0].binding, bindingB);
    assert.deepEqual(f.drawings[0].points, [
      { timestamp: 20, value: 4 },
      { timestamp: 120, value: 30 }
    ]);
    assert.equal(f.captures.size, 0);
  });

for (const change of ["move", "remove"])
  test(`incomplete creation cancels without persistence when source ${change}s`, () => {
    const f = fixture();
    const input = createDrawingInput(f.controller, (p, _temporary, space) =>
      space.pixelToPoint(p.x, p.y)
    );
    input.down(f.event(), { x: 20, y: 230 });
    f[change]();
    assert.equal(input.up(f.event(), { x: 120, y: 240 }), true);
    assert.equal(input.pending(), false);
    assert.equal(f.drawings.length, 0);
    assert.equal(f.state.preview, null);
    assert.equal(f.captures.size, 0);
  });

test("OHLCV tools explicitly reject indicator creation without a misleading market fallback", () => {
  for (const name of [
    "anchoredVwap",
    "anchoredVolumeProfile",
    "fixedRangeVolumeProfile",
    "barsPattern",
    "ghostFeed",
    "regressionTrend"
  ]) {
    const f = fixture();
    f.state.activeTool = name;
    const input = createDrawingInput(f.controller, () =>
      assert.fail("incompatible tool projected")
    );
    input.down(f.event(), { x: 20, y: 230 });
    assert.equal(f.drawings.length, 0);
    assert.match(f.notices[0], /OHLCV/);
    assert.equal(drawingToolSupportsBinding(name), true);
  }
  assert.equal(drawingToolSupportsBinding("rectangle", bindingA), true);
});

test("pane hit tests use each binding projection and cannot select neighbouring or orphan geometry", () => {
  const f = fixture();
  f.state.drawings = [
    line("main"),
    line("a", bindingA),
    line("b", bindingB),
    line("orphan", { ...bindingA, instanceId: "missing" })
  ];
  assert.equal(findChartDrawing(f.controller, { x: 70, y: 240 }).id, "b");
  assert.equal(findChartDrawing(f.controller, { x: 70, y: 230 }).id, "a");
  assert.equal(findChartDrawing(f.controller, { x: 70, y: 30 }).id, "main");
  f.remove();
  assert.equal(findChartDrawing(f.controller, { x: 70, y: 230 }), null);
});

test("pane painting keeps native local clipping and resolves separate bindings on a shared scale", () => {
  const f = fixture(),
    moves = [],
    rectangles = [];
  f.state.drawings = [
    line("main"),
    line("a", bindingA),
    line("b", bindingB),
    line("orphan", { ...bindingA, instanceId: "missing" })
  ];
  const ctx = new Proxy(
    { moveTo: (x, y) => moves.push([x, y]), rect: (...args) => rectangles.push(args) },
    {
      get: (target, key) => target[key] ?? (() => {}),
      set: (target, key, value) => ((target[key] = value), true)
    }
  );
  paintChartDrawings(
    f.controller,
    f.chart,
    ctx,
    400,
    100,
    () => assert.fail("main fallback"),
    "front",
    f.state.drawings,
    5,
    f.chart.drawingSpace(bindingA)
  );
  assert.deepEqual(moves, [
    [20, 30],
    [20, 40]
  ]);
  assert.deepEqual(rectangles, [
    [0, 0, 400, 100],
    [0, 0, 400, 100]
  ]);
});

test("pane drag retains numeric domain, grab offset and binding, then rejects changed generation", () => {
  const f = fixture(),
    original = line("a", bindingA, -1.2345),
    space = f.chart.drawingSpace(bindingA);
  const active = {
    id: "a",
    pointerId: 1,
    target: { kind: "body" },
    start: { x: 70, y: 262.345 },
    original,
    pixels: original.points.map(space.pointToPixel),
    token: 1,
    clone: false,
    cloneId: null,
    space
  };
  const moved = dragChartDrawing(
    active,
    { x: 90, y: 242.345 },
    f.chart,
    (p, _temporary, target) => target.pixelToPoint(p.x, p.y),
    100
  );
  assert.deepEqual(moved.binding, bindingA);
  assert.ok(Math.abs(moved.points[0].value - 0.7655) < 1e-10);
  assert.equal(moved.points[0].timestamp, 40);
  f.move();
  assert.equal(
    dragChartDrawing(active, { x: 90, y: 242.345 }, f.chart, () => assert.fail(), 100),
    null
  );
});

test("pane marquee selects shared-pane drawings only and cancels source movement atomically", () => {
  const f = fixture();
  let selected = ["previous"],
    box;
  f.state.drawings = [line("main"), line("a", bindingA), line("b", bindingB)];
  const input = createDrawingSelection({
    chart: () => f.chart,
    scope: () => "stable",
    enabled: () => true,
    hit: () => false,
    drawings: () => f.state.drawings,
    show: (value) => (box = value),
    select: (ids) => (selected = ids),
    closeMenu() {}
  });
  const event = (x, y) => ({ ...f.event("mouse", x, y), ctrlKey: true });
  input.down(event(10, 210));
  input.move(event(140, 250));
  assert.deepEqual(box, { left: 10, top: 210, right: 140, bottom: 250 });
  input.up(event(140, 250));
  assert.deepEqual(selected, ["a", "b"]);
  input.down(event(10, 210));
  f.move();
  input.up(event(140, 250));
  assert.deepEqual(selected, ["a", "b"]);
});

test("clipboard binding exact whitelist preserves unknown source identities and signed manual precision", () => {
  const drawing = line("orphan", { ...bindingA, instanceId: "missing" }, -1.2345);
  const encoded = encodeDrawingClipboard(drawing, "token");
  assert.deepEqual(parseObjectClipboard(encoded).drawing, drawing);
  assert.equal(
    encodeDrawingClipboard({ ...drawing, binding: { ...bindingA, token: "secret" } }, "token"),
    null
  );
});

test("numeric coordinate fields preserve exact entered finite values despite exchange and pane minMove", () => {
  const jsx = (type, props) => ({ type, props });
  const state = { candles: [], preferences: { symbol: "SBER", timeframe: "1m" }, rows: [] };
  const ui = sourceModules({
    react: { useState: () => [null, () => {}] },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "i18n/messages.ts": { t: (value) => value },
    "screens/terminal/context.tsx": { useTerminal: () => ({ state }) },
    "charts/price-format.ts": {
      nativePriceStep: () => 10,
      priceStepDecimals: () => 0,
      roundPriceToStep: (value, step) => (step ? Math.round(value / step) * step : value)
    }
  });
  const { DrawingCoordinatesFields } = ui("screens/terminal/drawings/DrawingCoordinatesFields.tsx");
  let change;
  const element = DrawingCoordinatesFields({
    points: [{ timestamp: 1_780_000_000_000, value: 0 }],
    binding: bindingA,
    point: (_index, patch) => (change = patch),
    setError() {}
  });
  const child = element.props.children[0].props.children[1],
    field = child.type(child.props).props;
  assert.equal(field.step, "any");
  field.onChange({ currentTarget: { value: "1.2345" } });
  assert.deepEqual(change, { value: 1.2345 });
  field.onChange({ currentTarget: { value: "-0.12345" } });
  assert.deepEqual(change, { value: -0.12345 });
});

test("shared-scale chooser requires an explicit ATR instance and permits changing and resetting it", () => {
  const f = fixture();
  f.state.preferences.technicalIndicators = ["atr-a", "atr-b"].map((id) => ({ id, definitionId: "atr" }));
  let request = null;
  const ref = { current: new Map() };
  const jsx = (type, props) => ({ type, props });
  const ui = sourceModules({
    react: { useCallback: (fn) => fn, useRef: () => ref, useState: () => [request, (value) => request = value] },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "i18n/messages.ts": { t: (value) => value },
    "model/technical-indicators/definitions.ts": { getTechnicalIndicatorDefinition: () => ({ status: "computed", shortTitle: "ATR", outputs: [{ id: "atr", title: "ATR" }] }) },
    "model/technical-indicators/scalar-mtp.ts": { scalarMtpPeriods: () => [] }
  });
  const { useDrawingSpaceChoice } = ui("screens/terminal/drawing-space-choice.tsx");
  let hook = useDrawingSpaceChoice(f.controller);
  assert.equal(hook.choose({ x: 20, y: 230 }), null);
  hook = useDrawingSpaceChoice(f.controller);
  const select = hook.chooser.props.children[0].props.children[1];
  select.props.onChange({ currentTarget: { value: JSON.stringify(["indicator", "atr-b", "atr"]) } });
  assert.deepEqual(hook.choose({ x: 20, y: 230 }).binding, bindingB);
  hook = useDrawingSpaceChoice(f.controller);
  assert.equal(hook.chooser.type, "button", "selected chooser closes to a compact change button");
  hook.chooser.props.onClick();
  hook = useDrawingSpaceChoice(f.controller);
  hook.chooser.props.children[0].props.children[1].props.onChange({ currentTarget: { value: JSON.stringify(["indicator", "atr-a", "atr"]) } });
  assert.deepEqual(hook.choose({ x: 20, y: 230 }).binding, bindingA);
  hook = useDrawingSpaceChoice(f.controller);
  hook.chooser.props.onClick();
  hook = useDrawingSpaceChoice(f.controller);
  hook.chooser.props.children[1].props.onClick();
  assert.equal(hook.choose({ x: 20, y: 230 }), null);
});

test("off-mode numeric pointer input bypasses OHLC magnet and instrument rounding, retaining signed and zero values", () => {
  const f = fixture(); let snaps = 0;
  f.state.preferences.indicators = {};
  f.state.candles = [];
  const ui = sourceModules({
    react: { useEffect() {}, useMemo: (fn) => fn(), useCallback: (fn) => fn },
    "model/drawing-magnet.ts": { snapDrawingPoint: () => { snaps++; return { timestamp: 20, value: 99 }; } },
    "charts/price-format.ts": { nativePriceStep: () => 10, roundPriceToStep: (value, step) => Math.round(value / step) * step },
    "model/selected-instrument.ts": { selectedMarketRow: () => null },
    "screens/terminal/chart-drawing-touch.ts": { createDrawingInput: () => ({}), observeOwnedDrawingTouch() {} }
  });
  const { useChartDrawingInput } = ui("screens/terminal/chart-drawing-input.ts");
  const { drawingPoint } = useChartDrawingInput(f.controller, f.state, { current: null }, { current: null });
  const space = f.chart.drawingSpace(bindingA);
  assert.ok(Math.abs(drawingPoint({ x: 20, y: 262.345 }, false, space).value + 1.2345) < 1e-12);
  assert.equal(drawingPoint({ x: 20, y: 250 }, false, space).value, 0);
  assert.equal(snaps, 0);
  assert.equal(drawingPoint({ x: 20, y: 20 }, false).value, 100);
  assert.equal(snaps, 1);
});

test("numeric weak/strong magnets snap only selected MACD output, preserving modifier and exact plotted offsets", () => {
  const f = fixture();
  const binding = { kind: "indicator", instanceId: "macd-a", outputId: "macd" };
  const space = { ...f.chart.drawingSpace(bindingA), binding };
  f.state.candles = [20, 30].map((timestamp) => ({ timestamp, open: 100, high: 120, low: 90, close: 110, volume: 500 }));
  f.state.preferences.chartSettings.drawingTools = { magnet: "weak" };
  let gap = false;
  const reads = [];
  f.chart.getTechnicalIndicatorValues = (timestamp) => {
    reads.push(timestamp);
    return [
      { instanceId: "macd-other", outputId: "macd", value: -1.2345 },
      { instanceId: "macd-a", outputId: "signal", value: -1.2345 },
      { instanceId: "macd-a", outputId: "macd", value: gap ? null : timestamp === 40 ? -.25 : -.75 }
    ];
  };
  const ui = sourceModules({
    react: { useEffect() {}, useMemo: (fn) => fn(), useCallback: (fn) => fn },
    "model/drawing-magnet.ts": { snapDrawingPoint: () => assert.fail("numeric magnet used OHLC") },
    "charts/price-format.ts": { nativePriceStep: () => assert.fail("numeric magnet used exchange step"), roundPriceToStep: () => assert.fail("numeric magnet rounded exchange price") },
    "screens/terminal/chart-drawing-touch.ts": { createDrawingInput: () => ({}), observeOwnedDrawingTouch() {} }
  });
  const { useChartDrawingInput } = ui("screens/terminal/chart-drawing-input.ts");
  const { drawingPoint } = useChartDrawingInput(f.controller, f.state, { current: null }, { current: null });
  assert.deepEqual(drawingPoint({ x: 20, y: 262.345 }, false, space), { timestamp: 20, value: -.75 });
  assert.equal(drawingPoint({ x: 20, y: 290 }, false, space).value, -4, "weak distance threshold");
  f.state.preferences.chartSettings.drawingTools.magnet = "strong";
  assert.equal(drawingPoint({ x: 20, y: 290 }, false, space).value, -.75);
  assert.equal(drawingPoint({ x: 20, y: 290 }, true, space).value, -4, "modifier disables enabled magnet");
  f.state.preferences.chartSettings.drawingTools.magnet = "off";
  assert.equal(drawingPoint({ x: 20, y: 262.345 }, true, space).value, -.75, "modifier temporarily enables weak magnet");
  f.state.preferences.chartSettings.drawingTools.magnet = "strong";
  reads.length = 0;
  assert.deepEqual(drawingPoint({ x: 40, y: 280 }, false, space), { timestamp: 40, value: -.25 });
  assert.deepEqual(reads, [40], "future bar-offset sample is read at the exact plotted timestamp");
  gap = true;
  reads.length = 0;
  assert.equal(drawingPoint({ x: 20, y: 262.345 }, false, space).value < -1.23, true);
  assert.deepEqual(reads, [20], "exact null gap never borrows a neighbouring sample");
});

test("legacy volume numeric magnet reads volume, including zero, without OHLC", () => {
  const { drawingVolumeSample, snapIndicatorDrawingPoint } = load("model/drawing-indicator-magnet.ts");
  const bars = [{ timestamp: 20, volume: 0, close: 100 }, { timestamp: 30, volume: 500, close: 100 }];
  const snap = (raw) => snapIndicatorDrawingPoint(raw, { x: 0, y: 0 }, bars,
    (timestamp) => drawingVolumeSample(bars, timestamp), (point) => ({ x: point.timestamp, y: point.value }), "strong");
  assert.deepEqual(snap({ timestamp: 20, value: 100 }), { timestamp: 20, value: 0 });
  assert.deepEqual(snap({ timestamp: 30, value: 100 }), { timestamp: 30, value: 500 });
  assert.deepEqual(snap({ timestamp: 40, value: 100 }), { timestamp: 40, value: 100 });
});

test("orphan cloning and clipboard paste preserve exact binding and coordinates through undo and redo", async () => {
  const f = fixture(), writes = [];
  f.state.images = [];
  const ui = sourceModules({
    "screens/terminal/controller-transfer-guard.ts": { importWritable: () => true },
    "screens/terminal/workspace-annotations.ts": { subscribeWorkspaceAnnotations: () => () => {}, writeWorkspaceAnnotations: async (value) => writes.push(value) }
  });
  const { TerminalEditing } = ui("screens/terminal/controller-editing.ts");
  const editor = new TerminalEditing({ getState: () => f.state, getChart: () => f.chart,
    update: (patch) => Object.assign(f.state, patch), notify: (message) => assert.fail(message) });
  const original = line("orphan", { ...bindingA, instanceId: "missing" }, -1.2345);
  await editor.clone(original);
  assert.equal(writes.length, 1);
  assert.deepEqual(f.state.drawings[0].binding, original.binding);
  assert.deepEqual(f.state.drawings[0].points, original.points);
  assert.notEqual(f.state.drawings[0].id, original.id);
  const payload = editor.copySelected();
  await editor.paste(payload);
  assert.equal(f.state.drawings.length, 2);
  assert.deepEqual(f.state.drawings[1].binding, original.binding);
  await editor.undo();
  assert.equal(f.state.drawings.length, 1);
  await editor.redo();
  assert.equal(f.state.drawings.length, 2);
  assert.deepEqual(f.state.drawings[1].points, original.points);
});
