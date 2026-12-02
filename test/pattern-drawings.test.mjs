import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { captureDrawingPattern, isPatternSnapshot, MAX_PATTERN_BARS } = load(
  "model/drawing-history-pattern.ts"
);
const { drawingPatternGeometry } = load("model/drawing-pattern-geometry.ts");
const project = ({ timestamp, value }) => ({ x: timestamp, y: value });
const style = { color: "#fff", opacity: 0.3 };
const bar = (timestamp, offset = 0) => ({
  timestamp,
  open: 100 + offset,
  high: 105 + offset,
  low: 98 + offset,
  close: 103 + offset,
  volume: 20
});
const candles = [bar(10), bar(20, 2), bar(30, 5)];
const drawing = (
  name = "barsPattern",
  points = [
    { timestamp: 10, value: 100 },
    { timestamp: 30, value: 110 }
  ]
) => ({ id: "pattern", name, points });
const context = { candles, intervalMs: 10, timeframe: "10ms", priceStep: 0.5 };
const saved = (name = "barsPattern", points) =>
  captureDrawingPattern(drawing(name, points), context);
function geometry(item, market = {}, projector = project) {
  return drawingPatternGeometry({
    drawing: item,
    points: item.points.map(projector),
    project: projector,
    width: 800,
    height: 600,
    style,
    context: market
  });
}
const withStudy = (item, study) => ({
  ...item,
  settings: { ...item.settings, study: { ...item.settings.study, ...study } }
});

test("completed pattern stores a bounded independent real OHLC snapshot with provenance", () => {
  const input = drawing(),
    item = captureDrawingPattern(input, context),
    snapshot = item.settings.study.pattern;
  assert.equal(isPatternSnapshot(snapshot), true);
  assert.equal(input.settings, undefined);
  assert.deepEqual(snapshot.bars, candles);
  assert.notEqual(snapshot.bars[0], candles[0]);
  assert.notEqual(snapshot.anchors[0], input.points[0]);
  assert.equal(snapshot.sourceIntervalMs, 10);
  assert.equal(snapshot.sourceTimeframe, "10ms");
  assert.equal(snapshot.sourceFrom, 10);
  assert.equal(snapshot.sourceTo, 30);
  const imported = JSON.parse(JSON.stringify(item));
  assert.equal(isPatternSnapshot(imported.settings.study.pattern), true);
  assert.deepEqual(geometry(imported), geometry(item));
});

test("saved source is never recaptured after pan, history eviction, reload or geometry changes", () => {
  const item = saved(),
    before = JSON.stringify(item.settings.study.pattern);
  assert.equal(captureDrawingPattern(item, { candles: [bar(1000)] }), item);
  assert.deepEqual(geometry(item, { candles: [] }), geometry(item, { candles: [bar(1000, 999)] }));
  const shifted = {
    ...item,
    points: item.points.map((point) => ({
      timestamp: point.timestamp + 100,
      value: point.value + 200
    }))
  };
  const oldLines = geometry(item).lines,
    movedLines = geometry(shifted).lines;
  for (let index = 0; index < oldLines.length; index++) {
    assert.equal(movedLines[index][0].x, oldLines[index][0].x + 100);
    assert.equal(movedLines[index][0].y, oldLines[index][0].y + 200);
  }
  assert.equal(JSON.stringify(shifted.settings.study.pattern), before);
});

test("bars render independent OHLC glyphs and reflected high/low preserve valid ranges", () => {
  const item = saved(),
    regular = geometry(item),
    flipped = geometry(withStudy(item, { flipped: true }));
  assert.equal(regular.strokes.length, candles.length * 3);
  assert.deepEqual(regular.strokes[0].points, [
    { x: 10, y: 105 },
    { x: 10, y: 98 }
  ]);
  assert.deepEqual(flipped.strokes[0].points, [
    { x: 10, y: 112 },
    { x: 10, y: 105 }
  ]);
  assert.deepEqual(item.settings.study.pattern.bars, candles);
});

test("horizontal reflection reverses position and OHLC tick direction without mutating raw bars", () => {
  const item = saved(),
    reflected = geometry(withStudy(item, { mirrored: true }));
  assert.equal(reflected.strokes[0].points[0].x, 30);
  assert.ok(reflected.strokes[1].points[0].x > reflected.strokes[1].points[1].x);
  assert.ok(reflected.strokes[2].points[1].x < reflected.strokes[2].points[0].x);
  const reverseSelection = saved("barsPattern", drawing().points.toReversed());
  assert.deepEqual(geometry(reverseSelection).lines, geometry(item).lines);
});

test("line price source is resolved before nonlinear chart projection", () => {
  const item = withStudy(saved(), { patternMode: "line", source: "hl2" });
  const result = geometry(item, {}, ({ timestamp, value }) => ({
    x: timestamp,
    y: Math.log(value)
  }));
  assert.equal(result.strokes.length, 1);
  assert.ok(Math.abs(result.strokes[0].points[0].y - Math.log((105 + 98) / 2)) < 1e-12);
});

test("source bars retain equal logical spacing across trading breaks", () => {
  const history = [bar(10), bar(20, 2), bar(100, 5)];
  const item = captureDrawingPattern(
    drawing("barsPattern", [
      { timestamp: 10, value: 100 },
      { timestamp: 100, value: 110 }
    ]),
    { candles: history }
  );
  const logical = ({ timestamp, value }) => ({
    x: history.findIndex((entry) => entry.timestamp === timestamp) * 20,
    y: value
  });
  assert.deepEqual(
    geometry(item, {}, logical)
      .strokes.filter((_, index) => index % 3 === 0)
      .map((stroke) => stroke.points[0].x),
    [0, 20, 40]
  );
});

test("missing, partial, excessive and malformed source history is not fabricated or truncated", () => {
  const input = drawing();
  assert.equal(captureDrawingPattern(input, {}), input);
  assert.equal(captureDrawingPattern(input, { candles: [candles[1], candles[2]] }), input);
  assert.equal(captureDrawingPattern(input, { candles: [candles[0]] }), input);
  const many = Array.from({ length: MAX_PATTERN_BARS + 1 }, (_, index) => bar(index));
  const range = drawing("barsPattern", [
    { timestamp: 0, value: 100 },
    { timestamp: MAX_PATTERN_BARS, value: 110 }
  ]);
  assert.equal(captureDrawingPattern(range, { candles: many }), range);
  assert.equal(
    captureDrawingPattern(input, { candles: [candles[0], { ...candles[1], high: 0 }, candles[2]] }),
    input
  );
  const empty = geometry(input);
  assert.equal(empty.status.kind, "unavailable");
  assert.equal(empty.strokes.length, 0);
  assert.equal(empty.fills.length, 0);
  assert.deepEqual(empty.bounds, { left: 10, top: 100, right: 30, bottom: 110 });
});

test("snapshot validation rejects hostile or inconsistent imports", () => {
  const snapshot = saved().settings.study.pattern;
  for (const patch of [
    { version: 2 },
    { sourceIntervalMs: 0 },
    { sourceFrom: -1 },
    { sourceTo: 999 },
    { token: "forbidden" },
    { anchors: [] },
    { anchors: [{ timestamp: -1, value: 100 }, snapshot.anchors[1]] },
    { anchors: [{ ...snapshot.anchors[0], token: "forbidden" }, snapshot.anchors[1]] },
    { bars: [] },
    { bars: [snapshot.bars[0], snapshot.bars[0]] },
    { bars: [{ ...snapshot.bars[0], close: Infinity }, snapshot.bars[1]] },
    { bars: [{ ...snapshot.bars[0], volume: -1 }, snapshot.bars[1]] },
    { bars: [{ ...snapshot.bars[0], closesAt: 1 }, snapshot.bars[1]] }
  ])
    assert.equal(isPatternSnapshot({ ...snapshot, ...patch }), false, JSON.stringify(patch));
  let getterRead = false;
  const accessor = { ...snapshot };
  Object.defineProperty(accessor, "bars", {
    get() {
      getterRead = true;
      return snapshot.bars;
    }
  });
  assert.equal(isPatternSnapshot(accessor), false);
  assert.equal(getterRead, false);
  assert.equal(isPatternSnapshot(Object.assign(Object.create({ extra: 1 }), snapshot)), false);
  assert.equal(
    isPatternSnapshot({
      ...snapshot,
      bars: snapshot.bars.map((bar, index) => (index ? bar : { ...bar, token: "forbidden" }))
    }),
    false
  );
});

test("flat ranges and unavailable projections never generate nonfinite geometry", () => {
  const item = saved("barsPattern", [
    { timestamp: 10, value: 100 },
    { timestamp: 30, value: 100 }
  ]);
  for (const [, endpoints] of geometry(item).lines.entries())
    assert.ok(endpoints.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)));
  const unavailable = drawingPatternGeometry({
    drawing: item,
    points: item.points.map(project),
    project: () => null,
    width: 10,
    height: 10,
    style,
    context: {}
  });
  assert.equal(unavailable.status.kind, "unavailable");
});

test("ghost stores the last 64 actual pre-anchor bars and follows every manual route segment", () => {
  const history = Array.from({ length: 100 }, (_, index) => ({
    timestamp: index * 10,
    open: 100,
    high: 101,
    low: 99,
    close: 100,
    volume: 20
  }));
  const anchors = [
    { timestamp: 800, value: 100 },
    { timestamp: 900, value: 130 },
    { timestamp: 1000, value: 110 }
  ];
  const item = captureDrawingPattern(drawing("ghostFeed", anchors), {
    candles: history,
    intervalMs: 10
  });
  assert.equal(item.settings.study.pattern.bars.length, 64);
  assert.equal(item.settings.study.pattern.sourceTo, 800);
  assert.equal(item.settings.study.pattern.sourceFrom, 170);
  const result = geometry(withStudy(item, { patternMode: "line" }));
  assert.equal(result.labels[0].text, "Сценарий по истории");
  assert.equal(result.labels[0].required, true);
  const line = result.strokes[0].points;
  assert.deepEqual(line[0], { x: 800, y: 100 });
  assert.deepEqual(line.at(-1), { x: 1000, y: 110 });
  assert.ok(Math.max(...line.map((point) => point.y)) > 129);
  assert.deepEqual(item.settings.study.pattern.bars, history.slice(17, 81));
});

test("ghost tick sizes use supplied real price step and remain explicitly unavailable without it", () => {
  const item = captureDrawingPattern(
    drawing("ghostFeed", [
      { timestamp: 30, value: 100 },
      { timestamp: 100, value: 120 }
    ]),
    context
  );
  const scaled = withStudy(item, { ghostAverageTicks: 20, ghostVarianceTicks: 0 });
  assert.equal(geometry(scaled).status.kind, "unavailable");
  const result = geometry(scaled, { priceStep: 0.5 });
  assert.ok(result.fills.every((fill) => fill.opacity === undefined));
  const wicks = result.strokes.filter((_, index) => index % 2 === 0);
  const average =
    wicks.reduce((sum, wick) => sum + Math.abs(wick.points[0].y - wick.points[1].y), 0) /
    wicks.length;
  assert.ok(Math.abs(average - 10) < 1e-10);
  assert.equal(result.labels[0].text, "Сценарий по истории");
});

test("ghost routes can travel backward and reflect saved bar shapes without changing source", () => {
  const item = captureDrawingPattern(
    drawing("ghostFeed", [
      { timestamp: 30, value: 100 },
      { timestamp: 10, value: 120 }
    ]),
    context
  );
  const before = JSON.stringify(item.settings.study.pattern);
  const plain = geometry(withStudy(item, { patternMode: "line" }));
  assert.ok(plain.strokes[0].points[0].x > plain.strokes[0].points.at(-1).x);
  const reflected = geometry(withStudy(item, { mirrored: true, flipped: true }));
  assert.equal(reflected.strokes.length, candles.length * 2);
  assert.equal(reflected.labels[0].text, "Сценарий по истории");
  assert.equal(JSON.stringify(item.settings.study.pattern), before);
});

test("ghost allocates equal logical route widths equally across a weekend and pan/zoom", () => {
  const history = Array.from({ length: 33 }, (_, index) => ({
    timestamp: index * 10,
    open: 100,
    high: 101,
    low: 99,
    close: 100,
    volume: 1
  }));
  const anchors = [
    { timestamp: 6000, value: 100 },
    { timestamp: 30000, value: 200 },
    { timestamp: 30010, value: 100 }
  ];
  const item = withStudy(
    captureDrawingPattern(drawing("ghostFeed", anchors), { candles: history }),
    { patternMode: "line" }
  );
  const logical = ({ timestamp, value }) => ({
    x: anchors.findIndex((anchor) => anchor.timestamp === timestamp) * 100,
    y: value
  });
  const line = geometry(item, {}, logical).strokes[0].points;
  assert.deepEqual(line[16], { x: 100, y: 200 });
  const transformed = geometry(item, {}, (point) => {
    const pixel = logical(point);
    return { x: pixel.x * 2 + 77, y: pixel.y };
  }).strokes[0].points;
  assert.deepEqual(
    transformed.map((point) => point.y),
    line.map((point) => point.y)
  );
  assert.deepEqual(
    transformed.map((point) => point.x),
    line.map((point) => point.x * 2 + 77)
  );
});
