import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader({ "i18n/messages.ts": { t: (value) => value } });
const { drawingGeometry, drawingStyle, hitDrawing, paintDrawings } = load("model/drawing-model.ts");
const { drawingPointCount, ANALYTICAL_TOOLS } = load("model/drawing-tool-policy.ts");
const { analyticalDefaultLevels } = load("model/drawing-analysis-geometry.ts");
const { isDrawing, validateBackup } = load("model/backup-format.ts");
const { encodeDrawingClipboard, parseObjectClipboard, DrawingUndoHistory } = load(
  "model/drawing-editing.ts"
);
const { initialSettings, settingsCandidate } = load(
  "screens/terminal/drawings/drawing-settings-model.ts"
);
const { createDrawingInput } = load("screens/terminal/chart-drawing-touch.ts");
const { TOOLBAR_GROUPS } = load("screens/terminal/toolbar-registry.ts");
const project = ({ timestamp, value }) => ({ x: timestamp, y: value });
const anchors = [
  { timestamp: 80, value: 260 },
  { timestamp: 160, value: 160 },
  { timestamp: 240, value: 210 }
];
const drawing = (name, settings = {}) => ({
  id: name,
  name,
  points: anchors.slice(0, drawingPointCount(name)),
  settings
});
const geometry = (name, settings = {}) =>
  drawingGeometry(drawing(name, settings), project, 640, 480);

test("all screenshot Fib/Gann tools are enabled with valid point counts and portable drawings", () => {
  const rows = TOOLBAR_GROUPS.find((group) => group.id === "fib").sections.flatMap(
    (section) => section.items
  );
  assert.equal(rows.length, 15);
  assert.ok(rows.every((row) => row.tool));
  const history = new DrawingUndoHistory(),
    scope = { owner: "fixture", symbol: "SBER" };
  for (const name of ANALYTICAL_TOOLS) {
    const item = drawing(name);
    assert.ok(
      rows.find((row) => row.tool === name),
      name
    );
    assert.equal(isDrawing(item), true, name);
    assert.equal(isDrawing({ ...item, points: item.points.slice(1) }), false, name);
    const restored = validateBackup({
      application: "personal-terminal",
      schemaVersion: 1,
      drawings: [{ symbol: "SBER", items: [item] }],
      images: [],
      history: []
    });
    assert.deepEqual(restored.drawings[0].items[0], item);
    assert.deepEqual(parseObjectClipboard(encodeDrawingClipboard(item, "fixture")).drawing, item);
    const edited = {
      ...item,
      points: item.points.map((point) => ({ ...point, value: point.value + 5 }))
    };
    history.clear();
    history.record(
      { ...scope, drawings: [item], images: [], selectedObject: name },
      { ...scope, drawings: [edited], images: [], selectedObject: name }
    );
    assert.deepEqual(history.undo(scope).drawings, [item]);
    assert.deepEqual(history.redo(scope).drawings, [edited]);
    const settings = initialSettings(item);
    assert.deepEqual(
      settings.levelStyles.map((level) => level.value),
      analyticalDefaultLevels(name)
    );
    const candidate = settingsCandidate({ ...item, settings });
    assert.ok(candidate, name);
    assert.deepEqual(
      drawingGeometry(candidate, project, 640, 480).analysis.lines,
      drawingGeometry(item, project, 640, 480).analysis.lines,
      `${name}: opening settings preserves geometry`
    );
  }
});

test("time zones use the Fibonacci sequence and trend time projects measured duration from point three", () => {
  const zones = geometry("fibonacciTimeZone").analysis.strokes.filter((stroke) => !stroke.trend);
  assert.deepEqual(
    zones.slice(0, 7).map((stroke) => stroke.points[0].x),
    [80, 160, 240, 320, 480, 720, 1120]
  );
  assert.ok(zones.every((stroke) => stroke.points[0].y === 0 && stroke.points[1].y === 480));
  const trend = geometry("fibonacciTrendTime", { levels: [0, 0.5, 1, 2] }).analysis.strokes.filter(
    (stroke) => !stroke.trend
  );
  assert.deepEqual(
    trend.map((stroke) => stroke.points[0].x),
    [240, 280, 320, 400]
  );
  const reverse = geometry("fibonacciTrendTime", {
    levels: [0, 1, 2],
    reverse: true
  }).analysis.strokes.filter((stroke) => !stroke.trend);
  assert.deepEqual(
    reverse.map((stroke) => stroke.points[0].x),
    [240, 160, 80]
  );
});

test("Fibonacci channel levels are parallel and pass through the projected third-anchor offset", () => {
  const g = geometry("fibonacciChannel", { levels: [0, 0.5, 1], trendLine: false }).analysis;
  assert.equal(g.strokes.length, 3);
  const base = g.strokes[0].points;
  for (const stroke of g.strokes) {
    const [a, b] = stroke.points;
    assert.ok(
      Math.abs((b.x - a.x) * (base[1].y - base[0].y) - (b.y - a.y) * (base[1].x - base[0].x)) < 1e-8
    );
  }
  const [a, b] = g.strokes[2].points,
    c = project(anchors[2]);
  assert.ok(Math.abs((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) < 1e-8);
  const extended = geometry("fibonacciChannel", {
    levels: [0],
    extendLeft: true,
    extendRight: true,
    trendLine: false
  }).analysis.strokes[0];
  assert.ok(
    extended.points.some(
      (point) => point.x === 0 || point.x === 640 || point.y === 0 || point.y === 480
    )
  );
});

test("fans have proportional price/time slopes, pitchfan median uses both trend and correction", () => {
  const gann = geometry("gannFan", { levels: [0.5, 1, 2], trendLine: false }).analysis.strokes;
  const slopes = gann
    .map((stroke) => {
      const [a, b] = stroke.points;
      return (b.y - a.y) / (b.x - a.x);
    })
    .sort((a, b) => a - b);
  assert.deepEqual(slopes, [-2.5, -1.25, -0.625]);
  const fan = geometry("fibonacciSpeedResistanceFan", {
    levels: [0.5, 1],
    trendLine: false
  }).analysis;
  assert.equal(fan.strokes.length, 3, "time and price fans share one 1×1 baseline");
  const median = geometry("pitchfan", { levels: [0], trendLine: false }).analysis.strokes[0];
  const [a, b] = median.points;
  assert.equal((b.y - a.y) / (b.x - a.x), (185 - 260) / (200 - 80));
});

test("circles, resistance arcs, wedge and golden spiral have distinct sampled geometry", () => {
  const circles = geometry("fibonacciCircles", { levels: [0.5, 1], trendLine: false }).analysis;
  assert.equal(circles.strokes.length, 2);
  assert.ok(circles.strokes.every((stroke) => stroke.closed));
  assert.deepEqual(circles.strokes[1].points[0], { x: 160, y: 260 });
  const arcs = geometry("fibonacciSpeedResistanceArcs", { levels: [1], trendLine: false }).analysis;
  assert.equal(arcs.strokes[0].closed, false);
  assert.ok(arcs.strokes[0].points.every((point) => point.y <= 260 + 1e-8));
  const wedge = geometry("fibonacciWedge", { levels: [1], trendLine: false }).analysis;
  assert.ok(
    Math.hypot(wedge.strokes[0].points[0].x - 160, wedge.strokes[0].points[0].y - 160) < 1e-8
  );
  const spiral = geometry("fibonacciSpiral").analysis.strokes[0].points;
  assert.ok(spiral.length <= 1024);
  assert.ok(spiral.at(-1).x !== spiral[0].x);
  const reverse = geometry("fibonacciSpiral", { reverse: true }).analysis.strokes[0].points;
  assert.notDeepEqual(spiral, reverse);
});

test("Gann box divides both axes; squares add bounded fans and arcs with distinct fixed partitions", () => {
  const box = geometry("gannBox", { levels: [0, 0.5, 1] }).analysis;
  assert.equal(box.strokes.length, 6);
  assert.deepEqual(box.strokes[2].points, [
    { x: 120, y: 260 },
    { x: 120, y: 160 }
  ]);
  const fixed = geometry("gannFixedSquare").analysis,
    square = geometry("gannSquare").analysis;
  assert.ok(fixed.strokes.some((stroke) => stroke.points.length > 10));
  assert.ok(square.strokes.some((stroke) => stroke.points.length > 10));
  assert.notDeepEqual(fixed.strokes, square.strokes);
  assert.ok(square.strokes.length > fixed.strokes.length);
});

test("analytical strokes are selectable, styled, finite and bounded even with collapsed or extreme anchors", () => {
  for (const name of ANALYTICAL_TOOLS) {
    const item = drawing(name, { fill: false });
    const g = drawingGeometry(item, project, 640, 480);
    assert.ok(g.analysis, name);
    const stroke = g.analysis.strokes.find((stroke) => !stroke.trend && stroke.points.length > 1);
    assert.ok(stroke, name);
    const middle = stroke.points[Math.floor(stroke.points.length / 2)];
    assert.equal(hitDrawing([item], middle, project, 640, 480)?.id, name);
    const collapsed = { ...item, points: item.points.map(() => ({ timestamp: 50, value: 50 })) };
    const shape = drawingGeometry(collapsed, project, 640, 480).analysis;
    assert.ok(shape.lines.length < 20000, name);
    assert.ok(
      shape.lines.flat().every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)),
      name
    );
    assert.equal(
      drawingGeometry(item, () => ({ x: Infinity, y: NaN }), 640, 480),
      null
    );
    assert.equal(
      drawingGeometry(item, () => ({ x: 1e300, y: 1e300 }), 640, 480),
      null
    );
  }
  const item = drawing("fibonacciTimeZone", {
    levelStyles: [{ value: 1, enabled: true, color: "#123456", text: "Cycle" }],
    trendLine: false
  });
  assert.equal(drawingGeometry(item, project, 640, 480).analysis.strokes[0].color, "#123456");
  assert.equal(drawingGeometry(item, project, 640, 480).analysis.strokes[0].label, "Cycle");
  const texts = [],
    strokes = [];
  const ctx = new Proxy(
    {
      measureText: (text) => ({ width: text.length * 6 }),
      fillText: (text) => texts.push(text),
      stroke: () => strokes.push(ctx.strokeStyle)
    },
    {
      get(target, key) {
        return key in target ? target[key] : () => {};
      },
      set(target, key, value) {
        target[key] = value;
        return true;
      }
    }
  );
  paintDrawings(ctx, [item], project, 640, 480, null);
  assert.ok(strokes.includes("#123456"));
  assert.ok(texts.some((text) => text.includes("Cycle")));
  texts.length = 0;
  paintDrawings(
    ctx,
    [drawing("gannFan", { levels: [1], labels: false, prices: false, text: "Area" })],
    project,
    640,
    480,
    null
  );
  assert.deepEqual(texts, ["Area"], "generated angle labels obey the level labels toggle");
  texts.length = 0;
  paintDrawings(
    ctx,
    [drawing("gannFan", { levels: [1], labels: true, textEnabled: false })],
    project,
    640,
    480,
    null
  );
  assert.deepEqual(
    texts,
    ["1×1"],
    "generated angle labels remain independent of custom text visibility"
  );
  texts.length = 0;
  paintDrawings(
    ctx,
    [
      drawing("gannFan", {
        labels: false,
        textEnabled: true,
        levelStyles: [{ value: 1, enabled: true, color: "#123456", text: "Custom" }]
      })
    ],
    project,
    640,
    480,
    null
  );
  assert.deepEqual(
    texts,
    ["Custom"],
    "custom level text obeys the text toggle, independently of generated labels"
  );
});

test("mouse clicks and mobile drags/taps create every analytic tool once with tool-specific defaults", () => {
  for (const name of ANALYTICAL_TOOLS) {
    for (const pointerType of ["mouse", "touch"]) {
      const state = { activeTool: name, preferences: { chartSettings: {} } },
        drawings = [],
        captures = new Set();
      const input = createDrawingInput(
        {
          getSnapshot: () => state,
          setPreview() {},
          addDrawing: (item) => drawings.push(item),
          notify: (message) => assert.fail(message)
        },
        ({ x, y }) => ({ timestamp: x, value: y })
      );
      const event = {
        pointerType,
        pointerId: 1,
        preventDefault() {},
        stopPropagation() {},
        currentTarget: {
          setPointerCapture: (id) => captures.add(id),
          hasPointerCapture: (id) => captures.has(id),
          releasePointerCapture: (id) => captures.delete(id)
        }
      };
      const points = anchors.slice(0, drawingPointCount(name));
      if (pointerType === "touch" && points.length === 2) {
        input.down(event, project(points[0]));
        input.move(event, project(points[1]));
        input.up(event, project(points[1]));
      } else for (const point of points) input.down(event, project(point));
      assert.equal(drawings.length, 1, `${name}/${pointerType}`);
      assert.equal(isDrawing(drawings[0]), true);
      assert.deepEqual(
        drawings[0].settings.levelStyles.map((level) => level.value),
        analyticalDefaultLevels(name)
      );
      assert.equal(captures.size, 0);
    }
  }
});
