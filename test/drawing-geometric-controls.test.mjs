import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { geometricDrawingEditControls: controls, editGeometricDrawingControl: edit } = load(
  "model/drawing-geometric-controls.ts"
);
const { drawingGeometry } = load("model/drawing-model.ts");
const { ellipseConstruction, rotatedRectangleConstruction } = load(
  "model/drawing-geometric-construction.ts"
);
const point = (timestamp, value) => ({ timestamp, value });
const pixel = (x, y) => ({ x, y });
const project = ({ timestamp, value }) => pixel(timestamp, value);
const projection = { pointToPixel: project, pixelToPoint: point };
const drawing = (name, points = [point(10, 20), point(110, 80)], settings = {}) => ({
  id: "geometric",
  name,
  points,
  settings
});
const layout = (d, extra = {}) =>
  controls({ drawing: d, project, width: 800, height: 600, ...extra });
const drag = (d, control, current, extra = {}) =>
  edit({
    original: d,
    target: control.target,
    width: 800,
    height: 600,
    startPixel: control.pixel,
    currentPixel: current,
    snappedPoint: point(current.x, current.y),
    projection,
    ...extra
  });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);
const nearPixel = (a, b) => {
  near(a.x, b.x);
  near(a.y, b.y);
};
const frame = (d) => rotatedRectangleConstruction(...d.points.map(project));

test("rectangle emits owned mixed corners and square one-axis side controls, even after crossing", () => {
  const d = drawing("rectangle", [point(110, 80), point(10, 20)]);
  const c = layout(d);
  assert.deepEqual(
    c.map((c) => c.pixel),
    [
      pixel(110, 80),
      pixel(10, 20),
      pixel(110, 20),
      pixel(10, 80),
      pixel(110, 50),
      pixel(10, 50),
      pixel(60, 80),
      pixel(60, 20)
    ]
  );
  assert.ok(c.slice(4).every((c) => c.shape === "square"));
  assert.equal(new Set(c.map((c) => c.id)).size, 8);
  const expected = [
    [point(200, 150), point(10, 20)],
    [point(110, 80), point(200, 150)],
    [point(200, 80), point(10, 150)],
    [point(110, 150), point(200, 20)],
    [point(200, 80), point(10, 20)],
    [point(110, 80), point(200, 20)],
    [point(110, 150), point(10, 20)],
    [point(110, 80), point(10, 150)]
  ];
  for (let index = 0; index < c.length; index++) {
    assert.deepEqual(drag(d, c[index], pixel(200, 150)).points, expected[index], String(index));
    assert.deepEqual(
      drag(d, c[index], pixel(200, 150)).points,
      expected[index],
      "every move starts from original"
    );
  }
});

test("circle center and brush selection markers translate the entire geometry; highlighter emits none", () => {
  const d = drawing("circle"),
    c = layout(d);
  assert.deepEqual(
    c.map((c) => c.target),
    [{ kind: "body" }, { kind: "anchor", index: 1 }]
  );
  assert.equal(c[0].shape, "selection");
  const moved = drag(d, c[0], pixel(40, 70));
  assert.deepEqual(moved.points, [point(40, 70), point(140, 130)]);
  near(
    Math.hypot(100, 60),
    Math.hypot(
      moved.points[1].timestamp - moved.points[0].timestamp,
      moved.points[1].value - moved.points[0].value
    )
  );
  assert.equal(layout({ ...d, settings: { text: "Circle" } }).length, 1);
  assert.equal(layout({ ...d, settings: { text: "Circle", textEnabled: false } }).length, 2);
  assert.equal(
    edit({ original: d, target: c[1].target }),
    undefined,
    "radius delegates to canonical anchor edit"
  );
  const stroke = drawing("brush", [point(10, 20), point(40, 90), point(110, 80)]),
    markers = layout(stroke);
  assert.equal(markers.length, 2);
  assert.ok(markers.every((c) => c.shape === "selection" && c.target.kind === "body"));
  assert.deepEqual(drag(stroke, markers[1], pixel(120, 100)).points, [
    point(20, 40),
    point(50, 110),
    point(120, 100)
  ]);
  assert.deepEqual(layout({ ...stroke, name: "highlighter" }), []);
});

test("vertical arrows have one body selection marker and move as complete objects", () => {
  for (const name of ["arrowUp", "arrowDown"]) {
    const d = drawing(name, [point(10, 20)]),
      c = layout(d);
    assert.equal(c.length, 1);
    assert.equal(c[0].shape, "selection");
    assert.deepEqual(c[0].target, { kind: "body" });
    assert.deepEqual(drag(d, c[0], pixel(50, 90)).points, [point(50, 90)]);
  }
});

test("legacy ellipse controls preserve bbox data and contour on selection", () => {
  for (const points of [
    [point(10, 20), point(110, 80)],
    [point(110, 80), point(10, 20)]
  ]) {
    const d = drawing("ellipse", points),
      before = structuredClone(d),
      outline = drawingGeometry(d, project, 800, 600);
    const c = layout(d);
    assert.equal(c.length, 4);
    assert.deepEqual(d, before);
    assert.deepEqual(drawingGeometry(d, project, 800, 600), outline);
    assert.deepEqual(
      c.slice(0, 2).map((c) => c.pixel),
      [pixel(points[0].timestamp, 50), pixel(points[1].timestamp, 50)]
    );
    for (const entry of c)
      assert.equal(drag(d, entry, entry.pixel), d, "neutral gesture never migrates storage");
  }
});

test("valid constrained no-ops restore the original model after dragging away and back", () => {
  for (const points of [
    [point(10, 20), point(110, 80)],
    [point(110, 80), point(10, 20)],
    [point(10, 50), point(110, 50), point(60, 80)]
  ]) {
    const d = drawing("ellipse", points),
      c = layout(d);
    for (const entry of c.slice(2)) {
      assert.notEqual(drag(d, entry, pixel(entry.pixel.x + 25, entry.pixel.y + 20)), d);
      const restored = drag(d, entry, pixel(entry.pixel.x + 25, entry.pixel.y));
      assert.equal(
        restored,
        d,
        "tangent motion returns the original object, not null or a migration"
      );
      assert.equal(restored.points.length, points.length);
    }
  }
  for (const points of [
    [point(10, 20), point(110, 20), point(70, 80)],
    [point(110, 20), point(10, 20), point(70, 80)]
  ]) {
    const d = drawing("rotatedRectangle", points),
      c = layout(d);
    for (const entry of c.slice(2)) {
      assert.notEqual(drag(d, entry, pixel(entry.pixel.x, entry.pixel.y + 20)), d);
      assert.equal(drag(d, entry, pixel(entry.pixel.x + 25, entry.pixel.y)), d);
    }
  }
  for (const name of ["circle", "brush", "arrowUp", "arrowDown"]) {
    const d = drawing(name, name.startsWith("arrow") ? [point(10, 20)] : undefined),
      c = layout(d)[0];
    assert.notEqual(drag(d, c, pixel(c.pixel.x + 20, c.pixel.y + 30)), d);
    assert.equal(drag(d, c, c.pixel), d, "zero body displacement restores the original");
  }
});

test("rectangle edge tangent motion and snapped unchanged corners return the original model", () => {
  const d = drawing("rectangle"),
    c = layout(d);
  for (const [index, entry] of c.slice(4).entries()) {
    const tangent =
      index < 2
        ? pixel(entry.pixel.x, entry.pixel.y + 30)
        : pixel(entry.pixel.x + 30, entry.pixel.y);
    assert.equal(drag(d, entry, tangent), d);
  }
  for (const entry of c.slice(0, 4)) {
    assert.equal(
      drag(d, entry, pixel(entry.pixel.x + 20, entry.pixel.y + 20), {
        snappedPoint: point(entry.pixel.x, entry.pixel.y)
      }),
      d
    );
  }
});

test("ellipse diameter roles preserve opposite endpoint and screen minor radius while rotating", () => {
  for (const d of [
    drawing("ellipse"),
    drawing("ellipse", [point(10, 50), point(110, 50), point(60, 80)])
  ]) {
    const c = layout(d),
      original = ellipseConstruction(...d.points.map(project));
    for (let index = 0; index < 2; index++) {
      const moved = drag(d, c[index], pixel(160, 170)),
        result = ellipseConstruction(...moved.points.map(project));
      assert.equal(moved.points.length, 3);
      near(result.radius, original.radius);
      nearPixel(result.diameter[index], pixel(160, 170));
      nearPixel(result.diameter[1 - index], original.diameter[1 - index]);
      assert.equal(layout(moved).length, 4);
    }
  }
});

test("ellipse minor roles update symmetric radius from perpendicular distance without moving diameter", () => {
  const d = drawing("ellipse", [point(10, 50), point(110, 50), point(60, 80)]),
    c = layout(d);
  for (let index = 2; index < 4; index++) {
    const moved = drag(d, c[index], pixel(200, 130));
    assert.deepEqual(moved.points.slice(0, 2), d.points.slice(0, 2));
    const result = ellipseConstruction(...moved.points.map(project));
    near(result.radius, 80);
    nearPixel(result.minor[0], pixel(60, 130));
    nearPixel(result.minor[1], pixel(60, -30));
  }
});

test("rotated rectangle derives centerline and shared width corners without changing legacy contour", () => {
  for (const points of [
    [point(10, 20), point(110, 20), point(70, 80)],
    [point(110, 20), point(10, 20), point(70, 80)]
  ]) {
    const d = drawing("rotatedRectangle", points),
      before = structuredClone(d),
      c = layout(d),
      f = frame(d);
    assert.equal(c.length, 6);
    assert.deepEqual(
      c.slice(0, 2).map((c) => c.pixel),
      f.centerline
    );
    assert.deepEqual(
      c.slice(2).map((c) => c.pixel),
      drawingGeometry(d, project, 800, 600).shape.paths[0].points
    );
    assert.ok(c.slice(2).every((c) => c.target.role === "width"));
    for (const entry of c) assert.equal(drag(d, entry, entry.pixel), d);
    assert.deepEqual(d, before);
  }
});

test("both rotated rectangle centerline endpoints preserve the original halfwidth", () => {
  for (const points of [
    [point(10, 20), point(110, 20), point(70, 80)],
    [point(110, 20), point(10, 20), point(70, 80)]
  ]) {
    const d = drawing("rotatedRectangle", points),
      f = frame(d),
      c = layout(d);
    for (let index = 0; index < 2; index++) {
      const moved = drag(d, c[index], pixel(160, 170)),
        result = frame(moved);
      near(result.halfWidth, f.halfWidth);
      nearPixel(result.centerline[index], pixel(160, 170));
      nearPixel(result.centerline[1 - index], f.centerline[1 - index]);
      assert.equal(moved.points.length, 3);
    }
  }
});

test("all four rotated rectangle width controls preserve centerline and set one symmetric halfwidth", () => {
  const d = drawing("rotatedRectangle", [point(10, 20), point(110, 20), point(70, 80)]),
    original = frame(d),
    c = layout(d);
  for (const entry of c.slice(2)) {
    const moved = drag(d, entry, pixel(150, 140)),
      result = frame(moved);
    near(result.halfWidth, 90);
    result.centerline.forEach((p, index) => nearPixel(p, original.centerline[index]));
    assert.deepEqual(
      layout(moved)
        .slice(2)
        .map((c) => c.pixel),
      drawingGeometry(moved, project, 800, 600).shape.paths[0].points
    );
  }
});

test("screen constraints survive logarithmic projection for circle, ellipse and rotated rectangle", () => {
  const projectLog = ({ timestamp, value }) => pixel(timestamp, Math.log(value) * 20);
  const projectionLog = {
    pointToPixel: projectLog,
    pixelToPoint: (x, y) => point(x, Math.exp(y / 20))
  };
  for (const name of ["circle", "ellipse", "rotatedRectangle"]) {
    const d = drawing(
      name,
      name === "rotatedRectangle"
        ? [point(10, 10), point(110, 20), point(50, 100)]
        : [point(10, 10), point(110, 100)]
    );
    const c = layout(d, { project: projectLog });
    const moved = drag(d, c[0], pixel(c[0].pixel.x + 30, c[0].pixel.y + 20), {
      projection: projectionLog,
      snappedPoint: null
    });
    const next = layout(moved, { project: projectLog });
    nearPixel(next[0].pixel, pixel(c[0].pixel.x + 30, c[0].pixel.y + 20));
    if (name === "circle")
      near(
        Math.hypot(c[1].pixel.x - c[0].pixel.x, c[1].pixel.y - c[0].pixel.y),
        Math.hypot(next[1].pixel.x - next[0].pixel.x, next[1].pixel.y - next[0].pixel.y)
      );
    if (name === "ellipse")
      near(
        ellipseConstruction(...moved.points.map(projectLog)).radius,
        ellipseConstruction(...d.points.map(projectLog)).radius
      );
    if (name === "rotatedRectangle")
      near(
        rotatedRectangleConstruction(...moved.points.map(projectLog)).halfWidth,
        rotatedRectangleConstruction(...d.points.map(projectLog)).halfWidth
      );
  }
});

test("failed projections are atomic, unrelated tools delegate and degenerate frames remain finite", () => {
  for (const name of ["rectangle", "ellipse", "rotatedRectangle", "circle", "brush"]) {
    const d = drawing(
        name,
        name === "rotatedRectangle"
          ? [point(10, 20), point(10, 20), point(10, 20)]
          : [point(10, 20), point(10, 20)]
      ),
      before = structuredClone(d),
      c = layout(d);
    assert.equal(layout(d, { project: () => null }).length, 0);
    let inverseCalls = 0;
    assert.equal(
      drag(d, c[0], pixel(80, 90), {
        projection: {
          ...projection,
          pixelToPoint: (x, y) => (++inverseCalls === 2 ? null : point(x, y))
        }
      }),
      null
    );
    const valid = drag(d, c[0], pixel(80, 90));
    assert.ok(valid.points.every((p) => Number.isFinite(p.timestamp) && Number.isFinite(p.value)));
    assert.deepEqual(d, before);
  }
  assert.equal(layout(drawing("triangle")), undefined);
  assert.equal(edit({ original: drawing("triangle"), target: { kind: "body" } }), undefined);
});
