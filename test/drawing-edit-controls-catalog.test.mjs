import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { TOOL_NAMES, drawingGeometry } = load("model/drawing-model.ts");
const { drawingEditControls, defaultDrawingEditControls } = load("model/drawing-edit-controls.ts");
const { editDrawingControl } = load("model/drawing-control-edit.ts");
const { annotationDefaults } = load("model/drawing-annotation.ts");
const { isDrawing } = load("model/backup-format.ts");
const { calculateAnchoredVwap } = load("model/drawing-volume-calculations.ts");
const { drawingProfileCalculation } = load("model/drawing-volume-geometry.ts");
const { regressionStatistics } = load("model/drawing-trend-geometry.ts");

// Independently transcribed normal selected-state contracts from
// docs/DRAWING_EDIT_CONTROLS_REFERENCE.md (public pane source, not native gesture verification).
// Columns: tool, persisted fixture anchors (N tools use four vertices), visible target roles.
// Runtime fixtures never read ignored source downloads or inventory JSON.
const facts = `
xabcdPattern 5 anchor*5
cypherPattern 5 anchor*5
headAndShoulders 7 anchor*7
abcdPattern 4 anchor*4
trianglePattern 4 anchor*4
threeDrivesPattern 7 anchor*7
elliottImpulse 6 anchor*6
elliottCorrection 4 anchor*4
elliottTriangle 6 anchor*6
elliottDoubleCombo 4 anchor*4
elliottTripleCombo 6 anchor*6
cyclicLines 2 anchor*2
timeCycles 2 anchor*2
sineLine 2 anchor*2
infoLine 2 anchor*2
trendAngle 2 anchor,endpoint
crossLine 1 anchor
parallelChannel 3 corner*4,midpoint*2
regressionTrend 2 time*2,body*4
flatTopBottom 3 corner*4
disjointChannel 3 corner*4
pitchfork 3 anchor*3
schiffPitchfork 3 anchor*3
modifiedSchiffPitchfork 3 anchor*3
insidePitchfork 3 anchor*3
longPosition 3 entry,width,stop,target
shortPosition 3 entry,width,stop,target
forecast 2 anchor*2
barsPattern 2 anchor*2
ghostFeed 4 anchor*4
projection 3 anchor*3
anchoredVwap 1 time
fixedRangeVolumeProfile 2 time*2
anchoredVolumeProfile 1 time
priceRange 2 anchor*2
dateRange 2 anchor*2
dateAndPriceRange 2 anchor*2
segment 2 anchor*2
rayLine 2 anchor*2
straightLine 2 anchor*2
horizontalStraightLine 1 axis
horizontalRayLine 1 anchor
verticalStraightLine 1 axis
rectangle 2 corner*4,edge*4
brush 4 body*2
highlighter 4 -
arrowPointer 2 anchor*2
arrow 2 anchor*2
arrowUp 1 body
arrowDown 1 body
rotatedRectangle 3 centerline*2,width*4
path 4 anchor*4
circle 2 body,anchor
ellipse 2 diameter*2,minor*2
polyline 4 anchor*4
triangle 3 anchor*3
arc 3 anchor*3
quadraticCurve 3 anchor*3
cubicCurve 4 anchor*4
fibonacciLine 2 anchor*2
fibonacciExtension 3 anchor*3
fibonacciChannel 3 anchor*3
fibonacciTimeZone 2 anchor*2
fibonacciSpeedResistanceFan 2 anchor*2
fibonacciTrendTime 3 anchor*3
fibonacciCircles 2 anchor*2
fibonacciSpiral 2 anchor*2
fibonacciSpeedResistanceArcs 2 anchor*2
fibonacciWedge 3 anchor*3
pitchfan 3 anchor*3
gannBox 2 corner*4
gannFixedSquare 2 endpoint*2
gannSquare 2 anchor*2
gannFan 2 anchor*2
text 1 -
note 2 anchor*2
priceNote 2 anchor*2
pin 1 body
table 1 corner*4
callout 2 anchor
comment 1 anchor
priceLabel 1 body
signpost 1 height
flag 1 body
emoji 1 size*4
`
  .trim()
  .split("\n")
  .map((row) => {
    const [name, count, roles] = row.split(" ");
    return {
      name,
      count: Number(count),
      roles:
        roles === "-"
          ? []
          : roles.split(",").flatMap((token) => {
              const [role, repeat = "1"] = token.split("*");
              return Array(Number(repeat)).fill(role);
            })
    };
  });
const byName = new Map(facts.map((fact) => [fact.name, fact]));
const width = 900,
  height = 600;
const point = (timestamp, value) => ({ timestamp, value });
const project = ({ timestamp, value }) => ({ x: timestamp * 2 + 40, y: 500 - value * 2 });
const inverse = (x, y) => point((x - 40) / 2, (500 - y) / 2);
const projection = { pointToPixel: project, pixelToPoint: inverse };
const anchors = [
  point(10, 100),
  point(70, 130),
  point(40, 85),
  point(90, 155),
  point(110, 105),
  point(140, 150),
  point(170, 110)
];
// Synthetic OHLCV is confined to this deterministic unit-test fixture.
const candles = [100, 107, 103, 116, 110, 125, 120].map((close, index) => ({
  timestamp: 10 + index * 10,
  open: close - 1,
  high: close + 2,
  low: close - 2,
  close,
  volume: 100 + index * 10,
  confirmed: true
}));
const market = { candles, intervalMs: 10, priceStep: 1, historyComplete: true };
const measureText = (text, font) => Array.from(text).length * font.size * 0.6;
const visible = (controls) => controls.filter((control) => control.visible !== false);
const role = ({ target }) => (target.kind === "derived" ? target.role : target.kind);

function fixture(name, patch = {}) {
  const fact = byName.get(name);
  const points = anchors.slice(0, fact.count).map((stored) => ({ ...stored }));
  if (name === "timeCycles") points[1].value = points[0].value;
  if (name === "shortPosition") {
    points[1].value = 80;
    points[2].value = 120;
  }
  return {
    id: `catalog:${name}`,
    name,
    points,
    settings: { ...annotationDefaults(name) },
    ...patch
  };
}

function layout(drawing, extra = {}) {
  return {
    drawing,
    project,
    inverse,
    width,
    height,
    market,
    measureText,
    selected: true,
    ...extra
  };
}

function assertControls(controls, drawing, expectedRoles) {
  assert.deepEqual(visible(controls).map(role), expectedRoles, `${drawing.name}: visible roles`);
  assert.equal(new Set(controls.map((control) => control.id)).size, controls.length, "unique IDs");
  for (const control of controls) {
    assert.ok(Number.isFinite(control.pixel.x) && Number.isFinite(control.pixel.y), control.id);
    assert.ok(control.id.length > 0);
    if (control.target.kind === "anchor") {
      assert.ok(Number.isInteger(control.target.index));
      assert.ok(control.target.index >= 0 && control.target.index < drawing.points.length);
    } else if (control.target.kind === "derived") {
      assert.equal(control.target.tool, drawing.name);
      assert.ok(control.target.role);
      assert.equal("legacyHandle" in control.target, false);
    } else assert.equal(control.target.kind, "body", "catalog does not invent raw anchor indices");
    if (control.hitSegment) {
      assert.equal(control.visible, false, "divider hit zones do not add visible glyphs");
      assert.ok(control.hitSegment.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
    }
  }
}

function gesture(original, control, extra = {}) {
  const rightTime = control.target.role === "time" && control.target.index === 1;
  const currentPixel = {
    x: control.pixel.x + (rightTime ? -20 : 20),
    y: control.pixel.y + 14
  };
  return {
    original,
    target: control.target,
    startPixel: { ...control.pixel },
    currentPixel,
    snappedPoint: inverse(currentPixel.x, currentPixel.y),
    projection,
    width,
    height,
    market,
    priceStep: 1,
    measureText,
    ...extra
  };
}

test("the source-derived table covers exactly all 85 production tools", () => {
  assert.equal(facts.length, 85);
  assert.equal(byName.size, 85);
  assert.deepEqual([...byName.keys()].sort(), Object.keys(TOOL_NAMES).sort());
});

for (const fact of facts) {
  test(`selected controls catalog: ${fact.name}`, () => {
    const drawing = fixture(fact.name),
      before = structuredClone(drawing),
      input = layout(drawing),
      geometry = drawingGeometry(drawing, project, width, height, input),
      geometryBefore = structuredClone(geometry);
    assert.equal(isDrawing(drawing), true, `${fact.name}: fixture is persistable`);
    assert.ok(geometry);
    const controls = drawingEditControls({ ...input, geometry });
    assertControls(controls, drawing, fact.roles);
    assert.equal(geometry.points.length, fact.count, "marquee geometry retains canonical anchors");
    assert.deepEqual(drawing, before, "layout is read-only");
    assert.deepEqual(geometry, geometryBefore, "layout cannot expand shared geometry.points");
    assertControls(
      drawingEditControls(layout(drawing, { selected: false, hovered: true })),
      drawing,
      fact.name === "regressionTrend" ? ["time", "time"] : fact.roles
    );
    assert.deepEqual(drawingEditControls(layout({ ...drawing, visible: false })), []);
    assert.deepEqual(drawingEditControls(layout(drawing, { project: () => null })), []);
  });

  test(`visible control edit routing: ${fact.name}`, () => {
    const original = fixture(fact.name),
      before = structuredClone(original),
      controls = visible(drawingEditControls(layout(original)));
    for (const control of controls) {
      const input = gesture(original, control);
      assert.equal(
        editDrawingControl({ ...input, currentPixel: input.startPixel }),
        original,
        `${control.id}: stationary gesture is an atomic no-op`
      );
      const edited = editDrawingControl(input);
      const delegatesBody =
        control.target.kind === "body" &&
        ["pin", "priceLabel", "flag", "regressionTrend"].includes(original.name);
      if (delegatesBody) {
        assert.equal(edited, undefined, `${control.id}: bridge owns body translation`);
        continue;
      }
      assert.ok(edited, `${control.id}: a valid nonzero gesture produces a model edit`);
      assert.equal(
        isDrawing(edited),
        true,
        `${control.id}: result survives persistence validation`
      );
      assert.equal(edited.id, original.id);
      assert.equal(edited.name, original.name);
      assert.equal(
        edited.points.length,
        original.name === "ellipse" ? 3 : original.points.length,
        `${control.id}: derived controls do not append fake stored anchors`
      );
      assert.notDeepEqual(edited, original, `${control.id}: gesture changes the intended model`);
      assert.deepEqual(original, before, `${control.id}: original gesture snapshot is unchanged`);
      for (const stored of edited.points)
        assert.ok(Number.isFinite(stored.timestamp) && Number.isFinite(stored.value));
    }
  });
}

test("text, callout and circle expose only their source-backed conditional visible controls", () => {
  for (const name of ["text", "callout"]) {
    const original = fixture(name),
      wrapped = {
        ...original,
        settings: {
          ...original.settings,
          annotation: { ...original.settings.annotation, wrap: true, width: 180 }
        }
      };
    const controls = drawingEditControls(layout(wrapped));
    assertControls(controls, wrapped, name === "text" ? ["width"] : ["anchor", "width"]);
    const widthControl = controls.find((control) => control.target.role === "width");
    const edited = editDrawingControl(gesture(wrapped, widthControl));
    assert.equal(isDrawing(edited), true);
    assert.ok(edited.settings.annotation.width > wrapped.settings.annotation.width);
    assert.equal(edited.points.length, original.points.length);
  }
  const circle = fixture("circle", {
    settings: { text: "Active circle label", textEnabled: true }
  });
  assertControls(drawingEditControls(layout(circle)), circle, ["anchor"]);
  circle.settings.textEnabled = false;
  assertControls(drawingEditControls(layout(circle)), circle, ["body", "anchor"]);
});

test("table divider and emoji rotation hit zones remain interactive without adding visible controls", () => {
  for (const [name, hiddenRoles] of [
    ["table", ["column", "column", "row", "row"]],
    ["emoji", ["rotation", "rotation", "rotation", "rotation"]]
  ]) {
    const drawing = fixture(name),
      controls = drawingEditControls(layout(drawing)),
      hidden = controls.filter((control) => control.visible === false);
    assert.deepEqual(hidden.map(role), hiddenRoles);
    assert.equal(visible(controls).length, 4);
    for (const control of hidden) {
      if (name === "table") assert.equal(control.hitSegment.length, 2);
      const result = editDrawingControl(gesture(drawing, control));
      assert.ok(result);
      assert.equal(isDrawing(result), true);
      assert.equal(result.points.length, 1);
      if (name === "table")
        assert.deepEqual(
          result.settings.annotation.table.cells,
          drawing.settings.annotation.table.cells
        );
    }
  }
});

test("legacy and oriented ellipse, rotated rectangle and opposed Disjoint retain compatible storage", () => {
  const ellipse = fixture("ellipse", { points: anchors.slice(0, 3) });
  assert.equal(isDrawing(ellipse), true);
  assertControls(drawingEditControls(layout(ellipse)), ellipse, byName.get("ellipse").roles);
  const rotated = fixture("rotatedRectangle");
  assert.equal(
    drawingEditControls(layout(rotated)).filter((c) => c.target.role === "width").length,
    4
  );
  const opposed = fixture("disjointChannel", {
    settings: { study: { disjointGeometry: "opposed" } }
  });
  const before = structuredClone(opposed);
  assert.equal(isDrawing(opposed), true);
  const controls = drawingEditControls(layout(opposed));
  assertControls(controls, opposed, ["corner", "corner", "corner", "corner"]);
  assert.equal(controls[2].cursor, "ns-resize");
  assert.equal(controls[2].pixel.x, project(opposed.points[1]).x);
  for (const control of controls) {
    const result = editDrawingControl(gesture(opposed, control));
    assert.equal(isDrawing(result), true);
    assert.equal(result.points.length, 3);
    assert.equal(result.settings.study.disjointGeometry, "opposed");
  }
  assert.deepEqual(opposed, before);
});

test("study visible counts follow available data, selected bands and hover intent", () => {
  const expected = {
    anchoredVwap: 0,
    fixedRangeVolumeProfile: 0,
    anchoredVolumeProfile: 1,
    regressionTrend: 0
  };
  for (const [name, count] of Object.entries(expected)) {
    const drawing = fixture(name),
      controls = drawingEditControls(layout(drawing, { market: {} }));
    assert.equal(visible(controls).length, count, `${name}: missing-data policy`);
    if (name === "anchoredVolumeProfile") {
      assert.equal(controls[0].pixel.y, height / 2);
      assert.equal(
        controls[0].axisPoint,
        undefined,
        "viewport fallback is not invented price data"
      );
    }
  }
  const regression = fixture("regressionTrend");
  assertControls(drawingEditControls(layout(regression)), regression, [
    "time",
    "time",
    "body",
    "body",
    "body",
    "body"
  ]);
  assertControls(
    drawingEditControls(layout(regression, { selected: false, hovered: true })),
    regression,
    ["time", "time"]
  );
  assertControls(drawingEditControls(layout(regression, { preview: true })), regression, [
    "time",
    "time"
  ]);
  const noMedian = { ...regression, settings: { study: { showMedian: false } } };
  assertControls(drawingEditControls(layout(noMedian)), noMedian, ["time", "time", "body", "body"]);
});

test("market study control prices come from fixture data instead of arbitrary stored click prices", () => {
  for (const name of [
    "anchoredVwap",
    "fixedRangeVolumeProfile",
    "anchoredVolumeProfile",
    "regressionTrend"
  ]) {
    const original = fixture(name),
      drawing = {
        ...original,
        points: original.points.map((stored, index) => ({ ...stored, value: index ? 999 : -999 }))
      },
      controls = drawingEditControls(layout(drawing)).filter(
        (control) => control.target.role === "time"
      );
    assert.equal(controls.length, original.points.length);
    let expected;
    if (name === "anchoredVwap")
      expected = [calculateAnchoredVwap(candles, { from: 10 }, "hlc3").points[0].value];
    else if (name === "regressionTrend") {
      const stats = regressionStatistics(candles, "close");
      expected = [stats.intercept, stats.intercept + stats.slope * (stats.count - 1)];
    } else {
      const profile = drawingProfileCalculation(drawing, market).result;
      expected =
        name === "anchoredVolumeProfile"
          ? [profile.poc]
          : [profile.rows.at(-1).high, profile.rows[0].low];
    }
    assert.deepEqual(
      controls.map((control) => control.axisPoint.value),
      expected,
      `${name}: control prices match the independently exercised study calculation`
    );
    for (const control of controls) {
      assert.ok(control.axisPoint, `${name}: available fixture data supplies an actual price`);
      assert.ok(control.axisPoint.value > 90 && control.axisPoint.value < 140);
      assert.ok(!drawing.points.some((stored) => stored.value === control.axisPoint.value));
      assert.deepEqual(control.pixel, project(control.axisPoint));
    }
    if (name === "anchoredVwap") assert.equal(controls[0].axisPoint.value, 100);
    if (name === "fixedRangeVolumeProfile")
      assert.ok(controls[0].axisPoint.value > controls[1].axisPoint.value, "high then low anchors");
  }
});

test("axis controls use 90 percent of the viewport while retaining the stored coordinate meaning", () => {
  for (const name of ["horizontalStraightLine", "verticalStraightLine"]) {
    const drawing = fixture(name),
      control = drawingEditControls(layout(drawing))[0],
      anchor = project(drawing.points[0]);
    assert.deepEqual(
      control.pixel,
      name === "horizontalStraightLine"
        ? { x: width * 0.9, y: anchor.y }
        : { x: anchor.x, y: height * 0.9 }
    );
    assert.deepEqual(control.axisPoint, drawing.points[0]);
  }
});

test("Gann Fixed Square endpoints remain on its actual normal and reversed fill diagonal", () => {
  for (const reverse of [false, true]) {
    const drawing = fixture("gannFixedSquare", { settings: { reverse } }),
      geometry = drawingGeometry(drawing, project, width, height),
      controls = drawingEditControls(layout(drawing, { geometry }));
    assert.deepEqual(
      controls.map((c) => c.target),
      [
        { kind: "derived", tool: "gannFixedSquare", role: "endpoint", index: 0 },
        { kind: "derived", tool: "gannFixedSquare", role: "endpoint", index: 1 }
      ]
    );
    assert.deepEqual(
      controls.map((c) => c.pixel),
      [geometry.analysis.fills[0].points[0], geometry.analysis.fills[0].points[2]]
    );
  }
});

test("legacy annotation and unsupported body targets explicitly delegate to their interaction bridge", () => {
  const drawing = fixture("table");
  const legacy = defaultDrawingEditControls(layout(drawing));
  assert.ok(legacy.some((c) => c.target.legacyHandle >= 100));
  for (const control of legacy) {
    assert.equal(control.target.kind, "annotation");
    const result = editDrawingControl(gesture(drawing, control));
    if (control.target.legacyHandle === 0) {
      assert.equal(result, undefined, "legacy table origin still delegates to body translation");
      continue;
    }
    assert.equal(
      isDrawing(result),
      true,
      "recognized legacy table settings edit remains persistable"
    );
    assert.equal(
      result.points.length,
      1,
      "legacy divider edits cannot create phantom stored anchors"
    );
  }
  const segment = fixture("segment");
  for (const target of [{ kind: "body" }, { kind: "annotation", legacyHandle: 200 }])
    assert.equal(
      editDrawingControl(gesture(segment, { target, pixel: project(segment.points[0]) })),
      undefined
    );
});

test("all 85 construction previews bypass the completed-selection control dispatcher", () => {
  let calls = 0;
  const { paintDrawings } = sourceLoader({
    "model/drawing-edit-controls.ts": {
      drawingEditControls() {
        calls++;
        return [];
      }
    }
  })("model/drawing-paint.ts");
  const ctx = new Proxy(
    { measureText: (text) => ({ width: text.length * 7 }) },
    { get: (target, key) => target[key] ?? (() => {}) }
  );
  for (const { name } of facts) {
    const preview = { ...fixture(name), id: "preview" };
    paintDrawings(ctx, [preview], project, width, height, "preview", 5, {
      market,
      measureText,
      previewDrawing: preview
    });
    assert.equal(calls, 0, `${name}: creation keeps its independent anchor feedback`);
  }
});
