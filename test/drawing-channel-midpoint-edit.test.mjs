import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { channelConstruction } = load("model/drawing-channel-construction.ts");
const { channelDrawingEditControls, editChannelDrawingControl } = load(
  "model/drawing-channel-controls.ts"
);
const point = (timestamp, value) => ({ timestamp, value });
const project = ({ timestamp, value }) =>
  value > 0 ? { x: timestamp, y: 600 - Math.log(value) * 50 } : null;
const inverse = (x, y) => point(x, Math.exp((600 - y) / 50));
const near = (a, b, tolerance = 1e-3) => assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`);
const drawing = (reversed = false) => ({
  id: "log-midpoints",
  name: "parallelChannel",
  points: reversed
    ? [point(150, 400), point(50, 100), point(100, 350)]
    : [point(50, 100), point(150, 400), point(100, 350)]
});
function gesture(original, index, pixel, map = project) {
  const model = channelConstruction(original, map);
  return {
    original,
    width: 800,
    height: 800,
    target: { kind: "derived", tool: "parallelChannel", role: "midpoint", index },
    startPixel: model.midpoints[index],
    currentPixel: pixel,
    snappedPoint: inverse(pixel.x, pixel.y),
    projection: { pointToPixel: map, pixelToPoint: inverse }
  };
}
function edgeAt(model, index, x) {
  const [a, b] = index === 0 ? model.pixels.slice(2) : model.pixels.slice(0, 2);
  return a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
}

test("both Parallel log midpoint controls lie exactly on the visible straight strokes", () => {
  for (const original of [drawing(), drawing(true)]) {
    const before = structuredClone(original),
      model = channelConstruction(original, project);
    const controls = channelDrawingEditControls({
      drawing: original,
      project,
      width: 800,
      height: 800
    });
    for (const index of [0, 1]) {
      assert.deepEqual(controls[4 + index].pixel, model.midpoints[index]);
      near(model.midpoints[index].y, edgeAt(model, index, model.midpoints[index].x), 1e-10);
    }
    assert.deepEqual(original, before);
  }
});

test("linear midpoint retains exact source price delta even for a subpixel move", () => {
  const original = drawing();
  const linear = ({ timestamp, value }) => ({ x: timestamp, y: 600 - value });
  const model = channelConstruction(original, linear);
  for (const index of [0, 1]) {
    const pointer = { x: 100, y: model.midpoints[index].y - 0.0001 };
    const input = gesture(original, index, pointer, linear);
    const next = editChannelDrawingControl({ ...input, snappedPoint: point(100, 600 - pointer.y) });
    assert.ok(next);
    const moved =
      next.points[index === 0 ? 2 : 0].value - original.points[index === 0 ? 2 : 0].value;
    near(moved, 0.0001, 1e-10);
  }
});

test("log midpoint vertical drags follow pointer while retaining the other boundary and raw times", () => {
  for (const original of [drawing(), drawing(true)]) {
    const before = structuredClone(original),
      model = channelConstruction(original, project);
    for (const index of [0, 1]) {
      for (const dy of [-25, 30]) {
        const pointer = { x: model.midpoints[index].x, y: model.midpoints[index].y + dy };
        const next = editChannelDrawingControl(gesture(original, index, pointer));
        assert.ok(next);
        const updated = channelConstruction(next, project);
        near(updated.midpoints[index].y, pointer.y);
        near(updated.midpoints[index].x, pointer.x, 1e-10);
        assert.deepEqual(
          next.points.map((p) => p.timestamp),
          original.points.map((p) => p.timestamp)
        );
        if (index === 0) {
          assert.deepEqual(next.points.slice(0, 2), original.points.slice(0, 2));
          assert.deepEqual(updated.pixels.slice(0, 2), model.pixels.slice(0, 2));
        } else {
          assert.deepEqual(next.points[2], original.points[2]);
          near(
            next.points[0].value - original.points[0].value,
            next.points[1].value - original.points[1].value,
            1e-10
          );
          updated.pixels.slice(2).forEach((p, i) => near(p.y, model.pixels[2 + i].y, 1e-10));
        }
      }
    }
    assert.deepEqual(original, before);
  }
});

test("log midpoint solver evaluates actual projected edge at pointer X beyond midpoint", () => {
  const original = drawing(),
    model = channelConstruction(original, project);
  for (const index of [0, 1]) {
    const pointer = { x: 70, y: edgeAt(model, index, 70) + 35 };
    const next = editChannelDrawingControl(gesture(original, index, pointer));
    assert.ok(next);
    near(edgeAt(channelConstruction(next, project), index, pointer.x), pointer.y);
  }
});

test("positive-only log inverse brackets a valid root despite invalid exploratory prices", () => {
  const original = drawing(),
    model = channelConstruction(original, project);
  for (const index of [0, 1]) {
    const values = [0.1, 300.1];
    const pointer = {
      x: 100,
      y: (project(point(50, values[0])).y + project(point(150, values[1])).y) / 2
    };
    const next = editChannelDrawingControl(gesture(original, index, pointer));
    assert.ok(next, "valid positive root must survive null negative-price probes");
    const updated = channelConstruction(next, project);
    near(updated.midpoints[index].y, pointer.y);
    assert.ok(updated.corners.every((p) => p.y > 0));
  }
  assert.ok(model);
});

test("unavailable midpoint projection is an atomic bounded no-op", () => {
  const original = drawing(),
    before = structuredClone(original),
    model = channelConstruction(original, project);
  const input = gesture(original, 0, { x: 100, y: model.midpoints[0].y + 20 });
  const allowed = new Set([100, 400, 200, 500, 150, 450, input.snappedPoint.value]);
  let calls = 0;
  const result = editChannelDrawingControl({
    ...input,
    projection: {
      pointToPixel: (p) => {
        calls++;
        return allowed.has(p.value) ? project(p) : null;
      },
      pixelToPoint: inverse
    }
  });
  assert.equal(result, null);
  assert.ok(calls > 50, "exercise bounded bracketing after the original construction succeeds");
  assert.ok(calls < 1000, `bounded trial count: ${calls}`);
  assert.deepEqual(original, before);
});

test("both midpoint out-and-back operations return original despite a different pointer X", () => {
  for (const original of [drawing(), drawing(true)]) {
    const model = channelConstruction(original, project),
      before = structuredClone(original);
    for (const index of [0, 1]) {
      const x = 70,
        y = edgeAt(model, index, x);
      const moved = editChannelDrawingControl(gesture(original, index, { x, y: y + 20 }));
      assert.ok(moved && moved !== original);
      assert.equal(editChannelDrawingControl(gesture(original, index, { x, y })), original);
    }
    assert.deepEqual(original, before);
  }
});

for (const kind of ["linear", "log"]) {
  test(`rounded ${kind} projection edits both mids within explicit KLine tolerance and restores original`, () => {
    const rawProject = ({ timestamp, value }) => {
      if (kind === "log" && value <= 0) return null;
      return { x: timestamp, y: kind === "linear" ? 600 - value : 600 - 50 * Math.log(value) };
    };
    const unproject = (x, y) => point(x, kind === "linear" ? 600 - y : Math.exp((600 - y) / 50));
    const rounded = (p) => {
      const pixel = rawProject(p);
      return pixel ? { x: Math.round(pixel.x), y: Math.round(pixel.y) } : null;
    };
    // Linear uses the native mobile repro placements. Log keeps the same A/B and a
    // positive-domain width witness; its raw price-offset contour must remain projectable.
    // Both projections round both axes, as the affected SDK does.
    const original = {
      id: "kline-native-mid",
      name: "parallelChannel",
      points: [
        unproject(40, 260),
        unproject(190, 215),
        unproject(80, kind === "linear" ? 400 : 200)
      ]
    };
    const before = structuredClone(original),
      initial = channelConstruction(original, rounded);
    for (const index of [0, 1]) {
      for (const [dx, dy] of [
        [22, 15],
        [0, 35]
      ]) {
        const currentPixel = {
          x: initial.midpoints[index].x + dx,
          y: initial.midpoints[index].y + dy
        };
        const input = {
          original,
          width: 390,
          height: 800,
          pixelTolerance: 0.75,
          target: { kind: "derived", tool: "parallelChannel", role: "midpoint", index },
          startPixel: initial.midpoints[index],
          currentPixel,
          snappedPoint: unproject(currentPixel.x, currentPixel.y),
          projection: { pointToPixel: rounded, pixelToPoint: unproject }
        };
        const next = editChannelDrawingControl(input);
        assert.ok(next && next !== original, `${kind} midpoint ${index} must move`);
        const updated = channelConstruction(next, rounded),
          targetPixel = rounded(input.snappedPoint);
        near(edgeAt(updated, index, targetPixel.x), targetPixel.y, 0.75);
        near(edgeAt(updated, index, currentPixel.x), currentPixel.y, 1);
        if (dx === 0) near(updated.midpoints[index].y, currentPixel.y, 1);
        if (index === 0) assert.deepEqual(next.points.slice(0, 2), original.points.slice(0, 2));
        else assert.deepEqual(next.points[2], original.points[2]);

        const back = {
          x: initial.midpoints[index].x + 22,
          y: edgeAt(initial, index, initial.midpoints[index].x + 22)
        };
        assert.equal(
          editChannelDrawingControl({
            ...input,
            currentPixel: back,
            snappedPoint: unproject(back.x, back.y)
          }),
          original
        );
      }
    }
    assert.deepEqual(original, before);
    if (kind === "linear") {
      const index = 1,
        currentPixel = { x: initial.midpoints[index].x + 22, y: initial.midpoints[index].y + 15 };
      const strict = editChannelDrawingControl({
        original,
        width: 390,
        height: 800,
        target: { kind: "derived", tool: "parallelChannel", role: "midpoint", index },
        startPixel: initial.midpoints[index],
        currentPixel,
        snappedPoint: unproject(currentPixel.x, currentPixel.y),
        projection: { pointToPixel: rounded, pixelToPoint: unproject }
      });
      assert.equal(
        strict,
        null,
        "default precision remains strict; rounded SDK tolerance is opt-in"
      );
    }
  });
}
