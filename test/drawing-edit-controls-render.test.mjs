import assert from "node:assert/strict";
import test from "node:test";
import { sourceModules } from "./helpers/watchlist-sections.mjs";

const load = sourceModules();
const { hitDrawing } = load("model/drawing-hit-test.ts");
const project = ({ timestamp, value }) => ({ x: timestamp, y: value });
const inverse = (x, y) => ({ timestamp: x, value: y });
const line = (id, x = 20, y = 40, extra = {}) => ({
  id,
  name: "segment",
  points: [
    { timestamp: x, value: y },
    { timestamp: x + 120, value: y }
  ],
  ...extra
});
const control = (id, x, y, extra = {}) => ({
  id,
  pixel: { x, y },
  target: { kind: "anchor", index: 0 },
  shape: "circle",
  cursor: "move",
  ...extra
});
function canvas() {
  const records = [];
  const ctx = new Proxy(
    { records, measureText: (text) => ({ width: text.length * 6 }) },
    {
      get(target, key) {
        if (key in target) return target[key];
        return (...args) => records.push([key, ...args]);
      }
    }
  );
  return { ctx, records };
}

test("nearest controls carry their semantic target and stable identity", () => {
  const a = line("a", 20),
    b = line("b", 28);
  assert.deepEqual(hitDrawing([a, b], { x: 21, y: 40 }, project, 300, 200), {
    id: "a",
    target: { kind: "anchor", index: 0 },
    cursor: "move",
    controlId: "segment:anchor:0",
    controlPixel: { x: 20, y: 40 }
  });
  assert.equal(hitDrawing([a, { ...a, id: "top" }], { x: 20, y: 40 }, project, 300, 200).id, "top");
});

test("controls precede bodies within a layer and front bodies precede back controls", () => {
  const a = line("control", 20),
    body = line("body", -50);
  assert.equal(hitDrawing([a, body], { x: 20, y: 40 }, project, 300, 200).id, "control");
  assert.deepEqual(
    hitDrawing([{ ...a, layer: "back" }, body], { x: 20, y: 40 }, project, 300, 200),
    {
      id: "body",
      target: { kind: "body" }
    }
  );
});

test("touch expands control hit radius without expanding the body hit region", () => {
  const item = line("a");
  assert.equal(hitDrawing([item], { x: 20, y: 58 }, project, 300, 200), null);
  assert.equal(
    hitDrawing([item], { x: 20, y: 58 }, project, 300, 200, 22).controlId,
    "segment:anchor:0"
  );
  assert.equal(
    hitDrawing([{ ...item, visible: false }], { x: 20, y: 40 }, project, 300, 200, 22),
    null
  );
});

test("painting consumes shared marker shapes and skips invisible rotation zones", () => {
  const controls = [
    control("round", 20, 40),
    control("square", 60, 40, { shape: "square" }),
    control("body", 90, 40, { shape: "selection", target: { kind: "body" } }),
    control("rotation", 120, 40, { visible: false })
  ];
  let calls = 0;
  const { paintDrawings } = sourceModules({
    "model/drawing-edit-controls.ts": {
      drawingEditControls(input) {
        calls++;
        assert.equal(input.geometry.points.length, 2);
        return controls;
      }
    }
  })("model/drawing-paint.ts");
  const { ctx, records } = canvas();
  paintDrawings(ctx, [line("a")], project, 300, 200, "a");
  assert.equal(calls, 1);
  assert.deepEqual(
    records.filter(([name]) => name === "arc").map((record) => record.slice(1, 3)),
    [
      [20, 40],
      [90, 40]
    ]
  );
  assert.ok(
    records.some(
      ([name, x, y, w, h]) => name === "rect" && x === 55 && y === 35 && w === 10 && h === 10
    )
  );
  assert.equal(records.filter(([name]) => name === "fill").length, 2);
});

test("controls paint only on selection or hover and construction remains independent", () => {
  let calls = 0;
  const { paintDrawings } = sourceModules({
    "model/drawing-edit-controls.ts": {
      drawingEditControls() {
        calls++;
        return [control("extra", 200, 100)];
      }
    }
  })("model/drawing-paint.ts");
  const { ctx, records } = canvas();
  const item = line("a");
  paintDrawings(ctx, [item], project, 300, 200, null);
  assert.equal(calls, 0);
  paintDrawings(ctx, [item], project, 300, 200, null, 5, { hoveredId: "a" });
  assert.equal(calls, 1);
  const preview = { ...item, id: "preview" };
  records.length = 0;
  paintDrawings(ctx, [preview], project, 300, 200, "preview", 5, { previewDrawing: preview });
  assert.equal(calls, 1);
  assert.deepEqual(
    records.filter(([name]) => name === "arc").map((record) => record.slice(1, 3)),
    [
      [20, 40],
      [140, 40]
    ]
  );
});

test("invisible controls remain typed hit zones at the same shared layout positions", () => {
  const rotation = control("emoji:rotation:0", 80, 90, {
    target: { kind: "derived", tool: "emoji", role: "rotation", index: 0 },
    visible: false,
    cursor: "grab"
  });
  const hit = sourceModules({
    "model/drawing-edit-controls.ts": {
      drawingEditControls: () => [rotation]
    }
  })("model/drawing-hit-test.ts").hitDrawing;
  const result = hit([line("a")], { x: 80, y: 90 }, project, 300, 200);
  assert.deepEqual(result, {
    id: "a",
    target: rotation.target,
    controlId: rotation.id,
    cursor: "grab",
    controlPixel: rotation.pixel
  });
  assert.notEqual(result.controlPixel, rotation.pixel);
  result.controlPixel.x = 999;
  assert.equal(rotation.pixel.x, 80);
});

test("axis policy uses four declared channel corners and deduplicates shared market coordinates", () => {
  const points = [
    { timestamp: 20, value: 40 },
    { timestamp: 140, value: 40 },
    { timestamp: 20, value: 80 },
    { timestamp: 140, value: 80 }
  ];
  const controls = points.map((axisPoint, index) =>
    control(`corner:${index}`, axisPoint.timestamp, axisPoint.value, { axisPoint })
  );
  controls.push(control("middle:0", 80, 40), control("middle:1", 80, 80), {
    ...controls[0],
    id: "duplicate"
  });
  const { drawingAxisPoints, drawingPriceTargets } = sourceModules({
    "model/drawing-edit-controls.ts": {
      drawingEditControls: () => controls
    }
  })("model/drawing-price-labels.ts");
  const item = { ...line("channel"), name: "parallelChannel" };
  const context = { project, inverse, width: 300, height: 200 };
  assert.deepEqual(drawingAxisPoints(item, context), points);
  assert.equal(drawingPriceTargets([], item, context).length, 4);
});

test("screen-size controls do not invent axis prices; horizontal levels keep their permanent label", () => {
  const { drawingAxisPoints, drawingPriceTargets } = sourceModules({
    "model/drawing-edit-controls.ts": {
      drawingEditControls: () => [control("width", 80, 40)]
    }
  })("model/drawing-price-labels.ts");
  const item = { ...line("text"), name: "text" };
  assert.deepEqual(drawingAxisPoints(item), []);
  const horizontal = {
    id: "level",
    name: "horizontalStraightLine",
    points: [{ timestamp: 20, value: 40 }]
  };
  assert.deepEqual(
    drawingPriceTargets([horizontal], item).map(({ point, anchor }) => ({ point, anchor })),
    [{ point: horizontal.points[0], anchor: "always" }]
  );
});

test("rotated emoji body hits use the real outline instead of its bounding box", () => {
  const item = {
    id: "emoji",
    name: "emoji",
    points: [{ timestamp: 150, value: 150 }],
    settings: { annotation: { rotation: 45, size: 80 } }
  };
  const { drawingGeometry } = load("model/drawing-model.ts");
  const geometry = drawingGeometry(item, project, 300, 300);
  const body = geometry.annotation.body;
  assert.deepEqual(hitDrawing([item], { x: 162, y: 150 }, project, 300, 300).target, {
    kind: "body"
  });
  assert.equal(hitDrawing([item], { x: body.left + 1, y: body.top + 1 }, project, 300, 300), null);
});

test("axis projection refreshes derived coordinates without repaint loops and preserves replacement ownership", () => {
  const projection = new EventTarget();
  const writes = [];
  let value = 40,
    cleanup;
  const chart = (name) => ({
    pointToPixel: project,
    pixelToPoint: (x) => ({ timestamp: x, value }),
    plotSize: () => ({ width: 300, height: 200 }),
    setDrawingAxisLabels: (labels) => {
      writes.push([name, labels]);
      if (labels) projection.dispatchEvent(new Event("change"));
    }
  });
  const controller = { chart: chart("old") };
  const selected = line("a");
  const state = {
    preferences: { timeframe: "1d", chartSettings: {}, locale: "ru" },
    rows: [],
    drawings: [selected],
    selectedObject: "a"
  };
  const { DrawingAxisLabels } = sourceModules({
    react: {
      useMemo: (fn) => fn(),
      useLayoutEffect: (fn) => {
        cleanup = fn();
      }
    },
    "screens/terminal/context.tsx": { useTerminal: () => ({ controller, state }) },
    "screens/terminal/drawing-settings-preview.ts": { drawingRenderList: () => state.drawings },
    "screens/terminal/drawing-market-context.ts": { drawingMarketContext: () => ({ candles: [] }) },
    "model/drawing-price-labels.ts": {
      drawingPriceTargets: (_visible, _selected, context) => [
        { point: context.inverse(20, 40), color: "#fff", anchor: "visible" }
      ],
      drawingAxisPoints: (_selected, context) => [context.inverse(20, 40)]
    }
  })("screens/terminal/DrawingAxisLabels.tsx");
  DrawingAxisLabels({ drawingProjection: projection });
  assert.equal(writes.length, 1);
  projection.dispatchEvent(new Event("change"));
  assert.equal(writes.length, 1);
  value = 60;
  projection.dispatchEvent(new Event("change"));
  assert.equal(writes.length, 2);
  assert.equal(writes[1][1].prices[0].point.value, 60);
  controller.chart = chart("new");
  projection.dispatchEvent(new Event("change"));
  assert.equal(writes[2][1], null);
  assert.equal(writes[3][0], "new");
  cleanup();
  assert.deepEqual(writes.at(-1), ["new", null]);
});

test("segment hit zones cover long dividers and visible corner markers win intersections", () => {
  const divider = control("table:column:0", 100, 150, {
    target: { kind: "derived", tool: "table", role: "column", index: 0 },
    visible: false,
    cursor: "ew-resize",
    hitSegment: [
      { x: 100, y: 20 },
      { x: 100, y: 280 }
    ]
  });
  const corner = control("table:corner:0", 100, 20, {
    target: { kind: "derived", tool: "table", role: "corner", index: 0 }
  });
  const hit = sourceModules({
    "model/drawing-edit-controls.ts": {
      drawingEditControls: () => [divider, corner]
    }
  })("model/drawing-hit-test.ts").hitDrawing;
  assert.equal(hit([line("a")], { x: 103, y: 260 }, project, 300, 300).controlId, divider.id);
  assert.equal(hit([line("a")], { x: 100, y: 20 }, project, 300, 300).controlId, corner.id);
  assert.equal(hit([line("a")], { x: 103, y: 20 }, project, 300, 300).controlId, corner.id);
  assert.equal(hit([line("a")], { x: 100, y: 295 }, project, 300, 300), null);
});

test("actual table layout hits one divider segment away from its midpoint", () => {
  const { annotationDefaults } = load("model/drawing-annotation.ts");
  const { drawingEditControls } = load("model/drawing-edit-controls.ts");
  const defaults = annotationDefaults("table");
  const item = {
    id: "table",
    name: "table",
    points: [{ timestamp: 200, value: 250 }],
    settings: {
      ...defaults,
      annotation: {
        ...defaults.annotation,
        table: {
          cells: [
            ["a", "b"],
            ["c", "d"]
          ],
          columnWidths: [80, 120],
          rowHeights: [200, 200]
        }
      }
    }
  };
  const controls = drawingEditControls({
    drawing: item,
    project,
    inverse,
    width: 1000,
    height: 1000,
    selected: true
  });
  const divider = controls.find(
    ({ target }) => target.kind === "derived" && target.role === "column"
  );
  const [a, b] = divider.hitSegment;
  const point = { x: a.x, y: a.y + (b.y - a.y) * 0.1 };
  assert.ok(Math.hypot(point.x - divider.pixel.x, point.y - divider.pixel.y) > 10);
  assert.equal(controls.filter(({ hitSegment }) => hitSegment).length, 2);
  assert.equal(
    hitDrawing([item], point, project, 1000, 1000, 10, { selectedId: item.id }).controlId,
    divider.id
  );
});

test("opposed channel axis D uses the chart inverse on logarithmic prices", () => {
  const { drawingAxisPoints } = load("model/drawing-price-labels.ts");
  const item = {
    id: "channel",
    name: "disjointChannel",
    points: [
      { timestamp: 20, value: 4 },
      { timestamp: 140, value: 16 },
      { timestamp: 20, value: 8 }
    ],
    settings: { study: { disjointGeometry: "opposed" } }
  };
  const context = {
    project: ({ timestamp, value }) => ({ x: timestamp, y: Math.log(value) * 40 }),
    inverse: (x, y) => ({ timestamp: x, value: Math.exp(y / 40) }),
    width: 300,
    height: 200,
    market: {}
  };
  const points = drawingAxisPoints(item, context);
  assert.equal(points.length, 4);
  assert.ok(Math.abs(points[3].value - 32) < 1e-8);
});

test("unselected annotation body markers remain selectable at their market anchor", () => {
  for (const name of ["pin", "priceLabel", "flag"]) {
    const item = { id: name, name, points: [{ timestamp: 100, value: 200 }] };
    const result = hitDrawing([item], { x: 100, y: 200 }, project, 800, 600);
    assert.deepEqual(
      result,
      {
        id: name,
        target: { kind: "body" },
        cursor: "move",
        controlId: `${name}:body`,
        controlPixel: { x: 100, y: 200 }
      },
      name
    );
    assert.equal(
      hitDrawing([{ ...item, visible: false }], { x: 100, y: 200 }, project, 800, 600),
      null
    );
  }
});

test("hovering an unselected annotation does not activate derived editing zones", () => {
  const item = { id: "emoji", name: "emoji", points: [{ timestamp: 200, value: 200 }] };
  const { drawingEditControls } = load("model/drawing-edit-controls.ts");
  const controls = drawingEditControls({
    drawing: item,
    project,
    width: 800,
    height: 600,
    selected: true
  });
  const rotation = controls.find(({ target }) => target.role === "rotation");
  assert.equal(
    hitDrawing([item], rotation.pixel, project, 800, 600, 10, { hoveredId: item.id }),
    null
  );
  assert.equal(
    hitDrawing([item], rotation.pixel, project, 800, 600, 10, { selectedId: item.id }).controlId,
    rotation.id
  );
});
