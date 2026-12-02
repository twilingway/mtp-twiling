import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader({ "i18n/messages.ts": { t: (value) => value } });
const { TOOL_NAMES, drawingGeometry, paintDrawings } = load("model/drawing-model.ts");
const { drawingPointCount, drawingHandleIndices, isFreehandTool, isVertexTool } = load(
  "model/drawing-tool-policy.ts"
);
const { annotationNeedsCreationEditor } = load(
  "screens/terminal/drawings/annotation-edit-policy.ts"
);
const { createDrawingInput } = load("screens/terminal/chart-drawing-touch.ts");
const { paintDrawingConstruction } = load("model/drawing-construction-paint.ts");
const paintWithoutConstruction = sourceLoader({
  "i18n/messages.ts": { t: (value) => value },
  "model/drawing-construction-paint.ts": { paintDrawingConstruction() {} }
})("model/drawing-paint.ts").paintDrawings;
const tools = Object.keys(TOOL_NAMES);
const width = 900;
const height = 600;
// Test-only market coordinates deliberately differ from pixels on both axes.
const project = ({ timestamp, value }) => ({ x: timestamp * 1.5 + 17, y: 450 - value * 2 });
const unproject = ({ x, y }) => ({ timestamp: (x - 17) / 1.5, value: (450 - y) / 2 });
const anchors = [
  { timestamp: 30, value: 100 },
  { timestamp: 100, value: 130 },
  { timestamp: 160, value: 90 },
  { timestamp: 220, value: 150 },
  { timestamp: 280, value: 110 },
  { timestamp: 340, value: 145 },
  { timestamp: 400, value: 105 }
];
const measureText = (text, font) => Array.from(text).length * font.size * 0.6;
const options = { measureText };
const draft = (name, points) => ({ id: "preview", name, points });

function recorder() {
  const handles = [],
    strokes = [],
    bodies = [];
  let path = [],
    dash = [];
  const values = { globalAlpha: 1, lineWidth: 1 },
    stack = [];
  const methods = {
    save: () => stack.push({ ...values, dash: [...dash] }),
    restore: () => {
      const saved = stack.pop();
      if (saved) {
        dash = saved.dash;
        Object.assign(values, saved);
      }
    },
    beginPath: () => {
      path = [];
    },
    moveTo: (x, y) => path.push({ x, y }),
    lineTo: (x, y) => path.push({ x, y }),
    arc: (x, y, radius) => path.push({ x, y, radius }),
    setLineDash: (next) => {
      dash = [...next];
    },
    stroke: () => {
      const entry = {
        points: structuredClone(path),
        dash: [...dash],
        color: values.strokeStyle,
        alpha: values.globalAlpha,
        composite: values.globalCompositeOperation,
        fill: values.fillStyle,
        width: values.lineWidth
      };
      if (
        entry.color === "#2962ff" &&
        entry.points.length === 1 &&
        entry.points[0].radius === 5
      )
        handles.push(entry.points[0]);
      else if (entry.points.length) {
        strokes.push(entry);
        bodies.push(entry);
      }
    },
    strokeRect: (...args) => bodies.push({ rectangle: args }),
    fill: () => {
      if (!(path.length === 1 && path[0].radius === 5 && values.fillStyle === "#131722"))
        bodies.push({ fillPath: structuredClone(path) });
    },
    fillRect: (...args) => bodies.push({ fill: args }),
    fillText: (...args) => bodies.push({ text: args }),
    measureText: (text) => ({ width: String(text).length * 7 })
  };
  const ctx = new Proxy(values, {
    get: (target, key) => methods[key] ?? target[key] ?? (() => {}),
    set: (target, key, value) => {
      target[key] = value;
      return true;
    }
  });
  return { ctx, handles, strokes, bodies };
}

function paint(item, extra = {}, painter = paintDrawings) {
  const recorded = recorder();
  painter(recorded.ctx, [item], project, width, height, null, 5, {
    ...options,
    previewDrawing: item,
    ...extra
  });
  return recorded;
}

function assertPoint(actual, expected, message) {
  assert.ok(actual, message);
  assert.ok(Math.abs(actual.x - expected.x) < 1e-7, `${message}: x`);
  assert.ok(Math.abs(actual.y - expected.y) < 1e-7, `${message}: y`);
}

function expectedHandles(item) {
  const geometry = drawingGeometry(item, project, width, height, { ...options, preview: true });
  return geometry?.points ?? item.points.map(project);
}

function assertHandles(recorded, item, label) {
  const points = expectedHandles(item),
    expected = drawingHandleIndices(item.name, points.length).map((index) => points[index]);
  assert.equal(recorded.handles.length, expected.length, `${label}: every preview anchor is visible`);
  expected.forEach((point, index) => assertPoint(recorded.handles[index], point, `${label} ${index}`));
}

function assertGuide(recorded, item, label) {
  const expected = expectedHandles(item);
  assert.ok(
    recorded.strokes.some(
      (stroke) =>
        stroke.dash.length > 0 &&
        stroke.alpha > 0 &&
        stroke.points.length === expected.length &&
        stroke.points.every(
          (point, index) =>
            Math.abs(point.x - expected[index].x) < 1e-7 &&
            Math.abs(point.y - expected[index].y) < 1e-7
        )
    ),
    `${label}: dashed construction path joins placed anchors and the moving next anchor`
  );
}

function inputFixture(name) {
  const state = {
      owner: "fixture-owner",
      activeTool: name,
      preferences: {
        symbol: "FIXTURE",
        instrumentUid: "fixture-uid",
        timeframe: "1m",
        chartSettings: {}
      }
    },
    committed = [],
    editors = [],
    captures = new Set(),
    projections = [];
  let preview = null;
  const controller = {
    getSnapshot: () => state,
    chart: {
      pointToPixel: project,
      pixelToPoint: (x, y) => unproject({ x, y }),
      plotSize: () => ({ width, height })
    },
    setPreview: (value) => {
      preview = value;
    },
    addDrawing: (value) => committed.push(value),
    drawingCreation: { begin: (value) => editors.push(value) },
    notify: (message) => assert.fail(message)
  };
  const element = {
    setPointerCapture: (id) => captures.add(id),
    hasPointerCapture: (id) => captures.has(id),
    releasePointerCapture: (id) => captures.delete(id)
  };
  const event = (extra = {}) => ({
    currentTarget: element,
    pointerId: 7,
    pointerType: "mouse",
    isPrimary: true,
    ctrlKey: false,
    metaKey: false,
    preventDefault() {},
    stopPropagation() {},
    ...extra
  });
  const input = createDrawingInput(controller, (pixel, temporary) => {
    projections.push({ pixel, temporary });
    return unproject(pixel);
  });
  return { input, state, event, committed, editors, captures, projections, preview: () => preview };
}

test("construction coverage includes all 85 registered drawing tools", () => {
  assert.equal(tools.length, 85);
  assert.equal(new Set(tools).size, tools.length);
});

for (const name of tools) {
  test(`preview paint: ${name} shows the first anchor and every construction stage`, () => {
    const required = drawingPointCount(name) ?? 3;
    for (let count = 1; count <= required; count++) {
      const item = draft(name, anchors.slice(0, count)),
        recorded = paint(item);
      assertHandles(recorded, item, `${name}/${count}`);
      if (required >= 3 && drawingPointCount(name) !== null && count > 1 && count < required)
        assertGuide(recorded, item, `${name}/${count}`);
      if (count === required) {
        assert.ok(recorded.bodies.length > 0, `${name}: final preview paints its actual geometry`);
        // Keep preview intent identical: Elliott intentionally hides its moving last wave label.
        const ordinary = paint(item, {}, paintWithoutConstruction);
        for (const body of ordinary.bodies)
          assert.ok(
            recorded.bodies.some((candidate) => JSON.stringify(candidate) === JSON.stringify(body)),
            `${name}: construction overlay preserves the ordinary geometry`
          );
      }
    }
  });

  test(`pointer lifecycle: ${name} paints before saving and completes exactly once`, () => {
    const f = inputFixture(name),
      required = drawingPointCount(name),
      firstPixel = project(anchors[0]);
    assert.equal(f.input.down(f.event(), firstPixel), true);
    if (required !== 1) {
      assert.equal(f.committed.length + f.editors.length, 0, "first anchor is not persisted");
      assert.equal(f.input.pending(), true);
      assert.equal(f.preview().points.length, 1);
      assertHandles(paint(f.preview()), f.preview(), `${name}/first down`);
      const finalCount = required ?? 3;
      for (let index = 1; index < finalCount; index++) {
        const pixel = project(anchors[index]);
        assert.equal(f.input.move(f.event(), pixel), true);
        const moving = f.preview(),
          recorded = paint(moving);
        assertHandles(recorded, moving, `${name}/move ${index}`);
        assertPoint(
          project(moving.points.at(-1)),
          // Arc, projection and time cycles normalize their anchors during input.
          ["arc", "projection", "timeCycles"].includes(name)
            ? expectedHandles(moving).at(-1)
            : pixel,
          `${name}/moving anchor follows the point projection`
        );
        if (required >= 3 && moving.points.length < required) assertGuide(recorded, moving, name);
        else assert.ok(recorded.bodies.length > 0, `${name}: movement paints nonempty geometry`);
        assert.equal(f.committed.length + f.editors.length, 0, "hover never commits");
        if (isFreehandTool(name)) continue;
        assert.equal(f.input.down(f.event(), pixel), true);
        if (required === null || index + 1 < required) {
          assert.equal(f.committed.length + f.editors.length, 0, "intermediate click never commits");
          assertHandles(paint(f.preview()), f.preview(), `${name}/click ${index}`);
        }
      }
      if (isFreehandTool(name)) f.input.up(f.event(), project(anchors[2]));
      else if (isVertexTool(name)) assert.equal(f.input.finish(), true);
    }
    const editor = annotationNeedsCreationEditor(name);
    assert.equal(f.editors.length, editor ? 1 : 0, "creation editor policy is unchanged");
    assert.equal(f.committed.length, editor ? 0 : 1, "one completed object is committed");
    const item = (editor ? f.editors : f.committed)[0];
    assert.equal(item.name, name);
    assert.notEqual(item.id, "preview");
    assert.equal(item.points.length, required ?? 3);
    assert.equal(f.input.pending(), false);
    assert.equal(f.preview(), null);
    assert.equal(f.captures.size, 0);
    assert.equal(f.input.finish(), false, "completion cannot save a duplicate");
    assert.ok(f.projections.every(({ temporary }) => temporary === false));
  });
}

test("cancellation clears partial geometry, guides and pointer capture without saving", () => {
  for (const name of tools.filter((name) => drawingPointCount(name) !== 1)) {
    const f = inputFixture(name);
    f.input.down(f.event(), project(anchors[0]));
    f.input.move(f.event(), project(anchors[1]));
    f.input.cancel();
    assert.equal(f.preview(), null, name);
    assert.equal(f.input.pending(), false, name);
    assert.equal(f.captures.size, 0, name);
    assert.equal(f.committed.length + f.editors.length, 0, name);
    assert.equal(f.input.move(f.event(), project(anchors[2])), false, name);
    assert.equal(f.input.finish(), false, name);
  }
});

test("stored unselected incomplete drawings never acquire construction handles or phantom guides", () => {
  for (const name of ["segment", "fibonacciChannel", "cubicCurve", "xabcdPattern"]) {
    const item = { ...draft(name, anchors.slice(0, 1)), id: "stored" },
      recorded = paint(item, { previewDrawing: null });
    assert.equal(recorded.handles.length, 0, name);
    assert.equal(recorded.strokes.filter((stroke) => stroke.dash.length > 0).length, 0, name);
    assert.equal(paint(item).handles.length, 0, `${name}: construction requires the preview id`);
    const sameShape = { ...item, id: "preview" };
    assert.equal(paint(sameShape, { previewDrawing: null }).handles.length, 0, `${name}: id alone`);
    assert.equal(
      paint(sameShape, { previewDrawing: { ...sameShape } }).handles.length,
      0,
      `${name}: construction also requires preview object identity`
    );
  }
});

test("projection failure and hidden drafts do not leave markers at invented coordinates", () => {
  const item = draft("cubicCurve", anchors.slice(0, 2));
  assert.equal(paint({ ...item, visible: false }).handles.length, 0);
  const recorded = recorder();
  paintDrawings(recorded.ctx, [item], () => null, width, height, null, 5, {
    previewDrawing: item,
    ...options
  });
  assert.equal(recorded.handles.length, 0);
  assert.equal(recorded.strokes.length, 0);
});

test("screen-anchored annotations place the construction handle at their effective viewport anchor", () => {
  const item = {
    ...draft("text", [anchors[0]]),
    settings: { text: "Viewport", annotation: { screenAnchored: true, screenX: 0.6, screenY: 0.2 } }
  };
  const recorded = paint(item);
  assert.equal(recorded.handles.length, 1);
  assertPoint(recorded.handles[0], { x: width * 0.6, y: height * 0.2 }, "viewport handle");
});

test("construction never connects across an anchor that cannot be projected", () => {
  const calls = [];
  const ctx = new Proxy(
    {},
    {
      get: (_target, method) => (...args) => calls.push({ method, args }),
      set: () => true
    }
  );
  const item = draft("cubicCurve", anchors.slice(0, 3));
  paintDrawingConstruction(
    ctx,
    item,
    (point) => (point === item.points[1] ? null : project(point)),
    5
  );
  const path = calls.slice(0, calls.findIndex(({ method }) => method === "stroke"));
  assert.deepEqual(
    path.filter(({ method }) => method === "moveTo").map(({ args }) => args),
    [project(anchors[0]), project(anchors[2])].map(({ x, y }) => [x, y])
  );
  assert.equal(path.filter(({ method }) => method === "lineTo").length, 0);
  assert.deepEqual(
    calls.filter(({ method }) => method === "arc").map(({ args }) => args.slice(0, 2)),
    [project(anchors[0]), project(anchors[2])].map(({ x, y }) => [x, y])
  );
});

test("the next canvas stroke retains the caller's styles after construction feedback", () => {
  const recorded = recorder(),
    ctx = recorded.ctx;
  Object.assign(ctx, {
    strokeStyle: "#314159",
    fillStyle: "#271828",
    lineWidth: 7,
    globalAlpha: 0.37,
    globalCompositeOperation: "multiply"
  });
  ctx.setLineDash([9, 2, 1, 2]);
  paintDrawingConstruction(ctx, draft("cubicCurve", anchors.slice(0, 2)), project, 5);
  ctx.beginPath();
  ctx.moveTo(701, 501);
  ctx.lineTo(750, 520);
  ctx.stroke();
  assert.deepEqual(recorded.strokes.at(-1), {
    points: [{ x: 701, y: 501 }, { x: 750, y: 520 }],
    dash: [9, 2, 1, 2],
    color: "#314159",
    alpha: 0.37,
    composite: "multiply",
    fill: "#271828",
    width: 7
  });
});
