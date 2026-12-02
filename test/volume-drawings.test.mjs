import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader({ "i18n/messages.ts": { t: (value) => value } });
const { calculateAnchoredVwap, calculateVolumeProfile, MAX_VOLUME_CANDLES } = load(
  "model/drawing-volume-calculations.ts"
);
const { drawingVolumeGeometry } = load("model/drawing-volume-geometry.ts");
const { studyLabels } = load("model/drawing-study-paint.ts");
const candle = (timestamp, low, high, volume, rising = true) => ({
  timestamp,
  low,
  high,
  volume,
  open: rising ? low : high,
  close: rising ? high : low
});
const close = (actual, expected) =>
  assert.ok(
    Math.abs(actual - expected) < Math.max(1, Math.abs(expected)) * 1e-10,
    `${actual} != ${expected}`
  );
const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
const style = { color: "#f4df30", labels: true };
function geometry(
  name,
  candles,
  settings = {},
  context = {},
  project = ({ timestamp, value }) => ({ x: timestamp, y: 200 - value })
) {
  const points =
    name === "fixedRangeVolumeProfile"
      ? [
          { timestamp: 0, value: 10 },
          { timestamp: 10, value: 20 }
        ]
      : [{ timestamp: 0, value: 10 }];
  return drawingVolumeGeometry({
    drawing: { name, points, settings: { study: settings } },
    points: points.map(project),
    project,
    width: 640,
    height: 480,
    style,
    context: { candles, intervalMs: 10, timeframe: "10m", ...context }
  });
}

test("AVWAP uses anchored HLC3 and actual volume, carrying zero-volume bars without invented weights", () => {
  const data = [candle(0, 0, 6, 100), candle(10, 6, 12, 300), candle(20, 90, 100, 0)];
  const result = calculateAnchoredVwap(data, { from: 0 });
  assert.equal(result.status, "ready");
  assert.equal(result.totalVolume, 400);
  close(result.points[0].value, 4);
  close(result.points[1].value, 8.5);
  close(result.points[2].value, 8.5);
  close(calculateAnchoredVwap(data, { from: 10 }, "close").points[0].value, 12);
  assert.equal(calculateAnchoredVwap(data, { from: -10 }).status, "partial");
});

test("profile range overlap conserves total and directional volume, including flat candles", () => {
  const data = [candle(0, 0, 10, 100), candle(10, 2, 8, 60, false), candle(20, 10, 10, 40)];
  const result = calculateVolumeProfile(data, { from: 0, rows: 5, valueAreaPercent: 70 });
  assert.equal(result.status, "ready");
  assert.equal(result.provenance, "ohlcv-uniform");
  close(sum(result.rows, "volume"), 200);
  close(sum(result.rows, "upVolume"), 100);
  close(sum(result.rows, "downVolume"), 100);
  assert.deepEqual(
    result.rows.map((row) => Math.round(row.volume)),
    [20, 40, 40, 40, 60]
  );
  close(result.poc, 9);
  close(result.val, 4);
  close(result.vah, 10);
  close(result.valueAreaVolume, 140);
});

test("POC ties choose lower row, VA expansion stops before exceeding target and selects upper equal neighbor", () => {
  const data = [candle(0, 0.5, 0.5, 20), candle(1, 1.5, 1.5, 60), candle(2, 2.5, 2.5, 20)];
  const seventy = calculateVolumeProfile(data, { from: 0, rows: 3, priceStep: 1 });
  close(seventy.poc, 1.5);
  close(seventy.valueAreaVolume, 60);
  const eighty = calculateVolumeProfile(data, {
    from: 0,
    rows: 3,
    priceStep: 1,
    valueAreaPercent: 80
  });
  close(eighty.val, 1);
  close(eighty.vah, 3);
  const tied = calculateVolumeProfile([candle(0, 0.5, 0.5, 10), candle(1, 1.5, 1.5, 10)], {
    from: 0,
    rows: 2,
    priceStep: 1,
    valueAreaPercent: 100
  });
  close(tied.poc, 0.5);
  close(tied.valueAreaVolume, 20);
});

test("invalid or unavailable volume never produces a profile or fabricated VWAP", () => {
  for (const data of [[], [candle(0, 1, 2, 0)], [candle(0, 1, 2, NaN)], [candle(0, 1, 2, -1)]]) {
    const vwap = calculateAnchoredVwap(data, { from: 0 });
    const profile = calculateVolumeProfile(data, { from: 0 });
    assert.equal(vwap.status, "unavailable");
    assert.equal(profile.status, "unavailable");
    assert.deepEqual(vwap.points, []);
    assert.deepEqual(profile.rows, []);
  }
  assert.equal(calculateVolumeProfile([candle(10, 1, 2, 10)], { from: 0 }).status, "partial");
  const huge = Array.from({ length: MAX_VOLUME_CANDLES + 1 }, (_, index) => candle(index, 1, 2, 1));
  assert.equal(calculateVolumeProfile(huge, { from: 0 }).reason, "limit");
});

test("tick-aligned and floating rows remain bounded and conserve irregular fractional volumes", () => {
  const data = Array.from({ length: 137 }, (_, index) =>
    candle(index, 10 + index / 107, 12 + index / 91, index / 3 + 0.01, index % 2 === 0)
  );
  for (const priceStep of [undefined, 0.01, 0.25, 10]) {
    const result = calculateVolumeProfile(data, { from: 0, rows: 10000, priceStep });
    assert.ok(result.rows.length <= 200);
    assert.ok(result.rows.every((row) => row.high > row.low && row.volume >= 0));
    close(
      sum(result.rows, "volume"),
      data.reduce((total, bar) => total + bar.volume, 0)
    );
  }
});

test("finer profile includes the complete final chart bar, and always discloses candle approximation", () => {
  const chart = [candle(0, 1, 5, 1000), candle(10, 1, 5, 1000)];
  const finer = Array.from({ length: 20 }, (_, timestamp) => candle(timestamp, 1, 5, 1));
  const fine = geometry(
    "fixedRangeVolumeProfile",
    chart,
    { profileRows: 4 },
    {
      profileCandles: finer,
      profileIntervalMs: 1,
      profileTimeframe: "1m",
      profileStatus: "ready"
    }
  );
  assert.ok(fine.fills.length > 0);
  assert.ok(fine.labels.some((label) => label.text.includes("Оценка OHLCV · 1m")));
  assert.ok(fine.labels.some((label) => label.required && label.text.includes("Оценка OHLCV")));
  assert.ok(
    studyLabels(fine, { ...style, labels: false }).some((label) =>
      label.text.includes("Оценка OHLCV")
    )
  );
  assert.equal(fine.status, undefined);
  const fallback = geometry(
    "anchoredVolumeProfile",
    chart,
    { profileMode: "delta" },
    { profileStatus: "unavailable" }
  );
  assert.ok(
    fallback.labels.some((label) => label.text.replaceAll("\n", " ").includes("не bid/ask"))
  );
  assert.equal(fallback.status.kind, "partial");
  assert.match(fallback.status.text, /Младшие свечи/);
});

test("AVP stays at viewport edge while projected price coordinates follow camera; fixed profiles and VWAP reproject", () => {
  const data = [candle(0, 10, 20, 10), candle(10, 15, 25, 20)];
  const ordinary = geometry("anchoredVolumeProfile", data);
  const moved = geometry("anchoredVolumeProfile", data, {}, {}, ({ timestamp, value }) => ({
    x: timestamp + 100,
    y: 300 - value
  }));
  assert.equal(ordinary.fills[0].points[0].x, moved.fills[0].points[0].x);
  close(moved.fills[0].points[0].y - ordinary.fills[0].points[0].y, 100);
  const fixed = geometry("fixedRangeVolumeProfile", data);
  const shifted = geometry("fixedRangeVolumeProfile", data, {}, {}, ({ timestamp, value }) => ({
    x: timestamp + 100,
    y: 200 - value
  }));
  close(shifted.fills[0].points[0].x - fixed.fills[0].points[0].x, 100);
  const vwap = geometry("anchoredVwap", data);
  const vwapMoved = geometry("anchoredVwap", data, {}, {}, ({ timestamp, value }) => ({
    x: timestamp + 20,
    y: 200 - value
  }));
  close(vwapMoved.strokes[0].points[0].x - vwap.strokes[0].points[0].x, 20);
});

test("live volume changes invalidate arithmetic cache; loading and zero volume remain explicit", () => {
  const data = [candle(0, 1, 2, 10), candle(10, 2, 3, 10)];
  const before = geometry("anchoredVwap", data).strokes[0].points.at(-1).y;
  data[1].volume = 100;
  assert.notEqual(geometry("anchoredVwap", data).strokes[0].points.at(-1).y, before);
  assert.equal(
    geometry("anchoredVolumeProfile", data, {}, { profileStatus: "loading" }).status.kind,
    "loading"
  );
  const unavailable = geometry("anchoredVolumeProfile", [candle(0, 1, 2, 0)]);
  assert.equal(unavailable.status.kind, "unavailable");
  assert.deepEqual(unavailable.fills, []);
  assert.ok(unavailable.labels[0].text.includes("Нет доступного объёма"));
});

test("monthly chart endpoints include their entire calendar month rather than a fixed duration", () => {
  const january = Date.UTC(2026, 0, 1),
    february = Date.UTC(2026, 1, 1),
    march = Date.UTC(2026, 2, 1);
  const points = [
    { timestamp: january, value: 1 },
    { timestamp: february, value: 2 }
  ];
  const project = ({ timestamp, value }) => ({
    x: (timestamp - january) / 86400000,
    y: 100 - value
  });
  const input = {
    drawing: { name: "fixedRangeVolumeProfile", points },
    points: points.map(project),
    project,
    width: 640,
    height: 480,
    style,
    context: {
      candles: [candle(january, 1, 2, 100), candle(february, 1, 2, 100)],
      intervalMs: null,
      timeframe: "1M"
    }
  };
  assert.equal(drawingVolumeGeometry(input).status, undefined);
  input.context.profileCandles = [
    candle(january, 1, 2, 1),
    candle(february, 1, 2, 1),
    candle(march - 86400000, 1, 2, 1)
  ];
  input.context.profileIntervalMs = 86400000;
  input.context.profileTimeframe = "1d";
  assert.equal(drawingVolumeGeometry(input).status, undefined);
});

const minute = 60_000;
const hour = 60 * minute;
function currentHourProfile({ confirmed = false, profileStatus = "ready", source } = {}) {
  return geometry(
    "anchoredVolumeProfile",
    [
      { ...candle(0, 1, 2, 100), confirmed: true },
      { ...candle(hour, 1, 2, 100), ...(confirmed !== undefined && { confirmed }) }
    ],
    {},
    {
      intervalMs: hour,
      timeframe: "1h",
      profileIntervalMs: minute,
      profileTimeframe: "1m",
      profileStatus,
      profileCandles:
        source ?? Array.from({ length: 66 }, (_, index) => candle(index * minute, 1, 2, 1))
    }
  );
}

test("a ready finer profile on an explicitly open H1 bar does not call its future suffix missing history", () => {
  const result = currentHourProfile();
  assert.equal(result.status, undefined);
  assert.ok(result.fills.length > 0);
  assert.ok(result.labels.some((label) => label.text.includes("Оценка OHLCV · 1m")));
});

test("a closed or unconfirmed-unknown H1 bar retains the warning for missing historical suffix", () => {
  assert.equal(currentHourProfile({ confirmed: true }).status.kind, "partial");
  const unknown = [candle(0, 1, 2, 100), candle(hour, 1, 2, 100)];
  const result = geometry(
    "anchoredVolumeProfile",
    unknown,
    {},
    {
      intervalMs: hour,
      timeframe: "1h",
      profileIntervalMs: minute,
      profileTimeframe: "1m",
      profileStatus: "ready",
      profileCandles: Array.from({ length: 66 }, (_, index) => candle(index * minute, 1, 2, 1))
    }
  );
  assert.equal(result.status.kind, "partial");
});

test("explicit partial finer coverage and a missing prefix remain partial on an open H1 bar", () => {
  assert.equal(currentHourProfile({ profileStatus: "partial" }).status.kind, "partial");
  const source = Array.from({ length: 65 }, (_, index) => candle((index + 1) * minute, 1, 2, 1));
  assert.equal(currentHourProfile({ source }).status.kind, "partial");
});

test("finer observations that end before the open H1 bar cannot satisfy its coverage", () => {
  const source = Array.from({ length: 60 }, (_, index) => candle(index * minute, 1, 2, 1));
  assert.equal(currentHourProfile({ source }).status.kind, "partial");
});

test("ready daily observations on an explicitly open calendar month exclude only its future suffix", () => {
  const january = Date.UTC(2026, 0, 1),
    february = Date.UTC(2026, 1, 1),
    day = 86_400_000;
  const source = Array.from({ length: 41 }, (_, index) => candle(january + index * day, 1, 2, 1));
  const anchor = { timestamp: january, value: 1 };
  const project = ({ timestamp, value }) => ({ x: (timestamp - january) / day, y: 100 - value });
  const input = {
    drawing: { name: "anchoredVolumeProfile", points: [anchor] },
    points: [project(anchor)],
    project,
    width: 640,
    height: 480,
    style,
    context: {
      candles: [candle(january, 1, 2, 100), { ...candle(february, 1, 2, 100), confirmed: false }],
      timeframe: "1M",
      intervalMs: null,
      profileStatus: "ready",
      profileCandles: source,
      profileTimeframe: "1d",
      profileIntervalMs: day
    }
  };
  assert.equal(drawingVolumeGeometry(input).status, undefined);
  input.context.candles[1].confirmed = true;
  assert.equal(drawingVolumeGeometry(input).status.kind, "partial");
});
