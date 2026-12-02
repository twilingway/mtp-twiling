import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { drawingPlanningGeometry, drawingPositionMetrics, drawingForecastStatus } = load(
  "model/drawing-planning-geometry.ts"
);
const { drawingRangeMetrics, studyDuration } = load("model/drawing-range-geometry.ts");
const point = (timestamp, value) => ({ timestamp, value });
const project = ({ timestamp, value }) => ({ x: timestamp, y: 200 - value });
const bar = (timestamp, high = 105, low = 95, volume = 10) => ({
  timestamp,
  open: 100,
  close: 100,
  high,
  low,
  volume,
  confirmed: true
});
const geometry = (name, points, study = {}, context = {}) =>
  drawingPlanningGeometry({
    drawing: { name, points, settings: { study } },
    points: points.map(project),
    project,
    width: 640,
    height: 480,
    style: { labels: true, fill: true },
    context
  });

test("positions retain directional reward/risk and calculate explicit planning units", () => {
  const settings = { riskAmount: 100, pointValue: 2, lotSize: 10 };
  const long = drawingPositionMetrics("longPosition", 100, 120, 90, settings);
  assert.deepEqual(long, {
    reward: 20,
    risk: 10,
    ratio: 2,
    quantity: 0.5,
    profit: 200,
    loss: -100,
    valid: true
  });
  assert.deepEqual(drawingPositionMetrics("shortPosition", 100, 80, 110, settings), long);
  assert.equal(drawingPositionMetrics("longPosition", 100, 120, 90).profit, null);
  assert.equal(drawingPositionMetrics("longPosition", 100, 120, 90, { quantity: 3 }).quantity, 3);
  assert.equal(drawingPositionMetrics("longPosition", 100, 120, 90, { quantity: 3 }).profit, null);
  assert.equal(
    drawingPositionMetrics("longPosition", 100, 120, 90, { ...settings, quantity: 2 }).profit,
    800
  );
});

test("zero risk, reversed position levels and extreme units never produce infinite metrics", () => {
  for (const [direction, target, stop] of [
    ["longPosition", 120, 100],
    ["longPosition", 90, 110],
    ["shortPosition", 110, 90]
  ]) {
    const stats = drawingPositionMetrics(direction, 100, target, stop, {
      quantity: 10,
      riskAmount: 100,
      pointValue: 1,
      lotSize: 1
    });
    assert.equal(stats.valid, false);
    for (const field of ["ratio", "quantity", "profit", "loss"]) assert.equal(stats[field], null);
  }
  const stats = drawingPositionMetrics("longPosition", 100, 120, 90, {
    quantity: 1e308,
    pointValue: 1e308,
    lotSize: 1e308
  });
  assert.equal(stats.profit, null);
  assert.equal(stats.loss, null);
});

test("long and short drawings have independent profit/stop zones and visible invalid-risk status", () => {
  for (const [name, target, stop] of [
    ["longPosition", 120, 90],
    ["shortPosition", 80, 110]
  ]) {
    const result = geometry(name, [point(10, 100), point(90, target), point(50, stop)]);
    assert.equal(result.fills.length, 2);
    assert.notEqual(result.fills[0].color, result.fills[1].color);
    assert.equal(result.status, undefined);
    assert.ok(result.labels.some((label) => label.text.includes("R:R 2")));
    assert.equal(result.bounds.left, 10);
    assert.equal(result.bounds.right, 90);
  }
  assert.equal(
    geometry("longPosition", [point(10, 100), point(90, 120), point(50, 100)]).status.kind,
    "unavailable"
  );
});

test("range measurements separate calendar duration from chart logical bars across a session gap", () => {
  const context = {
    candles: [bar(0), bar(60_000), bar(3 * 86400_000, 105, 95, 25)],
    intervalMs: 60_000,
    priceStep: 0.5
  };
  const result = drawingRangeMetrics(point(0, 100), point(3 * 86400_000, 110), context);
  assert.equal(result.price, 10);
  assert.equal(result.percent, 10);
  assert.equal(result.ticks, 20);
  assert.equal(result.bars, 2);
  assert.equal(result.elapsedMs, 3 * 86400_000);
  assert.equal(result.volume, 45);
  assert.equal(result.partial, false);
  assert.equal(studyDuration(result.elapsedMs), "3 д");
  const reversed = drawingRangeMetrics(point(3 * 86400_000, 110), point(0, 100), context);
  assert.equal(reversed.price, -10);
  assert.equal(reversed.bars, 2);
});

test("missing history, zero reference prices and unknown tick size preserve unavailable values", () => {
  const result = drawingRangeMetrics(point(0, 0), point(60_000, 10));
  assert.equal(result.percent, null);
  assert.equal(result.ticks, null);
  assert.equal(result.bars, null);
  assert.equal(result.volume, null);
  assert.equal(result.partial, true);
  for (const name of ["priceRange", "dateRange", "dateAndPriceRange"]) {
    const result = geometry(name, [point(10, 100), point(90, 120)]);
    assert.ok(result.lines.length > 0);
    assert.ok(result.labels.length > 0);
    if (name !== "priceRange") assert.equal(result.status.kind, "partial");
  }
});

test("forecasts evaluate manually specified targets from observed completed time ranges only", () => {
  const source = point(0, 100),
    target = point(120_000, 110);
  const context = {
    candles: [bar(0), bar(60_000, 115), bar(120_000)],
    intervalMs: 60_000,
    historyComplete: true
  };
  assert.equal(drawingForecastStatus(source, target, context), "achieved");
  assert.equal(
    drawingForecastStatus(source, point(120_000, 90), {
      ...context,
      candles: [bar(0), bar(60_000, 105, 85)]
    }),
    "achieved"
  );
  assert.equal(
    drawingForecastStatus(source, target, { ...context, candles: [bar(0), bar(60_000)] }),
    "missed"
  );
  assert.equal(
    drawingForecastStatus(source, target, {
      ...context,
      historyComplete: false,
      candles: [bar(0), bar(60_000)]
    }),
    "missed",
    "primary loaded window is sufficient without complete all-history backfill"
  );
  assert.equal(drawingForecastStatus(source, target, { ...context, candles: [bar(0)] }), "pending");
  assert.equal(
    drawingForecastStatus(source, target, { ...context, candles: [bar(60_000)] }),
    "partial"
  );
  assert.equal(drawingForecastStatus(source, point(30_000, 110), context), "partial");
  assert.equal(drawingForecastStatus(source, point(0, 110), context), "invalid");
  // A spike after the deadline must not retroactively meet the forecast.
  assert.equal(
    drawingForecastStatus(source, target, {
      ...context,
      candles: [bar(0), bar(60_000), bar(120_000, 150)]
    }),
    "missed"
  );
  assert.equal(
    drawingForecastStatus(source, target, {
      ...context,
      candles: [bar(0), bar(60_000), { ...bar(120_000), confirmed: false }]
    }),
    "missed"
  );
  assert.equal(
    drawingForecastStatus(source, target, {
      ...context,
      candles: [bar(0), { ...bar(60_000), confirmed: undefined }]
    }),
    "pending"
  );
  assert.ok(
    geometry("forecast", [source, target], {}, context).labels.some((label) =>
      label.text.includes("достигнута")
    )
  );
});

test("sector geometry has an actual curved arc and reprojects with its chart anchors", () => {
  const anchors = [point(10, 100), point(110, 100), point(80, 170)];
  const result = geometry("projection", anchors);
  const contour = result.strokes[0].points;
  assert.ok(contour.length > 10);
  const origin = contour[0];
  for (const p of contour.slice(1))
    assert.ok(Math.abs(Math.hypot(p.x - origin.x, p.y - origin.y) - 100) < 1e-8);
  assert.equal(result.fills.length, 1);
  const moved = geometry(
    "projection",
    anchors.map((p) => point(p.timestamp + 30, p.value + 20))
  );
  assert.equal(moved.strokes[0].points[0].x - origin.x, 30);
  assert.equal(moved.strokes[0].points[0].y - origin.y, -20);
  assert.equal(
    drawingPlanningGeometry({
      drawing: { name: "projection", points: anchors },
      points: [{ x: NaN, y: 1 }],
      project,
      width: 640,
      height: 480,
      style: {},
      context: {}
    }),
    null
  );
});

test("monthly forecast boundaries use calendar months rather than treating OHLC as instantaneous", () => {
  const january = Date.UTC(2026, 0, 1),
    february = Date.UTC(2026, 1, 1);
  const context = {
    candles: [bar(january, 115), bar(february)],
    intervalMs: null,
    timeframe: "1M",
    historyComplete: false
  };
  assert.equal(
    drawingForecastStatus(point(january, 100), point(Date.UTC(2026, 0, 15), 110), context),
    "partial"
  );
  assert.equal(
    drawingForecastStatus(point(january, 100), point(february, 110), context),
    "achieved"
  );
  assert.equal(
    drawingForecastStatus(point(january, 100), point(Date.UTC(2026, 0, 15), 110), {
      ...context,
      timeframe: undefined
    }),
    "partial"
  );
});

test("immutable candle snapshots cache statistics across pans and refreshed snapshots invalidate them", () => {
  const a = point(0, 100),
    b = point(60_000, 110);
  const context = { candles: [bar(0), bar(60_000)], intervalMs: 60_000 };
  assert.equal(drawingRangeMetrics(a, b, context), drawingRangeMetrics(a, b, context));
  const changed = { ...context, candles: [...context.candles, bar(120_000)] };
  assert.notEqual(drawingRangeMetrics(a, b, context), drawingRangeMetrics(a, b, changed));
  assert.equal(drawingForecastStatus(a, b, context), "missed");
  assert.equal(
    drawingForecastStatus(a, b, { ...context, candles: [bar(0, 115), bar(60_000)] }),
    "achieved"
  );
  const result = geometry(
    "longPosition",
    [point(10, 100), point(90, 120), point(50, 90)],
    {},
    { formatPrice: (value) => `P${value}` }
  );
  assert.ok(result.labels.some((label) => label.text.includes("Вход: P100")));
});
