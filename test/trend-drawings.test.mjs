import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { drawingTrendGeometry, regressionStatistics, clipTrendLine } = load(
  "model/drawing-trend-geometry.ts"
);
const { pitchforkConstruction } = load("model/drawing-pitchfork-geometry.ts");
const { logicalForTime } = load("model/intervals/projected-time.ts");
const near = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);
const point = (timestamp, value) => ({ timestamp, value });
const project = ({ timestamp, value }) => ({ x: timestamp, y: 400 - value });
const candle = (timestamp, close) => ({
  timestamp,
  open: close - 1,
  high: close + 2,
  low: close - 2,
  close,
  volume: 10
});
const anchors = [point(80, 100), point(160, 140), point(240, 110)];
function geometry(name, values = anchors, options = {}) {
  const { context = {}, style = {}, project: map = project, width = 640, height = 480 } = options;
  return drawingTrendGeometry({
    drawing: { name, points: values, settings: { study: style.study } },
    points: values.map(map),
    project: map,
    width,
    height,
    context,
    style: { labels: true, fill: true, extendLeft: false, extendRight: false, ...style }
  });
}

test("crossline uses one real anchor and covers the whole plot with independent price/date information", () => {
  const item = geometry("crossLine", anchors.slice(0, 1), {
    context: { formatPrice: (v) => `P${v}`, formatTime: (t) => `T${t}` }
  });
  assert.deepEqual(item.lines, [
    [
      { x: 0, y: 300 },
      { x: 640, y: 300 }
    ],
    [
      { x: 80, y: 0 },
      { x: 80, y: 480 }
    ]
  ]);
  assert.equal(item.labels[0].text, "P100 · T80");
  assert.equal(
    geometry("crossLine", anchors.slice(0, 1), { style: { labels: false } }).labels.length,
    0
  );
});

test("info line measures market prices, real trading bars, elapsed time and ticks", () => {
  const bars = [candle(1000, 10), candle(2000, 11), candle(10000, 13)];
  const map = (p) => ({ x: 100 + 50 * logicalForTime(bars, p.timestamp, 1000), y: 400 - p.value });
  const result = geometry("infoLine", [point(1000, 10), point(10000, 15)], {
    project: map,
    context: { candles: bars, intervalMs: 1000, priceStep: 0.5 }
  });
  assert.match(result.labels[0].text, /Δ 5 · 50% · 10 тик\. · 2 бар\. · 9 с/);
  assert.equal(result.strokes.length, 1);
  const zero = geometry("infoLine", [point(80, 0), point(160, 10)]);
  assert.ok(!zero.labels[0].text.includes("Infinity"));
  assert.ok(!zero.labels[0].text.includes("%"));
});

test("angle uses actual chart horizontal scale, draws its arc, and follows a changed camera", () => {
  const a = point(80, 100),
    b = point(180, 200);
  const result = geometry("trendAngle", [a, b]);
  assert.equal(result.labels[0].text, "45°");
  assert.equal(result.strokes[1].points.length, 25);
  const zoom = geometry("trendAngle", [a, b], {
    project: (p) => ({ x: p.timestamp * 2, y: 400 - p.value })
  });
  near(Number.parseFloat(zoom.labels[0].text), 26.5651);
  const degenerate = geometry("trendAngle", [a, a]);
  assert.ok(
    degenerate.strokes.flatMap((stroke) => stroke.points).every((p) => Number.isFinite(p.x + p.y))
  );
});

test("parallel, flat and disjoint channels have distinct mathematically constrained boundaries", () => {
  const parallel = geometry("parallelChannel");
  const flat = geometry("flatTopBottom");
  const disjoint = geometry("disjointChannel");
  assert.deepEqual(parallel.strokes[1].points, [
    { x: 80, y: 370 },
    { x: 160, y: 330 }
  ]);
  assert.deepEqual(flat.strokes[1].points, [
    { x: 80, y: 290 },
    { x: 160, y: 290 }
  ]);
  assert.deepEqual(disjoint.strokes[1].points, [
    { x: 240, y: 290 },
    { x: 320, y: 250 }
  ]);
  assert.ok([parallel, flat, disjoint].every((item) => item.fills.length === 1));
  const vertical = geometry("parallelChannel", [point(80, 100), point(80, 200), point(160, 130)]);
  assert.deepEqual(vertical.strokes[1].points, [
    { x: 160, y: 200 },
    { x: 160, y: 300 }
  ]);
  assert.equal(
    geometry("parallelChannel", anchors, { style: { study: { showMedian: false } } }).strokes
      .length,
    2
  );
});

test("channel extensions clip to chart edges even when anchors are reversed or vertical", () => {
  assert.deepEqual(clipTrendLine({ x: 80, y: 80 }, { x: 20, y: 20 }, 100, 100, false, true), [
    { x: 20, y: 20 },
    { x: 100, y: 100 }
  ]);
  assert.deepEqual(clipTrendLine({ x: 25, y: 50 }, { x: 25, y: 70 }, 100, 100, true, true), [
    { x: 25, y: 0 },
    { x: 25, y: 100 }
  ]);
  assert.deepEqual(clipTrendLine({ x: -40, y: 20 }, { x: -20, y: 30 }, 100, 100), []);
  assert.deepEqual(clipTrendLine({ x: Infinity, y: 1 }, { x: 20, y: 20 }, 100, 100), []);
  const result = geometry("flatTopBottom", anchors, {
    style: { extendLeft: true, extendRight: true }
  });
  assert.equal(result.strokes[0].points[0].x, 0);
  assert.equal(result.strokes[1].points[1].x, 640);
});

test("four pitchfork constructions have different canonical origins, directions and tines", () => {
  const values = [
    { x: 0, y: 100 },
    { x: 2, y: 140 },
    { x: 4, y: 110 }
  ];
  const normal = pitchforkConstruction("pitchfork", values);
  const schiff = pitchforkConstruction("schiffPitchfork", values);
  const modified = pitchforkConstruction("modifiedSchiffPitchfork", values);
  const inside = pitchforkConstruction("insidePitchfork", values);
  assert.deepEqual(normal.median, [
    { x: 0, y: 100 },
    { x: 3, y: 125 }
  ]);
  assert.deepEqual(schiff.median, [
    { x: 0, y: 120 },
    { x: 3, y: 125 }
  ]);
  assert.deepEqual(modified.median, [
    { x: 1, y: 120 },
    { x: 3, y: 125 }
  ]);
  assert.deepEqual(inside.sides[0], [
    { x: 1, y: 120 },
    { x: 4, y: 110 }
  ]);
  assert.deepEqual(inside.median, [
    { x: 1.5, y: 130 },
    { x: 4.5, y: 120 }
  ]);
  for (const kind of [
    "pitchfork",
    "schiffPitchfork",
    "modifiedSchiffPitchfork",
    "insidePitchfork"
  ]) {
    const output = geometry(kind, anchors, { style: { extendRight: true } });
    assert.equal(output.strokes.length, 3, kind);
    assert.equal(output.fills.length, 1, kind);
    const construction = pitchforkConstruction(kind, values);
    const delta = construction.median[1].x - construction.median[0].x;
    for (const side of construction.sides) near(side[1].x - side[0].x, delta);
  }
  assert.equal(pitchforkConstruction("pitchfork", [values[0], values[0], values[0]]), null);
});

test("fork derived points use logical bars and prices across weekend gaps and logarithmic scales", () => {
  const bars = [
    candle(1000, 10),
    candle(2000, 11),
    candle(9000, 12),
    candle(10000, 13),
    candle(11000, 14)
  ];
  const map = (p) => ({
    x: 80 + logicalForTime(bars, p.timestamp, 1000) * 50,
    y: 400 - Math.log(p.value) * 20
  });
  const result = geometry(
    "modifiedSchiffPitchfork",
    [point(1000, 100), point(9000, 140), point(11000, 110)],
    {
      context: { candles: bars, intervalMs: 1000 },
      project: map
    }
  );
  const median = result.strokes[2].points;
  near(median[0].x, 130);
  near(median[0].y, 400 - Math.log(120) * 20);
});

test("OLS fit uses every actual candle with residual RMS and Pearson correlation", () => {
  const bars = [candle(1000, 10), candle(2000, 13), candle(100000, 12)];
  const stats = regressionStatistics(bars);
  near(stats.intercept, 10 + 2 / 3);
  near(stats.slope, 1);
  near(stats.deviation, Math.sqrt(8 / 9));
  near(stats.correlation, Math.sqrt(3 / 7));
  const flat = regressionStatistics(bars.map((bar) => ({ ...bar, close: 10 })));
  assert.equal(flat.slope, 0);
  assert.equal(flat.deviation, 0);
  assert.equal(flat.correlation, 0);
  assert.equal(regressionStatistics(bars.slice(0, 1)), null);
  assert.equal(regressionStatistics([{ ...bars[0], close: NaN }, bars[1]]), null);
  near(regressionStatistics(bars, "hl2").intercept, stats.intercept);
});

test("regression geometry depends on real source candles rather than anchor prices or visible camera", () => {
  const bars = [
    candle(80, 100),
    candle(120, 115),
    candle(160, 120),
    candle(200, 125),
    candle(240, 140)
  ];
  const values = [point(80, 300), point(240, 50)];
  const context = { candles: bars, intervalMs: 40 };
  const a = geometry("regressionTrend", values, { context });
  const b = geometry(
    "regressionTrend",
    values.map((p) => ({ ...p, value: p.value + 400 })),
    { context }
  );
  assert.deepEqual(a.strokes, b.strokes);
  assert.match(a.labels[0].text, /n=5/);
  const actual = regressionStatistics(bars);
  near(a.strokes[2].points[0].y, 400 - actual.intercept);
  const changedSource = geometry("regressionTrend", values, {
    context,
    style: { study: { source: "open", upperDeviation: 1, lowerDeviation: 3 } }
  });
  near(changedSource.strokes[2].points[0].y, a.strokes[2].points[0].y + 1);
  const translated = geometry("regressionTrend", values, {
    context,
    project: (p) => ({ x: p.timestamp + 20, y: 400 - p.value })
  });
  near(translated.strokes[2].points[0].x, a.strokes[2].points[0].x + 20);
  near(translated.strokes[2].points[0].y, a.strokes[2].points[0].y);
  assert.deepEqual(
    geometry("regressionTrend", [...values].reverse(), { context }).strokes,
    a.strokes
  );
});

test("missing, partial or invalid regression history stays explicit without a false fitted line", () => {
  for (const context of [
    {},
    { candles: [] },
    { candles: [candle(120, 15), candle(160, 16)] },
    { candles: [candle(80, 15), { ...candle(160, 16), close: NaN }] }
  ]) {
    const output = geometry("regressionTrend", anchors.slice(0, 2), { context });
    assert.equal(output.status.kind, "unavailable");
    assert.equal(output.strokes.length, 0);
    assert.equal(output.labels.length, 1);
  }
  assert.equal(geometry("trendLine"), null);
  assert.equal(geometry("infoLine", [point(NaN, 10), point(80, 20)]), null);
  assert.equal(geometry("trendAngle", anchors, { width: Infinity }), null);
  assert.deepEqual(geometry("parallelChannel", anchors.slice(0, 2)).strokes, []);
});
