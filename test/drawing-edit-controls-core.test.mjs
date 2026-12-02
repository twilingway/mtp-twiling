import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { drawingGeometry } = load("model/drawing-model.ts");
const { drawingEditControls, defaultDrawingEditControls } = load("model/drawing-edit-controls.ts");
const { editDrawingControl } = load("model/drawing-control-edit.ts");
const { drawingArcHeight } = load("model/drawing-shape-geometry.ts");
const point = (timestamp, value) => ({ timestamp, value });
const project = ({ timestamp, value }) => ({ x: timestamp, y: value });
const projection = { pointToPixel: project, pixelToPoint: point };
const item = (name = "segment", points = [point(10, 20), point(100, 50)]) => ({
  id: "core-fixture",
  name,
  points,
  settings: { color: "#f00" }
});
const layout = (drawing, extra = {}) => ({ drawing, project, width: 800, height: 600, ...extra });
const gesture = (original, index, snappedPoint, extra = {}) => ({
  original,
  width: 800,
  height: 600,
  target: { kind: "anchor", index },
  startPixel: project(original.points[index] ?? point(0, 0)),
  currentPixel: project(snappedPoint),
  snappedPoint,
  projection,
  ...extra
});
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);

test("canonical layout preserves semantic IDs across reprojection and does not mutate geometry", () => {
  const drawing = item(),
    geometry = drawingGeometry(drawing, project, 800, 600);
  const before = structuredClone({ drawing, geometry });
  const first = drawingEditControls(layout(drawing, { geometry }));
  const second = drawingEditControls(
    layout(drawing, {
      project: (p) => ({ x: p.timestamp * 2, y: p.value * 3 })
    })
  );
  assert.deepEqual(
    first.map((c) => c.id),
    second.map((c) => c.id)
  );
  assert.deepEqual(
    first.map((c) => c.target),
    [
      { kind: "anchor", index: 0 },
      { kind: "anchor", index: 1 }
    ]
  );
  assert.deepEqual(
    first.map((c) => c.axisPoint),
    drawing.points
  );
  first[0].pixel.x = -999;
  first[0].axisPoint.value = -999;
  assert.deepEqual({ drawing, geometry }, before);
});

test("layout handles missing projections and visibility without inventing controls", () => {
  assert.deepEqual(drawingEditControls(layout(item(), { project: () => null })), []);
  assert.deepEqual(drawingEditControls(layout(item(), { project: () => ({ x: NaN, y: 1 }) })), []);
  assert.deepEqual(drawingEditControls(layout({ ...item(), visible: false })), []);
  assert.deepEqual(drawingEditControls(layout(item(), { width: Infinity })), []);
});

test("straight line controls use the 90-percent viewport point with canonical axis meaning", () => {
  for (const [name, expectedPixel, cursor] of [
    ["horizontalStraightLine", { x: 720, y: 40 }, "ns-resize"],
    ["verticalStraightLine", { x: 30, y: 540 }, "ew-resize"]
  ]) {
    const drawing = item(name, [point(10, 20)]);
    const controls = drawingEditControls(
      layout(drawing, {
        project: ({ timestamp, value }) => ({ x: timestamp * 3, y: value * 2 })
      })
    );
    assert.equal(controls.length, 1);
    assert.deepEqual(controls[0].target, { kind: "derived", tool: name, role: "axis" });
    assert.deepEqual(controls[0].pixel, expectedPixel);
    assert.deepEqual(controls[0].axisPoint, point(10, 20));
    assert.equal(controls[0].cursor, cursor);
    assert.deepEqual(drawingEditControls(layout(drawing, { project: () => null })), []);
    assert.deepEqual(drawing.points, [point(10, 20)]);
  }
  for (const name of ["horizontalRayLine", "crossLine"]) {
    const controls = drawingEditControls(layout(item(name, [point(10, 20)])));
    assert.deepEqual(controls[0].target, { kind: "anchor", index: 0 });
    assert.deepEqual(controls[0].pixel, { x: 10, y: 20 });
  }
});

test("axis gestures retain the ignored coordinate and work from a prepared snapped point", () => {
  for (const [name, expected] of [
    ["horizontalStraightLine", point(10, 125)],
    ["verticalStraightLine", point(333, 20)]
  ]) {
    const original = item(name, [point(10, 20)]),
      before = structuredClone(original);
    const target = { kind: "derived", tool: name, role: "axis" };
    const input = gesture(original, 0, point(333, 125), {
      target,
      projection: { ...projection, pixelToPoint: () => null }
    });
    assert.deepEqual(editDrawingControl(input).points, [expected]);
    assert.equal(editDrawingControl({ ...input, snappedPoint: null }), null);
    assert.equal(
      editDrawingControl({ ...input, projection: { ...projection, pointToPixel: () => null } }),
      null
    );
    assert.equal(editDrawingControl({ ...input, original: item("segment") }), null);
    const ignoredOnly = name === "horizontalStraightLine" ? point(333, 20) : point(10, 125);
    assert.equal(editDrawingControl({ ...input, snappedPoint: ignoredOnly }), original);
    assert.deepEqual(original, before);
  }
});

test("annotation compatibility tags every legacy handle, including virtual table dividers", () => {
  const drawing = item("table", [point(100, 100)]);
  const controls = defaultDrawingEditControls(layout(drawing, { selected: true }));
  const handles = drawingGeometry(drawing, project, 800, 600, { selected: true }).annotation
    .handles;
  assert.deepEqual(
    controls.map((c) => c.target),
    handles.map((h) => ({ kind: "annotation", legacyHandle: h.index }))
  );
  assert.ok(controls.some((c) => c.target.legacyHandle >= 100));
  assert.ok(controls.every((c) => c.axisPoint === undefined));
  assert.equal(new Set(controls.map((c) => c.id)).size, controls.length);
});

test("body, derived and legacy annotation targets cannot accidentally deform canonical anchors", () => {
  const original = item(),
    before = structuredClone(original);
  for (const target of [
    { kind: "body" },
    { kind: "annotation", legacyHandle: 200 },
    { kind: "derived", tool: "parallelChannel", role: "midpoint", index: 1 }
  ])
    assert.equal(
      editDrawingControl(gesture(original, 0, point(20, 40), { target })),
      target.kind === "derived" ? null : undefined
    );
  assert.deepEqual(original, before);
});

test("static dispatch selects the actual geometric, channel, annotation and study families", () => {
  const cases = [
    [item("rectangle"), 8],
    [item("ellipse"), 4],
    [item("rotatedRectangle", [point(10, 20), point(100, 50), point(20, 100)]), 6],
    [item("parallelChannel", [point(10, 20), point(100, 50), point(10, 100)]), 6],
    [item("flatTopBottom", [point(10, 20), point(100, 50), point(100, 100)]), 4],
    [item("table", [point(200, 200)]), 4],
    [item("emoji", [point(200, 200)]), 4],
    [item("gannBox"), 4],
    [item("longPosition", [point(10, 100), point(100, 120), point(77, 90)]), 4],
    [item("fibonacciChannel", [point(10, 20), point(100, 50), point(20, 100)]), 3],
    [item("brush", [point(10, 20), point(40, 100), point(100, 50)]), 2],
    [item("highlighter", [point(10, 20), point(40, 100), point(100, 50)]), 0]
  ];
  for (const [original, count] of cases) {
    const snapshot = structuredClone(original);
    const geometry = drawingGeometry(original, project, 800, 600, { selected: true });
    const geometrySnapshot = structuredClone(geometry);
    const controls = drawingEditControls(layout(original, { selected: true, geometry }));
    assert.equal(controls.filter((c) => c.visible !== false).length, count, original.name);
    assert.equal(new Set(controls.map((c) => c.id)).size, controls.length, original.name);
    for (const control of controls) {
      if (control.target.kind === "anchor")
        assert.ok(control.target.index >= 0 && control.target.index < original.points.length);
      if (control.target.kind === "derived") assert.equal(control.target.tool, original.name);
    }
    assert.deepEqual(original, snapshot);
    assert.deepEqual(geometry, geometrySnapshot);
  }
  assert.deepEqual(drawingEditControls(layout(item("anchoredVwap", [point(10, 20)]))), []);
});

test("central zero gesture guard prevents hidden ellipse migration and emoji size normalization", () => {
  for (const original of [
    item("ellipse"),
    { ...item("emoji", [point(200, 200)]), settings: { fontSize: 12 } },
    item("table", [point(200, 200)])
  ]) {
    const snapshot = structuredClone(original);
    const control = drawingEditControls(layout(original, { selected: true }))[0];
    const result = editDrawingControl(
      gesture(original, 0, original.points[0], {
        target: control.target,
        startPixel: control.pixel,
        currentPixel: control.pixel
      })
    );
    assert.equal(result, original);
    assert.deepEqual(original, snapshot);
  }
});

test("central solver runs family edits, including body movement, before canonical fallback", () => {
  const rectangle = item("rectangle");
  const corner = drawingEditControls(layout(rectangle))[2];
  const edited = editDrawingControl(
    gesture(rectangle, 0, point(40, 90), { target: corner.target })
  );
  assert.deepEqual(edited.points, [point(40, 20), point(100, 90)]);
  assert.equal(edited.points.length, 2);
  assert.equal(
    editDrawingControl(
      gesture(rectangle, 0, point(40, 90), {
        target: corner.target,
        projection: { ...projection, pixelToPoint: () => null }
      })
    ),
    null
  );
  const circle = item("circle"),
    body = drawingEditControls(layout(circle)).find((c) => c.target.kind === "body");
  const moved = editDrawingControl(
    gesture(circle, 0, point(15, 27), {
      target: body.target,
      startPixel: { x: 10, y: 20 },
      currentPixel: { x: 15, y: 27 }
    })
  );
  assert.deepEqual(moved.points, [point(15, 27), point(105, 57)]);
  assert.equal(
    editDrawingControl(
      gesture(item("fibonacciChannel"), 0, point(20, 40), {
        target: { kind: "derived", tool: "parallelChannel", role: "midpoint", index: 0 }
      })
    ),
    null
  );
});

test("out-and-back restores the original preview without a history entry or hidden ellipse migration", () => {
  const { DrawingUndoHistory } = load("model/drawing-editing.ts");
  for (const original of [item(), item("ellipse")]) {
    const snapshot = structuredClone(original);
    const control = drawingEditControls(layout(original, { selected: true }))[0];
    const input = gesture(original, 0, point(25, 45), {
      target: control.target,
      startPixel: control.pixel,
      currentPixel: { x: control.pixel.x + 15, y: control.pixel.y + 25 }
    });
    let preview = editDrawingControl(input);
    assert.ok(preview && preview !== original);
    const invalid = editDrawingControl({ ...input, currentPixel: { x: NaN, y: 1 } });
    if (invalid !== null && invalid !== undefined) preview = invalid;
    assert.notEqual(preview, original, "invalid projection keeps the last valid preview");
    const restored = editDrawingControl({ ...input, currentPixel: input.startPixel });
    if (restored !== null && restored !== undefined) preview = restored;
    assert.equal(preview, original);
    assert.deepEqual(original, snapshot);
    const before = {
      owner: "owner",
      symbol: "symbol",
      drawings: [original],
      images: [],
      selectedObject: original.id
    };
    const after = { ...before, drawings: [preview] };
    assert.equal(new DrawingUndoHistory().record(before, after), false);
    assert.equal(preview.points.length, original.points.length);
  }
  const original = item();
  assert.equal(
    editDrawingControl(
      gesture(original, 0, original.points[0], {
        currentPixel: { x: 90, y: 75 }
      })
    ),
    original,
    "a snap to the same semantic anchor also restores the original"
  );
});

test("canonical edit changes only the chosen anchor and always starts from the original", () => {
  const original = item(),
    before = structuredClone(original);
  const first = editDrawingControl(gesture(original, 1, point(110, 75)));
  const second = editDrawingControl(gesture(original, 1, point(125, 80)));
  assert.deepEqual(first.points, [point(10, 20), point(110, 75)]);
  assert.deepEqual(second.points, [point(10, 20), point(125, 80)]);
  assert.deepEqual(original, before);
  assert.equal(second.settings, original.settings);
});

test("invalid canonical edits reject the preview atomically", () => {
  const original = item(),
    before = structuredClone(original);
  for (const extra of [
    { target: { kind: "anchor", index: -1 } },
    { target: { kind: "anchor", index: 0.5 } },
    { target: { kind: "anchor", index: 20 } },
    { currentPixel: { x: Infinity, y: 0 } },
    { startPixel: { x: 0, y: NaN } },
    { snappedPoint: null },
    { snappedPoint: point(20, NaN) },
    { projection: { ...projection, pointToPixel: () => null } },
    { projection: { ...projection, pointToPixel: () => ({ x: 20, y: Infinity }) } }
  ])
    assert.equal(editDrawingControl(gesture(original, 0, point(20, 40), extra)), null);
  assert.equal(editDrawingControl(gesture(original, 0, original.points[0])), original);
  assert.deepEqual(original, before);
});

test("Arc direct anchor edit preserves old normal height and visible control placement", () => {
  const original = item("arc", [point(10, 10), point(110, 10), point(60, 50)]);
  const result = editDrawingControl(gesture(original, 0, point(20, 25)));
  const [a, b, c] = result.points.map(project);
  near(drawingArcHeight(a, b, c), 40);
  near((c.x - (a.x + b.x) / 2) * (b.x - a.x) + (c.y - (a.y + b.y) / 2) * (b.y - a.y), 0);
  assert.equal(
    editDrawingControl(
      gesture(original, 0, point(20, 25), {
        projection: { ...projection, pixelToPoint: () => null }
      })
    ),
    null
  );
});

test("projection direct endpoint edits keep the two screen radii equal", () => {
  const original = item("projection", [point(10, 10), point(110, 10), point(10, 110)]);
  const result = editDrawingControl(gesture(original, 1, point(160, 10)));
  const [a, b, c] = result.points.map(project);
  near(Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(c.x - a.x, c.y - a.y));
  assert.equal(
    editDrawingControl(
      gesture(original, 1, point(160, 10), {
        projection: { ...projection, pixelToPoint: () => point(NaN, 0) }
      })
    ),
    null
  );
});

test("time cycles and closed polylines retain their existing canonical constraints", () => {
  const cycles = item("timeCycles");
  const changed = editDrawingControl(gesture(cycles, 1, point(120, 35)));
  assert.deepEqual(changed.points, [point(10, 35), point(120, 35)]);
  const closed = item("polyline", [point(10, 10), point(50, 20), point(100, 50), point(10, 10)]);
  for (const index of [0, 3]) {
    const result = editDrawingControl(gesture(closed, index, point(20, 25)));
    assert.deepEqual(result.points[0], point(20, 25));
    assert.deepEqual(result.points.at(-1), point(20, 25));
    assert.equal(result.points.length, 4);
  }
});
