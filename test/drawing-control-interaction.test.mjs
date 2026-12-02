import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const original = () => ({
  id: "original",
  name: "segment",
  points: [
    { timestamp: 100, value: 100.2 },
    { timestamp: 200, value: 200.7 }
  ],
  settings: { color: "#123456", width: 3 }
});
const project = ({ timestamp, value }) => ({ x: timestamp, y: value });
const pointerPoint = ({ x, y }) => ({ timestamp: x, value: y });
const chart = {
  plotSize: () => ({ width: 1000, height: 600 }),
  pointToPixel: project,
  pixelToPoint: (timestamp, value) => ({ timestamp, value })
};
const gesture = (drawing = original(), target = { kind: "body" }, clone = false) => ({
  id: drawing.id,
  pointerId: 7,
  token: 1,
  original: structuredClone(drawing),
  target,
  start: { x: 90, y: 90 },
  pixels: drawing.points.map(project),
  clone,
  cloneId: clone ? "clone-once" : null
});
const load = sourceLoader({ "i18n/messages.ts": { t: (value) => value } });
const { dragChartDrawing, drawingDragPreview } = load("screens/terminal/chart-drawing-drag.ts");

function withSolver(solver) {
  return sourceLoader({
    "i18n/messages.ts": { t: (value) => value },
    "model/drawing-control-edit.ts": { editDrawingControl: solver }
  })("screens/terminal/chart-drawing-drag.ts").dragChartDrawing;
}

test("nonclone body and derived targets reach the common solver with the original snapshot and projection context", () => {
  const market = { candles: [], timeframe: "1d", intervalMs: 86400000 };
  for (const target of [
    { kind: "body" },
    { kind: "derived", tool: "rectangle", role: "edge", index: 0 }
  ]) {
    const active = gesture(original(), target);
    const currentPixel = { x: 120, y: 130 };
    const snappedPoint = { timestamp: 123, value: 128.5 };
    let input;
    const drag = withSolver((value) => {
      input = value;
      return { ...value.original, title: "Solver preview" };
    });
    const result = drag(active, currentPixel, chart, () => snappedPoint, 0.5, market);
    assert.equal(result.title, "Solver preview");
    assert.equal(input.original, active.original);
    assert.equal(input.target, target);
    assert.equal(input.startPixel, active.start);
    assert.equal(input.currentPixel, currentPixel);
    assert.equal(input.snappedPoint, snappedPoint);
    assert.equal(input.market, market);
    assert.equal(input.priceStep, 0.5);
    assert.equal(input.width, 1000);
    assert.equal(input.height, 600);
    assert.equal(typeof input.measureText, "function");
    assert.deepEqual(input.projection.pixelToPoint(1, 2), { timestamp: 1, value: 2 });
  }
});

test("null and invalid solver drafts are atomic no-ops; only undefined delegates to body translation", () => {
  const active = gesture();
  for (const solved of [null, { name: "segment", points: [{ timestamp: NaN, value: 20 }] }]) {
    const drag = withSolver(() => solved);
    assert.equal(drag(active, { x: 120, y: 130 }, chart, pointerPoint, 1), null);
  }
  const drag = withSolver(() => undefined);
  const translated = drag(active, { x: 120, y: 130 }, chart, pointerPoint, 1);
  assert.deepEqual(translated.points, [
    { timestamp: 130, value: 140.2 },
    { timestamp: 230, value: 240.7 }
  ]);
  assert.equal(
    drag(
      gesture(original(), { kind: "derived", tool: "ellipse", role: "minor", index: 0 }),
      { x: 120, y: 130 },
      chart,
      pointerPoint,
      1
    ),
    null
  );
});

test("Ctrl clone translates the whole original even when grabbing a derived control and bypasses family solvers", () => {
  const drawing = { ...original(), name: "rectangle" };
  const before = structuredClone(drawing);
  const active = gesture(
    drawing,
    { kind: "derived", tool: "rectangle", role: "corner", index: 2 },
    true
  );
  const drag = withSolver(() => assert.fail("clone must always use body translation"));
  const first = drag(
    active,
    { x: 120, y: 130 },
    chart,
    () => assert.fail("body clone must not magnet snap"),
    1
  );
  const second = drag(active, { x: 130, y: 140 }, chart, pointerPoint, 1);
  assert.equal(first.id, "clone-once");
  assert.equal(second.id, "clone-once");
  assert.deepEqual(second.points, [
    { timestamp: 140, value: 150.2 },
    { timestamp: 240, value: 250.7 }
  ]);
  assert.deepEqual(drawing, before);
  assert.deepEqual(active.original, before);
});

test("canonical anchor snapping preserves grab offset and every move starts from the original", () => {
  const drawing = original();
  const active = gesture(drawing, { kind: "anchor", index: 0 });
  const snapped = [];
  const point = (pixel) => {
    snapped.push(pixel);
    return { ...pointerPoint(pixel), value: Math.round(pixel.y * 2) / 2 };
  };
  dragChartDrawing(active, { x: 100, y: 100 }, chart, point, 0.5);
  const second = dragChartDrawing(active, { x: 110, y: 110 }, chart, point, 0.5);
  assert.deepEqual(
    snapped.map((point) => point.x),
    [110, 120]
  );
  assert.ok(Math.abs(snapped[0].y - 110.2) < 1e-10);
  assert.ok(Math.abs(snapped[1].y - 120.2) < 1e-10);
  assert.deepEqual(second.points, [{ timestamp: 120, value: 120 }, drawing.points[1]]);
  assert.deepEqual(active.original, drawing);
});

test("body translation is atomic on missing inverse projections and does not quantize independent anchors", () => {
  const active = gesture();
  const drag = withSolver(() => undefined);
  const bounded = { ...chart, pixelToPoint: (x, y) => (x > 200 ? null : chart.pixelToPoint(x, y)) };
  assert.equal(drag(active, { x: 120, y: 130 }, bounded, pointerPoint, 1), null);
  const result = drag(active, { x: 120, y: 130 }, chart, pointerPoint, 1);
  assert.equal(result.points[1].value - result.points[0].value, 100.5);
  assert.equal(drag(active, active.start, chart, pointerPoint, 1), active.original);
});

test("undefined family bridge retains only tagged legacy annotation resize gestures", () => {
  const { annotationDefaults } = load("model/drawing-annotation.ts");
  const drawing = {
    id: "table",
    name: "table",
    points: [{ timestamp: 100, value: 100 }],
    settings: annotationDefaults("table")
  };
  const drag = withSolver(() => undefined);
  const active = gesture(drawing, { kind: "annotation", legacyHandle: 100 });
  const result = drag(active, { x: 120, y: 90 }, chart, pointerPoint, null);
  assert.deepEqual(result.settings.annotation.table.columnWidths, [150, 90, 120]);
  assert.deepEqual(result.points, drawing.points);
  const signpost = { ...drawing, name: "signpost", settings: annotationDefaults("signpost") };
  const sign = drag(
    gesture(signpost, { kind: "annotation", legacyHandle: 1 }),
    { x: 120, y: 140 },
    chart,
    pointerPoint,
    null
  );
  assert.equal(sign.settings.annotation.offsetX, 30);
  assert.equal(sign.settings.annotation.offsetY, -10);
});

test("many typed previews commit one undo/redo entry; canceled clone and no-op gesture never persist", async () => {
  const writes = [];
  const historyLoad = sourceLoader({
    "i18n/messages.ts": { t: (value) => value },
    "screens/terminal/workspace-annotations.ts": {
      writeWorkspaceAnnotations: async (value) => {
        writes.push(structuredClone(value.drawings));
      },
      subscribeWorkspaceAnnotations: () => () => {}
    }
  });
  const { TerminalEditing } = historyLoad("screens/terminal/controller-editing.ts");
  const state = {
    owner: "owner",
    preferences: { symbol: "TEST" },
    drawings: [original()],
    images: [],
    selectedObject: "original"
  };
  const editing = new TerminalEditing({
    getState: () => state,
    getChart: () => chart,
    update: (patch) => Object.assign(state, patch),
    notify: assert.fail
  });
  const before = structuredClone(state.drawings);
  const active = gesture();
  active.token = editing.beginGesture();
  const drag = withSolver(() => undefined);
  for (const x of [100, 110, 120]) {
    const result = drag(active, { x, y: 130 }, chart, pointerPoint, 1);
    editing.previewGesture(active.token, { drawings: [result] });
  }
  const committed = structuredClone(state.drawings);
  await editing.finishGesture(active.token);
  assert.equal(writes.length, 1);
  await editing.undo();
  assert.deepEqual(state.drawings, before);
  await editing.undo();
  assert.equal(writes.length, 2, "one gesture must have exactly one undo entry");
  await editing.redo();
  assert.deepEqual(state.drawings, committed);
  assert.equal(writes.length, 3);
  const clone = gesture(
    state.drawings[0],
    { kind: "derived", tool: "rectangle", role: "edge", index: 0 },
    true
  );
  clone.token = editing.beginGesture();
  editing.previewGesture(clone.token, {
    drawings: [...state.drawings, drag(clone, { x: 120, y: 130 }, chart, pointerPoint, 1)]
  });
  editing.cancelGesture();
  assert.deepEqual(state.drawings, committed);
  await editing.finishGesture(clone.token);
  await editing.finishGesture(editing.beginGesture());
  assert.equal(writes.length, 3);
});

test("ordinary, derived and clone drags reset on return to origin, keep gestures alive and record only continued edits", async () => {
  const writes = [];
  const historyLoad = sourceLoader({
    "i18n/messages.ts": { t: (value) => value },
    "screens/terminal/workspace-annotations.ts": {
      writeWorkspaceAnnotations: async (value) => {
        writes.push(structuredClone(value.drawings));
      },
      subscribeWorkspaceAnnotations: () => () => {}
    }
  });
  const { TerminalEditing } = historyLoad("screens/terminal/controller-editing.ts");
  for (const mode of ["ordinary", "derived", "clone"])
    for (const continued of [false, true]) {
      writes.length = 0;
      const drawing = { ...original(), ...(mode === "ordinary" ? {} : { name: "rectangle" }) };
      const target =
        mode === "ordinary"
          ? { kind: "anchor", index: 0 }
          : { kind: "derived", tool: "rectangle", role: "corner", index: 0 };
      const state = {
        owner: "owner",
        preferences: { symbol: "TEST" },
        drawings: [drawing],
        images: [],
        selectedObject: drawing.id
      };
      const editing = new TerminalEditing({
        getState: () => state,
        getChart: () => chart,
        update: (patch) => Object.assign(state, patch),
        notify: assert.fail
      });
      const before = structuredClone(state.drawings);
      const active = gesture(drawing, target, mode === "clone");
      active.start = project(drawing.points[0]);
      active.token = editing.beginGesture();
      const preview = (pixel, adapter = chart, point = pointerPoint) => {
        const candidate = dragChartDrawing(active, pixel, adapter, point, null);
        if (candidate)
          editing.previewGesture(
            active.token,
            drawingDragPreview(active, candidate, state.drawings)
          );
        return candidate;
      };
      preview({ x: active.start.x + 30, y: active.start.y + 20 });
      assert.notDeepEqual(state.drawings, before, `${mode}: outward movement previews`);
      const shifted = structuredClone(state.drawings);
      assert.equal(
        preview(
          { x: active.start.x + 40, y: active.start.y + 30 },
          { ...chart, pixelToPoint: () => null },
          () => null
        ),
        null
      );
      assert.deepEqual(
        state.drawings,
        shifted,
        `${mode}: invalid inverse preserves last valid preview`
      );
      preview(active.start);
      assert.deepEqual(
        state.drawings,
        before,
        `${mode}: returning restores the exact original and removes a clone`
      );
      assert.equal(state.selectedObject, drawing.id);
      assert.equal(
        editing.gestureActive(active.token),
        true,
        `${mode}: reset does not finish the gesture`
      );
      if (continued) {
        preview({ x: active.start.x + 50, y: active.start.y + 40 });
        const committed = structuredClone(state.drawings);
        assert.notDeepEqual(committed, before, `${mode}: dragging can continue after reset`);
        assert.equal(committed.length, mode === "clone" ? 2 : 1);
        if (mode === "clone") assert.equal(committed[1].id, "clone-once");
        await editing.finishGesture(active.token);
        assert.equal(writes.length, 1);
        await editing.undo();
        assert.deepEqual(state.drawings, before);
        await editing.undo();
        assert.equal(writes.length, 2, `${mode}: only one undo entry after continuation`);
        await editing.redo();
        assert.deepEqual(state.drawings, committed);
      } else {
        await editing.finishGesture(active.token);
        await editing.undo();
        assert.equal(writes.length, 0, `${mode}: out-and-back has no persistence or undo entry`);
      }
    }
});

test("body and Ctrl-clone translation preserve fractional anchor times and Circle radius with the real chart inverse", () => {
  const { createDrawingInverse } = load("charts/drawing-inverse-projection.ts");
  const project = ({ timestamp, value }) => ({ x: (timestamp / 1000) * 20, y: value });
  const adapter = {
    plotSize: () => ({ width: 1000, height: 600 }),
    pointToPixel: project,
    pixelToPoint: createDrawingInverse(
      () => Array.from({ length: 50 }, (_, index) => ({ timestamp: index * 1000 })),
      1000,
      () => ({ width: 1000, height: 600 }),
      (x, y) => [Math.round(x / 20), y],
      (index) => index * 20
    )
  };
  const drawing = {
    id: "circle",
    name: "circle",
    points: [
      { timestamp: 10200, value: 100 },
      { timestamp: 20800, value: 100 }
    ]
  };
  for (const clone of [false, true]) {
    const active = gesture(drawing, { kind: "body" }, clone);
    active.pixels = drawing.points.map(project);
    active.start = project(drawing.points[0]);
    const result = dragChartDrawing(
      active,
      { x: active.start.x + 20, y: active.start.y + 20 },
      adapter,
      pointerPoint,
      1
    );
    assert.deepEqual(result.points, [
      { timestamp: 11200, value: 120 },
      { timestamp: 21800, value: 120 }
    ]);
    const [first, second] = result.points.map(project);
    assert.ok(Math.abs(Math.hypot(second.x - first.x, second.y - first.y) - 212) < 1e-10);
    assert.deepEqual(active.original, drawing);
  }
});

test("mouse and 22px touch derived corner hits preserve the initial grab offset and snap the moved role once", () => {
  const { hitDrawing } = load("model/drawing-model.ts");
  const drawing = {
    id: "rectangle",
    name: "rectangle",
    points: [
      { timestamp: 100, value: 100 },
      { timestamp: 200, value: 200 }
    ]
  };
  for (const [radius, start] of [
    [10, { x: 106, y: 106 }],
    [22, { x: 115, y: 110 }]
  ]) {
    const hit = hitDrawing([drawing], start, project, 1000, 600, radius);
    assert.deepEqual(hit.target, { kind: "derived", tool: "rectangle", role: "corner", index: 0 });
    assert.deepEqual(hit.controlPixel, { x: 100, y: 100 });
    const active = {
      ...gesture(drawing, hit.target),
      start,
      controlPixel: { ...hit.controlPixel }
    };
    const snapped = [];
    const result = dragChartDrawing(
      active,
      { x: start.x + 1, y: start.y },
      chart,
      (pixel) => {
        snapped.push(pixel);
        return pointerPoint(pixel);
      },
      null
    );
    assert.deepEqual(result.points, [{ timestamp: 101, value: 100 }, drawing.points[1]]);
    assert.deepEqual(snapped, [{ x: 101, y: 100 }], "only the moved role is magnet-snapped once");
  }
});

test("grabbed signpost height uses corrected control coordinates without changing its one-pixel vertical delta", () => {
  const { annotationDefaults } = load("model/drawing-annotation.ts");
  const { drawingEditControls } = load("model/drawing-edit-controls.ts");
  const drawing = {
    id: "signpost",
    name: "signpost",
    points: [{ timestamp: 100, value: 200 }],
    settings: annotationDefaults("signpost")
  };
  const control = drawingEditControls({
    drawing,
    project,
    width: 1000,
    height: 600,
    selected: true
  }).find((control) => control.target.kind === "derived" && control.target.role === "height");
  assert.ok(control);
  const active = {
    ...gesture(drawing, control.target),
    controlPixel: control.pixel,
    start: { x: control.pixel.x + 6, y: control.pixel.y + 6 }
  };
  const current = { x: active.start.x + 20, y: active.start.y + 1 };
  let input;
  const drag = withSolver((value) => {
    input = value;
    return load("model/drawing-control-edit.ts").editDrawingControl(value);
  });
  const result = drag(active, current, chart, pointerPoint, null);
  assert.deepEqual(input.startPixel, control.pixel);
  assert.deepEqual(input.currentPixel, { x: control.pixel.x + 20, y: control.pixel.y + 1 });
  assert.equal(result.settings.annotation.offsetY, drawing.settings.annotation.offsetY + 1);
  assert.equal(result.settings.annotation.offsetX, drawing.settings.annotation.offsetX);
  assert.deepEqual(result.points, drawing.points);
});

test("emoji size and rotation retain the actual pointer radius and angle despite control metadata", () => {
  const { annotationDefaults } = load("model/drawing-annotation.ts");
  const { drawingEditControls } = load("model/drawing-edit-controls.ts");
  const drawing = {
    id: "emoji",
    name: "emoji",
    points: [{ timestamp: 200, value: 200 }],
    settings: annotationDefaults("emoji")
  };
  const controls = drawingEditControls({
    drawing,
    project,
    width: 1000,
    height: 600,
    selected: true
  });
  for (const role of ["size", "rotation"]) {
    const control = controls.find(
      (control) => control.target.kind === "derived" && control.target.role === role
    );
    assert.ok(control);
    const active = {
      ...gesture(drawing, control.target),
      controlPixel: control.pixel,
      start: { x: control.pixel.x + 6, y: control.pixel.y + 6 }
    };
    const current = { x: active.start.x + 10, y: active.start.y + 4 };
    let input;
    const drag = withSolver((value) => {
      input = value;
      return load("model/drawing-control-edit.ts").editDrawingControl(value);
    });
    const result = drag(active, current, chart, pointerPoint, null);
    assert.ok(result);
    assert.deepEqual(
      input.startPixel,
      active.start,
      `${role}: the original radius must use the actual grabbed pointer`
    );
    assert.deepEqual(
      input.currentPixel,
      current,
      `${role}: relative radius/angle must not receive the positional offset`
    );
    const expected = load("model/drawing-control-edit.ts").editDrawingControl({
      ...input,
      startPixel: active.start,
      currentPixel: current,
      snappedPoint: pointerPoint(current)
    });
    assert.deepEqual(result, expected);
  }
});

test("KLine context supplies 0.75 CSS-pixel projection precision while continuous and legacy engines omit it", () => {
  for (const engine of ["kline", "tradingview", undefined]) {
    let input;
    const drag = withSolver((value) => {
      input = value;
      return { ...value.original, title: "Precision context" };
    });
    const active = gesture();
    drag(active, { x: 120, y: 130 }, chart, pointerPoint, 0.5, undefined, engine);
    if (engine === "kline") assert.equal(input.pixelTolerance, 0.75);
    else assert.equal(Object.hasOwn(input, "pixelTolerance"), false);
    assert.equal(input.priceStep, 0.5);
    assert.deepEqual(input.snappedPoint, { timestamp: 120, value: 130 });
  }
});
