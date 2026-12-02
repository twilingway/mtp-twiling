import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { channelDrawingEditControls: controls, editChannelDrawingControl: edit } = load(
  "model/drawing-channel-controls.ts"
);
const { channelConstruction } = load("model/drawing-channel-construction.ts");
const { drawingGeometry } = load("model/drawing-model.ts");
const point = (timestamp, value) => ({ timestamp, value });
const project = ({ timestamp, value }) => ({ x: timestamp, y: 400 - value });
const projection = { pointToPixel: project, pixelToPoint: (x, y) => point(x, 400 - y) };
const item = (
  name = "parallelChannel",
  points = [point(50, 100), point(150, 140), point(50, 180)],
  settings = {}
) => ({
  id: "channel",
  name,
  points,
  settings: { ...settings, fill: true }
});
const layout = (drawing, extra = {}) => ({ drawing, project, width: 800, height: 600, ...extra });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);
function gesture(original, index, at, options = {}) {
  const { midpoint = false, ...rest } = options;
  const target = {
    kind: "derived",
    tool: original.name,
    role: midpoint ? "midpoint" : "corner",
    index
  };
  const model = channelConstruction(
    original,
    rest.projection?.pointToPixel ?? project,
    rest.market
  );
  return {
    original,
    target,
    width: 800,
    height: 600,
    startPixel: model ? (midpoint ? model.midpoints[index] : model.pixels[index]) : { x: 0, y: 0 },
    currentPixel: (rest.projection ?? projection).pointToPixel(at),
    snappedPoint: at,
    projection,
    ...rest
  };
}
function assertContour(drawing, extra = {}) {
  const model = channelConstruction(drawing, extra.project ?? project, extra.market);
  const geometry = drawingGeometry(drawing, extra.project ?? project, 800, 600, extra);
  assert.deepEqual(geometry.study.strokes[0].points, model.pixels.slice(0, 2));
  assert.deepEqual(
    geometry.study.strokes[1].points,
    model.side.map((i) => model.pixels[i])
  );
  assert.deepEqual(geometry.study.strokes[2].points, model.median);
  return model;
}

test("Parallel has four axis corners and two square resize mids, without extra stored anchors", () => {
  const drawing = item(),
    before = structuredClone(drawing);
  const all = controls(layout(drawing));
  assert.equal(all.length, 6);
  assert.equal(new Set(all.map((c) => c.id)).size, 6);
  assert.deepEqual(
    all.map((c) => c.pixel),
    [
      { x: 50, y: 300 },
      { x: 150, y: 260 },
      { x: 50, y: 220 },
      { x: 150, y: 180 },
      { x: 100, y: 200 },
      { x: 100, y: 280 }
    ]
  );
  assert.equal(all.filter((c) => c.axisPoint).length, 4);
  assert.ok(all.slice(4).every((c) => c.shape === "square" && c.cursor === "ns-resize"));
  all[0].pixel.x = -1;
  all[0].axisPoint.value = -1;
  assert.deepEqual(drawing, before);
  assertContour(drawing);
});

test("each Parallel corner preserves source coupling and original baseline width on linear price", () => {
  const original = item(),
    before = structuredClone(original),
    at = point(80, 120);
  const expected = [
    [at, point(150, 140), point(80, 200)],
    [point(50, 100), at, point(50, 180)],
    [point(80, 40), point(150, 140), at],
    [point(50, 100), point(80, 40), point(50, 180)]
  ];
  for (let index = 0; index < 4; index++) {
    const result = edit(gesture(original, index, at));
    assert.deepEqual(result.points, expected[index]);
    assert.deepEqual(channelConstruction(result, project).pixels[index], project(at));
    assertContour(result);
  }
  assert.deepEqual(original, before);
});

test("Parallel midpoint resize uses pointer's baseline residual and retains only relevant prices", () => {
  const original = item();
  // Old baseline at t=75 is 110. Pointer price=150 gives a new gap of 40.
  const upper = edit(gesture(original, 0, point(75, 150), { midpoint: true }));
  assert.deepEqual(upper.points, [point(50, 100), point(150, 140), point(50, 140)]);
  const lower = edit(gesture(original, 1, point(75, 150), { midpoint: true }));
  assert.deepEqual(lower.points, [point(50, 140), point(150, 180), point(50, 180)]);
  const old = channelConstruction(original, project),
    changed = channelConstruction(lower, project);
  assert.deepEqual(changed.pixels.slice(2), old.pixels.slice(2));
  assert.equal(lower.points.length, 3);
});

test("legacy unrestricted Parallel C time retains contour on read and on both midpoint constraints", () => {
  const original = item("parallelChannel", [point(50, 100), point(150, 140), point(100, 200)]);
  const before = structuredClone(original),
    model = assertContour(original);
  assert.deepEqual(model.corners.slice(2), [
    { x: 50, y: 180 },
    { x: 150, y: 220 }
  ]);
  controls(layout(original));
  assert.deepEqual(original, before);
  const upper = edit(gesture(original, 0, point(75, 150), { midpoint: true }));
  assert.equal(upper.points[2].timestamp, 100);
  assert.equal(upper.points[2].value, 160);
  const lower = edit(gesture(original, 1, point(75, 150), { midpoint: true }));
  assert.deepEqual(lower.points[2], original.points[2]);
  assert.deepEqual(channelConstruction(lower, project).pixels.slice(2), model.pixels.slice(2));
  for (const index of [0, 1, 2, 3]) {
    const next = edit(gesture(original, index, point(80, 125)));
    assert.deepEqual(channelConstruction(next, project).pixels[index], project(point(80, 125)));
  }
});

test("vertical mids are atomic no-ops; reversed and negative-width channels stay finite", () => {
  const vertical = item("parallelChannel", [point(50, 100), point(50, 140), point(90, 180)]);
  for (const index of [0, 1])
    assert.equal(edit(gesture(vertical, index, point(80, 150), { midpoint: true })), vertical);
  for (const index of [0, 1, 2, 3]) {
    const at = point(80, 150),
      next = edit(gesture(vertical, index, at));
    assert.deepEqual(channelConstruction(next, project).pixels[index], project(at));
  }
  const standard = item();
  for (const index of [0, 1, 2, 3]) {
    const singularTime = index === 0 || index === 2 ? 150 : 50;
    assert.equal(edit(gesture(standard, index, point(singularTime, 200))), null);
    const next = edit(gesture(standard, index, point(singularTime - 10, 200)));
    assert.ok(next, "crossing the singular frame resumes an ordinary edit");
  }
  for (const points of [
    [point(150, 140), point(50, 100), point(150, 60)],
    [point(50, 100), point(150, 140), point(50, 20)],
    [point(50, 100), point(50, 100), point(50, 100)]
  ]) {
    const original = item("parallelChannel", points);
    assert.equal(controls(layout(original)).length, 6);
    for (const index of [0, 1, 2, 3]) {
      const next = edit(gesture(original, index, point(80, 120)));
      assert.ok(next);
      assert.ok(next.points.every((p) => Number.isFinite(p.timestamp) && Number.isFinite(p.value)));
    }
  }
});

test("Flat Top/Bottom four controls couple endpoint times without moving the fixed boundary", () => {
  const original = item("flatTopBottom", [point(50, 100), point(150, 140), point(220, 180)]);
  const all = controls(layout(original));
  assert.equal(all.length, 4);
  assert.deepEqual(all[2].axisPoint, point(150, 180));
  assert.deepEqual(all[3].axisPoint, point(50, 180));
  const at = point(90, 200),
    expected = [
      [at, point(150, 140), point(220, 180)],
      [point(50, 100), at, point(220, 180)],
      [point(50, 100), point(90, 140), at],
      [point(90, 100), point(150, 140), point(220, 200)]
    ];
  for (const index of [0, 1, 2, 3]) {
    const result = edit(gesture(original, index, at));
    assert.deepEqual(result.points, expected[index]);
    assert.deepEqual(channelConstruction(result, project).pixels[index], project(at));
    assertContour(result);
  }
});

test("unmarked Disjoint retains exact translated parallel contour, four controls and no implicit marker", () => {
  const original = item("disjointChannel", [point(50, 100), point(150, 140), point(80, 180)]);
  const before = structuredClone(original);
  const model = assertContour(original);
  assert.deepEqual(model.corners, [
    { x: 50, y: 100 },
    { x: 150, y: 140 },
    { x: 80, y: 180 },
    { x: 180, y: 220 }
  ]);
  assert.equal(controls(layout(original)).length, 4);
  assert.deepEqual(original, before);
  const at = point(100, 200),
    expected = [
      [at, point(150, 140), point(130, 280)],
      [point(50, 100), at, point(80, 180)],
      [point(70, 120), point(150, 140), at],
      [point(50, 100), point(70, 120), point(80, 180)]
    ];
  for (const index of [0, 1, 2, 3]) {
    const next = edit(gesture(original, index, at));
    assert.deepEqual(next.points, expected[index]);
    assert.equal(next.settings.study?.disjointGeometry, undefined);
    assert.deepEqual(channelConstruction(next, project).pixels[index], project(at));
    assertContour(next);
  }
});

test("opposed Disjoint linear corner setters use the source's exact price coupling", () => {
  const original = item("disjointChannel", undefined, { study: { disjointGeometry: "opposed" } });
  const all = controls(layout(original));
  assert.equal(all.length, 4);
  assert.equal(all[2].shape, "square");
  assert.equal(all[2].cursor, "ns-resize");
  const at = point(90, 120),
    expected = [
      [at, point(150, 140), point(50, 180)],
      [point(50, 100), at, point(50, 200)],
      [point(50, 100), point(150, 140), point(50, 120)],
      [point(90, 200), point(150, 140), point(50, 180)]
    ];
  for (const index of [0, 1, 2, 3]) {
    const next = edit(gesture(original, index, at));
    assert.deepEqual(next.points, expected[index]);
    const model = assertContour(next);
    assert.equal(model.pixels[index].y, project(at).y);
    if (index !== 2) assert.equal(model.pixels[index].x, project(at).x);
  }
  assert.deepEqual(channelConstruction(original, project).corners[3], { x: 50, y: 220 });
});

test("opposed Disjoint log uses one reflected contour and pointer-following inverse, without native TV parity claim", () => {
  const map = ({ timestamp, value }) =>
    value > 0 ? { x: timestamp, y: 500 - Math.log(value) * 50 } : null;
  const inverse = (x, y) => point(x, Math.exp((500 - y) / 50));
  const scale = { pointToPixel: map, pixelToPoint: inverse };
  const original = item("disjointChannel", undefined, { study: { disjointGeometry: "opposed" } });
  const start = assertContour(original, { project: map });
  near(inverse(start.pixels[3].x, start.pixels[3].y).value, (140 * 180) / 100);
  for (const index of [0, 1, 2, 3]) {
    const at = point(90, 120),
      next = edit(gesture(original, index, at, { projection: scale }));
    const model = assertContour(next, { project: map });
    const all = controls(layout(next, { project: map, inverse }));
    near(model.pixels[index].y, map(at).y);
    assert.deepEqual(
      all.map((c) => c.pixel),
      model.pixels
    );
    near(all[3].axisPoint.value, inverse(model.pixels[3].x, model.pixels[3].y).value);
    if (index === 1) near(model.pixels[3].y, start.pixels[3].y);
  }
});

test("Parallel log retains domain contour, stable mid constraints and derived D under the pointer", () => {
  const map = ({ timestamp, value }) =>
    value > 0 ? { x: timestamp, y: 500 - Math.log(value) * 50 } : null;
  const scale = { pointToPixel: map, pixelToPoint: (x, y) => point(x, Math.exp((500 - y) / 50)) };
  const original = item();
  const start = assertContour(original, { project: map });
  for (const index of [0, 1, 2, 3]) {
    const at = point(90, index === 3 ? 230 : 120);
    const next = edit(gesture(original, index, at, { projection: scale }));
    const model = assertContour(next, { project: map });
    near(model.pixels[index].x, map(at).x);
    near(model.pixels[index].y, map(at).y);
    if (index === 0 || index === 2)
      near(model.pixels[2].y - model.pixels[0].y, start.pixels[2].y - start.pixels[0].y);
  }
  const next = edit(gesture(original, 1, point(90, 120), { midpoint: true, projection: scale }));
  assert.deepEqual(channelConstruction(next, map).pixels.slice(2), start.pixels.slice(2));
});

test("Parallel B/D log edits preserve the approved legacy price offset rather than native TV screen-width parity", () => {
  const map = ({ timestamp, value }) =>
    value > 0 ? { x: timestamp, y: 500 - 50 * Math.log(value) } : null;
  const scale = { pointToPixel: map, pixelToPoint: (x, y) => point(x, Math.exp((500 - y) / 50)) };
  const original = item("parallelChannel", [point(50, 100), point(150, 400), point(50, 200)]);
  const before = structuredClone(original),
    start = assertContour(original, { project: map });
  const screenGap = (model) => Math.abs(model.pixels[3].y - model.pixels[1].y);
  near(start.corners[3].y - start.corners[1].y, 100);
  near(screenGap(start), 50 * Math.log(500 / 400));
  near(screenGap(start), 11.157177565710487);

  // This is the explicitly chosen local legacy-domain exception on log. It does not
  // redefine the source's frozen screen-width rule or certify a native TradingView gesture.
  const movedB = edit(gesture(original, 1, point(90, 200), { projection: scale }));
  assert.deepEqual(movedB.points, [point(50, 100), point(90, 200), point(50, 200)]);
  const afterB = assertContour(movedB, { project: map });
  near(afterB.corners[3].y - afterB.corners[1].y, 100);
  near(screenGap(afterB), 50 * Math.log(300 / 200));
  near(screenGap(afterB), 20.27325540540822);
  assert.notEqual(screenGap(afterB), screenGap(start));

  const pointerD = point(90, 300);
  const movedD = edit(gesture(original, 3, pointerD, { projection: scale }));
  assert.deepEqual(movedD.points[0], original.points[0]);
  assert.deepEqual(movedD.points[2], original.points[2]);
  assert.deepEqual(movedD.points[1], point(90, pointerD.value - 100));
  const afterD = assertContour(movedD, { project: map });
  near(afterD.corners[3].y - afterD.corners[1].y, 100);
  near(afterD.pixels[3].x, map(pointerD).x);
  near(afterD.pixels[3].y, map(pointerD).y);
  near(screenGap(afterD), screenGap(afterB));
  assert.deepEqual(original, before);
});

test("opposed log remains valid when additive helper D price would be nonpositive", () => {
  const map = ({ timestamp, value }) =>
    value > 0 ? { x: timestamp, y: 500 - Math.log(value) * 50 } : null;
  const inverse = (x, y) => point(x, Math.exp((500 - y) / 50));
  const drawing = item("disjointChannel", [point(50, 300), point(150, 100), point(50, 100)], {
    study: { disjointGeometry: "opposed" }
  });
  const model = assertContour(drawing, { project: map });
  near(inverse(model.pixels[3].x, model.pixels[3].y).value, 100 / 3);
  assert.equal(controls(layout(drawing, { project: map, inverse })).length, 4);
  const next = edit(
    gesture(drawing, 3, point(70, 50), { projection: { pointToPixel: map, pixelToPoint: inverse } })
  );
  near(channelConstruction(next, map).pixels[3].y, map(point(70, 50)).y);
});

test("invalid or missing required projection aborts atomically and successive moves always use original", () => {
  const original = item(),
    before = structuredClone(original);
  assert.equal(
    edit(
      gesture(original, 0, point(80, 120), {
        projection: { ...projection, pixelToPoint: () => null }
      })
    ),
    null
  );
  assert.equal(
    edit(
      gesture(original, 1, point(80, 120), {
        projection: { ...projection, pointToPixel: () => ({ x: NaN, y: 2 }) }
      })
    ),
    null
  );
  assert.equal(
    edit(gesture(original, 1, point(80, 120), { currentPixel: { x: Infinity, y: 0 } })),
    null
  );
  assert.equal(edit(gesture(original, 0, original.points[0])), original);
  const first = edit(gesture(original, 0, point(80, 120)));
  const second = edit(gesture(original, 0, point(90, 130)));
  assert.deepEqual(first.points[2], point(80, 200));
  assert.deepEqual(second.points[2], point(90, 210));
  assert.deepEqual(original, before);
  assert.equal(
    edit({ ...gesture(original, 0, point(80, 120)), target: { kind: "body" } }),
    undefined
  );
});

test("channel corners return original on semantic out-and-back, including legacy encoding", () => {
  for (const original of [
    item(),
    item("parallelChannel", [point(50, 100), point(150, 140), point(100, 200)]),
    item("flatTopBottom", [point(50, 100), point(150, 140), point(220, 180)]),
    item("disjointChannel", [point(50, 100), point(150, 140), point(80, 180)]),
    item("disjointChannel", undefined, { study: { disjointGeometry: "opposed" } })
  ]) {
    const before = structuredClone(original),
      model = channelConstruction(original, project);
    for (const index of [0, 1, 2, 3]) {
      const current = projection.pixelToPoint(model.pixels[index].x, model.pixels[index].y);
      const moved = edit(
        gesture(original, index, point(current.timestamp + 10, current.value + 20))
      );
      assert.ok(moved && moved !== original);
      const returned = edit(
        gesture(original, index, current, {
          // The raw pointer may differ while snapping/constraints return its semantic point.
          currentPixel: { x: model.pixels[index].x + 5, y: model.pixels[index].y }
        })
      );
      assert.equal(returned, original, `${original.name} corner ${index}`);
    }
    assert.deepEqual(original, before);
  }
});

test("opposed C returns original for a horizontal-only out-and-back to its original price", () => {
  const original = item("disjointChannel", undefined, { study: { disjointGeometry: "opposed" } });
  assert.notEqual(edit(gesture(original, 2, point(90, 200))), original);
  assert.equal(edit(gesture(original, 2, point(90, 180))), original);
});
