import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader({ "i18n/messages.ts": { t: (value) => value } });
const { CHART_PATTERN_TOOLS } = load("model/drawing-chart-pattern-types.ts");
const { drawingChartPatternGeometry } = load("model/drawing-chart-pattern-geometry.ts");
const { patternPriceRatio, intersectPatternLines } = load("model/drawing-chart-pattern-metrics.ts");
const { MAX_DRAWING_CYCLES, MAX_SINE_SAMPLES } = load("model/drawing-cycle-geometry.ts");
const { ELLIOTT_DEGREES, DEFAULT_ELLIOTT_DEGREE, elliottLabelPresentation } = load(
  "model/drawing-elliott-labels.ts"
);
const { isDrawing } = load("model/backup-format.ts");
const { encodeDrawingClipboard, parseObjectClipboard } = load("model/drawing-editing.ts");
const { hitDrawing } = load("model/drawing-model.ts");
const { selectDrawingsInBox } = load("model/drawing-selection.ts");
const project = ({ timestamp, value }) => ({ x: timestamp, y: value });
const style = { color: "#ffffff", opacity: 0.3, labels: true };
const anchors = (values) => values.map((value, index) => ({ timestamp: 20 + index * 40, value }));
const item = (name, points) => ({
  id: name,
  name,
  points,
  settings: { color: "#ffffff", labels: true }
});
const fixtures = {
  xabcdPattern: anchors([100, 150, 120, 160, 130]),
  cypherPattern: anchors([100, 150, 120, 160, 130]),
  headAndShoulders: anchors([100, 140, 110, 170, 115, 145, 105]),
  abcdPattern: anchors([100, 150, 120, 160]),
  trianglePattern: [
    { timestamp: 20, value: 180 },
    { timestamp: 20, value: 100 },
    { timestamp: 100, value: 160 },
    { timestamp: 100, value: 120 }
  ],
  threeDrivesPattern: anchors([100, 150, 120, 160, 130, 180, 140]),
  elliottImpulse: anchors([100, 150, 120, 190, 160, 220]),
  elliottCorrection: anchors([200, 150, 180, 120]),
  elliottTriangle: anchors([100, 190, 120, 170, 130, 150]),
  elliottDoubleCombo: anchors([200, 150, 180, 120]),
  elliottTripleCombo: anchors([200, 150, 180, 130, 160, 110]),
  cyclicLines: anchors([100, 200]),
  timeCycles: anchors([100, 100]),
  sineLine: anchors([100, 200])
};
function geometry(drawing, projector = project, dimensions = {}) {
  return drawingChartPatternGeometry({
    drawing,
    points: drawing.points.map(projector),
    project: projector,
    width: 400,
    height: 300,
    style,
    context: {},
    ...dimensions
  });
}
const g = (name, projector = project, dimensions = {}) =>
  geometry(item(name, fixtures[name]), projector, dimensions);
const numericLabels = (result) =>
  result.labels.filter((label) => /^\d/.test(label.text)).map((label) => label.text);

test("all 14 manual tools have real distinct geometry and portable validated anchor counts", () => {
  assert.equal(Object.keys(CHART_PATTERN_TOOLS).length, 14);
  for (const [name, contract] of Object.entries(CHART_PATTERN_TOOLS)) {
    const drawing = item(name, fixtures[name]);
    assert.equal(drawing.points.length, contract.count, name);
    assert.equal(isDrawing(drawing), true, name);
    assert.equal(isDrawing({ ...drawing, points: drawing.points.slice(1) }), false, name);
    assert.deepEqual(
      parseObjectClipboard(encodeDrawingClipboard(drawing, "fixture")).drawing,
      drawing
    );
    const result = g(name);
    assert.equal(result.status, undefined, name);
    assert.ok(result.lines.length > 0, name);
    assert.ok(
      result.paths
        .flatMap((path) => path.points)
        .every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)),
      name
    );
    assert.deepEqual(geometry(JSON.parse(JSON.stringify(drawing))), result, name);
  }
});

test("XABCD and Cypher show independent original-price formulas and triangular fills", () => {
  assert.deepEqual(numericLabels(g("xabcdPattern")), ["0.6", "1.333", "0.75", "0.4"]);
  assert.deepEqual(numericLabels(g("cypherPattern")), ["0.6", "1.2", "0.75", "0.5"]);
  for (const name of ["xabcdPattern", "cypherPattern"]) {
    const result = g(name);
    assert.deepEqual(
      result.labels.slice(0, 5).map((label) => label.text),
      ["X", "A", "B", "C", "D"]
    );
    assert.equal(result.fills.length, 2);
    assert.ok(result.strokes.some((stroke) => stroke.lineStyle === "dotted" && stroke.width === 1));
  }
});

test("ABCD and Three Drives measure successive source-price moves with separate rounding", () => {
  assert.deepEqual(numericLabels(g("abcdPattern")), ["0.6", "1.333"]);
  assert.deepEqual(numericLabels(g("threeDrivesPattern")), ["1.33", "1.67"]);
  const changed = fixtures.threeDrivesPattern.map((point, index) =>
    index === 0 || index === 6 ? { ...point, value: 999 } : point
  );
  assert.deepEqual(numericLabels(geometry(item("threeDrivesPattern", changed))), ["1.33", "1.67"]);
});

test("price ratios remain stable under log scale and price-coordinate translation or scaling", () => {
  const log = ({ timestamp, value }) => ({ x: timestamp, y: Math.log(value) * 40 });
  for (const name of ["xabcdPattern", "cypherPattern", "abcdPattern", "threeDrivesPattern"]) {
    assert.deepEqual(numericLabels(g(name, log)), numericLabels(g(name)), name);
    const transformed = fixtures[name].map((point) => ({
      ...point,
      value: point.value * 7 + 1000
    }));
    assert.deepEqual(
      numericLabels(geometry(item(name, transformed))),
      numericLabels(g(name)),
      name
    );
  }
  assert.equal(patternPriceRatio(2e-20, 1e-20), 2);
  assert.equal(patternPriceRatio(1, 0), null);
});

test("head and shoulders neckline passes through troughs and intersects the outer legs", () => {
  const result = g("headAndShoulders");
  assert.deepEqual(
    result.labels.map((label) => label.text),
    ["Левое плечо", "Голова", "Правое плечо"]
  );
  assert.equal(result.fills.length, 3);
  const neck = result.strokes.find((stroke) => stroke.lineStyle === "dotted").points;
  for (const point of neck) assert.ok(Math.abs(point.y - (103.75 + point.x / 16)) < 1e-10);
  assert.ok(Math.abs(neck[0].y - (80 + neck[0].x)) < 1e-10);
  assert.ok(Math.abs(neck.at(-1).y - (365 - neck.at(-1).x)) < 1e-10);
});

test("triangle uses a four-point zigzag and a derived triangle with a common vertical", () => {
  const result = g("trianglePattern"),
    apex = result.fills[0].points[1];
  assert.deepEqual(apex, { x: 180, y: 140 });
  assert.equal(result.strokes.length, 2);
  assert.equal(result.fills.length, 1);
  assert.deepEqual(result.strokes[0].points, fixtures.trianglePattern.map(project));
  assert.deepEqual(
    result.labels.map((label) => label.text),
    ["A", "B", "C", "D"]
  );
  assert.equal(result.fills[0].points[0].x, 20);
  assert.equal(result.fills[0].points[2].x, 20);
  const log = ({ timestamp, value }) => ({ x: timestamp, y: Math.log(value) * 40 });
  const [a, b, c, d] = fixtures.trianglePattern.map(log);
  const expected = intersectPatternLines(
    { x: a.x, value: a.y },
    { x: c.x, value: c.y },
    { x: b.x, value: b.y },
    { x: d.x, value: d.y }
  );
  assert.deepEqual(g("trianglePattern", log).fills[0].points[1], {
    x: expected.x,
    y: expected.value
  });
  assert.deepEqual(
    intersectPatternLines(
      { x: 1, value: 0 },
      { x: 1, value: 2 },
      { x: 0, value: 1 },
      { x: 2, value: 1 }
    ),
    { x: 1, value: 1 }
  );
});

test("parallel triangle boundaries retain selectable source edges and a required status", () => {
  const drawing = item("trianglePattern", [
    { timestamp: 20, value: 100 },
    { timestamp: 20, value: 120 },
    { timestamp: 100, value: 140 },
    { timestamp: 100, value: 160 }
  ]);
  const result = geometry(drawing);
  assert.equal(result.status.kind, "unavailable");
  assert.equal(result.strokes.length, 3);
  assert.equal(result.fills.length, 0);
  assert.equal(result.labels.at(-1).required, true);
  assert.equal(
    intersectPatternLines(
      { x: 0, value: 0 },
      { x: 0, value: 0 },
      { x: 0, value: 1 },
      { x: 1, value: 1 }
    ),
    null
  );
});

test("the five Elliott tools have exact individual wave sequences including initial zero", () => {
  const expected = {
    elliottImpulse: ["0", "1", "2", "3", "4", "5"],
    elliottCorrection: ["0", "A", "B", "C"],
    elliottTriangle: ["0", "A", "B", "C", "D", "E"],
    elliottDoubleCombo: ["0", "W", "X", "Y"],
    elliottTripleCombo: ["0", "W", "X", "Y", "X", "Z"]
  };
  for (const [name, sequence] of Object.entries(expected)) {
    const drawing = item(name, fixtures[name]);
    drawing.settings.study = { waveDegree: 8 };
    const result = geometry(drawing, project, { selected: true });
    assert.deepEqual(
      result.labels.map((label) => label.text),
      sequence
    );
    assert.equal(result.lines.length, sequence.length - 1);
    assert.equal(result.fills.length, 0);
  }
});

test("cyclic lines and time cycles use logical widths across weekends", () => {
  const points = [
    { timestamp: 6000, value: 100 },
    { timestamp: 30000, value: 170 }
  ];
  const logical = ({ timestamp, value }) => ({ x: timestamp === 6000 ? 20 : 60, y: value });
  const lines = geometry(item("cyclicLines", points), logical, { width: 200 });
  assert.deepEqual(
    lines.strokes.filter((stroke) => !stroke.color).map((stroke) => stroke.points[0].x),
    [20, 60, 100, 140, 180]
  );
  assert.ok(
    lines.strokes
      .filter((stroke) => !stroke.color)
      .every((stroke) => stroke.points[0].y === 0 && stroke.points[1].y === 300)
  );
  const arcs = geometry(item("timeCycles", points), logical, { width: 200 });
  assert.equal(arcs.strokes.length, 6);
  assert.deepEqual(arcs.strokes[1].points[0], { x: 20, y: 100 });
  assert.ok(Math.abs(arcs.strokes[1].points.at(-1).x - 60) < 1e-10);
  assert.ok(arcs.strokes[1].points.every((point) => point.y <= 100 && point.y >= 80));
  assert.equal(arcs.hitFills, false);
  assert.equal(arcs.fills.length, 6);
});

test("sine anchors are opposite extrema with a half-period between them, including reversed handles", () => {
  const result = g("sineLine", project, { width: 200 });
  const points = result.strokes.flatMap((stroke) => stroke.points);
  assert.ok(points.some((point) => point.x === 20 && point.y === 100));
  assert.ok(points.some((point) => point.x === 60 && point.y === 200));
  assert.ok(
    points.some((point) => Math.abs(point.x - 100) < 1e-10 && Math.abs(point.y - 100) < 1e-10)
  );
  const reversed = geometry(item("sineLine", fixtures.sineLine.toReversed()), project, {
    width: 200
  });
  assert.equal(reversed.lines.length, result.lines.length);
  for (let index = 0; index < result.lines.length; index++) {
    for (let endpoint = 0; endpoint < 2; endpoint++) {
      assert.equal(reversed.lines[index][endpoint].x, result.lines[index][endpoint].x);
      assert.ok(
        Math.abs(reversed.lines[index][endpoint].y - result.lines[index][endpoint].y) < 1e-10
      );
    }
  }
  const log = ({ timestamp, value }) => ({ x: timestamp, y: Math.log(value) * 40 });
  const nonlinear = g("sineLine", log).strokes.flatMap((stroke) => stroke.points);
  assert.ok(nonlinear.some((point) => point.x === 20 && point.y === Math.log(100) * 40));
  assert.ok(nonlinear.some((point) => point.x === 60 && point.y === Math.log(200) * 40));
});

test("cycles remain bounded and clipped when extremely frequent or a billion pixels from their anchors", () => {
  const far = [
    { timestamp: -1e9, value: 100 },
    { timestamp: -1e9 + 1, value: 100 }
  ];
  const repeated = geometry(item("cyclicLines", far), project, { width: 1e9 });
  assert.equal(repeated.strokes.length, MAX_DRAWING_CYCLES);
  assert.equal(repeated.status.kind, "partial");
  for (const name of ["timeCycles", "sineLine"]) {
    const tiny = item(name, [
      { timestamp: 0, value: 100 },
      { timestamp: 0.001, value: 200 }
    ]);
    const result = geometry(tiny, project, { width: 1e9 });
    assert.equal(result.status.kind, "partial", name);
    assert.ok(
      result.paths
        .flatMap((path) => path.points)
        .every(
          (point) =>
            Number.isFinite(point.x) &&
            Number.isFinite(point.y) &&
            point.x >= 0 &&
            point.x <= 1e9 &&
            point.y >= 0 &&
            point.y <= 300
        )
    );
    if (name === "sineLine")
      assert.ok(
        result.strokes.reduce((sum, stroke) => sum + stroke.points.length, 0) <= MAX_SINE_SAMPLES
      );
    else assert.ok(result.strokes.length <= MAX_DRAWING_CYCLES);
  }
});

test("zero denominators, incomplete paths, zero periods and invalid projections are finite with statuses", () => {
  const constant = fixtures.xabcdPattern.map((point) => ({ ...point, value: 100 }));
  const undefinedRatio = geometry(item("xabcdPattern", constant));
  assert.equal(undefinedRatio.status.kind, "partial");
  assert.ok(undefinedRatio.labels.some((label) => label.text === "—"));
  for (const name of ["cyclicLines", "timeCycles", "sineLine"]) {
    const result = geometry(
      item(name, [
        { timestamp: 20, value: 100 },
        { timestamp: 20, value: 150 }
      ])
    );
    assert.equal(result.status.kind, "unavailable");
    assert.equal(result.strokes.length, 0);
    assert.equal(result.labels.at(-1).required, true);
  }
  const incomplete = geometry(item("xabcdPattern", fixtures.xabcdPattern.slice(0, 2)));
  assert.equal(incomplete.status, undefined);
  assert.deepEqual(
    incomplete.labels.map((label) => label.text),
    ["X", "A"]
  );
  assert.equal(incomplete.lines.length, 1);
  const invalid = geometry(item("xabcdPattern", fixtures.xabcdPattern), () => ({
    x: NaN,
    y: Infinity
  }));
  assert.equal(invalid.status.kind, "unavailable");
  assert.ok(Object.values(invalid.bounds).every(Number.isFinite));
});

test("cycle direction, full viewport sine and both-sided arcs match their individual contracts", () => {
  const anchors = [
    { timestamp: 100, value: 100 },
    { timestamp: 60, value: 130 }
  ];
  const cyclic = geometry(item("cyclicLines", anchors), project, { width: 300 });
  assert.deepEqual(
    cyclic.strokes.filter((stroke) => !stroke.color).map((stroke) => stroke.points[0].x),
    [100, 60, 20]
  );
  const connector = cyclic.strokes.find((stroke) => stroke.color === "#787b86");
  assert.equal(connector.lineStyle, "dashed");
  assert.equal(connector.width, 1);
  const sine = geometry(item("sineLine", anchors), project, { width: 300 });
  assert.equal(sine.strokes[0].points[0].x, 0);
  assert.equal(sine.strokes.at(-1).points.at(-1).x, 300);
  const arcs = geometry(item("timeCycles", anchors), project, { width: 300 });
  assert.ok(arcs.strokes.some((stroke) => stroke.points.some((point) => point.x < 60)));
  assert.ok(arcs.strokes.some((stroke) => stroke.points.some((point) => point.x > 100)));
  const log = ({ timestamp, value }) => ({ x: timestamp, y: Math.log(value) * 40 });
  const result = g("sineLine", log),
    midpoint = result.strokes.flatMap((stroke) => stroke.points).find((point) => point.x === 40);
  assert.ok(Math.abs(midpoint.y - (Math.log(100) + Math.log(200)) * 20) < 1e-10);
});

test("15 Elliott degrees define fonts, decorations, case, zero visibility and fixed wave styling", () => {
  assert.equal(DEFAULT_ELLIOTT_DEGREE, 7);
  assert.deepEqual(
    ELLIOTT_DEGREES.map((degree) => degree.titleEn),
    [
      "Supermillennium",
      "Millennium",
      "Submillennium",
      "GrandSupercycle",
      "Supercycle",
      "Cycle",
      "Primary",
      "Intermediate",
      "Minor",
      "Minute",
      "Minuette",
      "Subminuette",
      "Micro",
      "Submicro",
      "Minuscule"
    ]
  );
  for (const degree of ELLIOTT_DEGREES) {
    const group = Math.floor(degree.value / 3),
      result = elliottLabelPresentation("elliottImpulse", "2", degree.value);
    const numeral = group === 1 ? "II" : group === 3 ? "ii" : "2";
    assert.equal(result.text, degree.value % 3 === 1 ? "(" + numeral + ")" : numeral);
    assert.equal(result.fontSize, [24, 20, 18, 16, 11][group]);
    assert.equal(result.bold, group === 0 || group === 4);
    assert.equal(result.decoration, degree.value % 3 === 0 ? "circle" : undefined);
    const correction = elliottLabelPresentation("elliottCorrection", "B", degree.value);
    const letter = group === 1 || group === 3 ? "b" : "B";
    assert.equal(correction.text, degree.value % 3 === 1 ? "(" + letter + ")" : letter);
  }
  const normal = g("elliottImpulse");
  assert.deepEqual(
    normal.labels.map((label) => label.text),
    ["(1)", "(2)", "(3)", "(4)", "(5)"]
  );
  assert.ok(
    normal.labels.every(
      (label) => label.fontSize === 18 && label.italic === false && label.color === "#ffffff"
    )
  );
  const drawing = item("elliottImpulse", fixtures.elliottImpulse);
  drawing.settings.study = { waveDegree: 0, showWave: false, labelItalic: true };
  const hidden = geometry(drawing, project, { selected: true });
  assert.equal(hidden.lines.length, 0);
  assert.deepEqual(
    hidden.labels.map((label) => label.text),
    ["0", "1", "2", "3", "4", "5"]
  );
  assert.ok(
    hidden.labels.every(
      (label) =>
        label.decoration === "circle" && label.circleDiameter === 36 && label.bold && !label.italic
    )
  );
  assert.equal(Math.abs(hidden.labels[0].point.y - drawing.points[0].value), 28);
  assert.equal(hidden.labels[0].vertical, "middle");
});

test("previews show progressive pattern measurements and wave labels except the final hover point", () => {
  const source = item("elliottImpulse", fixtures.elliottImpulse.slice(0, 4));
  const result = geometry(source, project, { preview: true });
  assert.deepEqual(
    result.labels.map((label) => label.text),
    ["(0)", "(1)", "(2)"]
  );
  const partial = geometry(item("xabcdPattern", fixtures.xabcdPattern.slice(0, 3)), project, {
    preview: true
  });
  assert.deepEqual(
    partial.labels.map((label) => label.text),
    ["X", "A", "B", "0.6"]
  );
  assert.equal(partial.fills.length, 1);
});

test("pattern fill colors and guide thickness are independent from background opacity", () => {
  for (const name of [
    "xabcdPattern",
    "cypherPattern",
    "headAndShoulders",
    "trianglePattern",
    "timeCycles"
  ]) {
    const drawing = item(name, fixtures[name]);
    drawing.settings.study = { fillColor: "#123456" };
    const result = geometry(drawing);
    assert.ok(result.fills.length > 0);
    assert.ok(result.fills.every((fill) => fill.color === "#123456" && fill.opacity === undefined));
  }
  const abcd = drawingChartPatternGeometry({
    drawing: item("abcdPattern", fixtures.abcdPattern),
    points: fixtures.abcdPattern.map(project),
    project,
    width: 400,
    height: 300,
    style: { ...style, width: 4 },
    context: {}
  });
  assert.ok(
    abcd.strokes
      .filter((stroke) => stroke.lineStyle === "dotted")
      .every((stroke) => stroke.width === 4)
  );
});

test("head and shoulders extends its neckline when outer intersections are outside their segments", () => {
  const points = fixtures.headAndShoulders.map((point) => ({ ...point }));
  points[0].value = 137.5;
  const result = geometry(item("headAndShoulders", points));
  const neck = result.strokes.find((stroke) => stroke.lineStyle === "dotted").points;
  assert.equal(neck[0].x, 0);
  assert.equal(result.fills.length, 2);
  assert.equal(result.status, undefined);
});

test("triangle chooses its common right vertical when the apex lies left of every handle", () => {
  const mirrored = fixtures.trianglePattern.map((point) => ({
    timestamp: 200 - point.timestamp,
    value: point.value
  }));
  const result = geometry(item("trianglePattern", mirrored)),
    fill = result.fills[0].points;
  assert.deepEqual(
    fill.map((point) => point.x),
    [180, 20, 180]
  );
  assert.equal(result.strokes[0].lineStyle, "solid");
});

test("time cycles select the arc contour and keep filled interiors out of hit and marquee selection", () => {
  const drawing = item("timeCycles", [
    { timestamp: 100, value: 200 },
    { timestamp: 200, value: 200 }
  ]);
  drawing.settings.labels = false;
  assert.equal(hitDrawing([drawing], { x: 150, y: 180 }, project, 400, 300), null);
  assert.equal(hitDrawing([drawing], { x: 150, y: 150 }, project, 400, 300)?.id, "timeCycles");
  assert.deepEqual(
    [
      ...selectDrawingsInBox(
        [drawing],
        { left: 145, right: 155, top: 175, bottom: 185 },
        project,
        400,
        300
      )
    ],
    []
  );
});

test("default pattern badges use readable white text and rounded line-colored backgrounds", () => {
  const drawing = item("xabcdPattern", fixtures.xabcdPattern);
  const result = drawingChartPatternGeometry({
    drawing,
    points: drawing.points.map(project),
    project,
    width: 400,
    height: 300,
    style: { ...style, color: "#2962ff" },
    context: {}
  });
  assert.ok(
    result.labels.every(
      (label) =>
        label.color === "#ffffff" && label.background === "#2962ff" && label.backgroundRadius === 4
    )
  );
});
