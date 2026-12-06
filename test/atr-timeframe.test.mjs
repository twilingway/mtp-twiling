import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { calculateAtrTimeframe } = load("model/technical-indicators/atr-timeframe.js");
const { atrWithSmoothing: atr } = load("model/technical-indicators/atr-calculation.js");
const minute = 60_000,
  day = 86_400_000,
  start = Date.UTC(2026, 0, 5);
const bar = (timestamp, open, high, low, close) =>
  Object.freeze({ timestamp, open, high, low, close, volume: 10 });
const sample = Object.freeze([
  bar(start, 10, 12, 9, 11),
  bar(start + minute, 11, 13, 10, 12),
  bar(start + 2 * minute, 12, 15, 11, 14),
  bar(start + 3 * minute, 14, 16, 13, 15),
  bar(start + 4 * minute, 15, 17, 14, 16),
  bar(start + 5 * minute, 16, 20, 15, 19)
]);
const context = Object.freeze({
  chartInterval: "1m",
  exchangeTimeZone: "UTC",
  continuousSession: true,
  lastBarClosed: true
});
const parameters = Object.freeze({
  length: 2,
  smoothing: "RMA",
  timeframe: "2m",
  waitForTimeframeCloses: true
});

test("chart and explicitly equal timeframe retain exact ATR values for all smoothing choices", () => {
  for (const smoothing of ["RMA", "SMA", "EMA", "WMA"])
    for (const timeframe of [undefined, "chart", "1m"]) {
      const actual = calculateAtrTimeframe(
        sample,
        { length: 2, smoothing, timeframe },
        timeframe === "1m" ? { chartInterval: "1m" } : undefined
      );
      assert.equal(actual.status, "available");
      assert.deepEqual(actual.values, atr(sample, 2, smoothing));
    }
});

test("higher fixed interval aggregates exact OHLC then emits only confirmed close slots", () => {
  // Two-minute true ranges are 4,5,6. RMA(2) is null,4.5,5.25.
  const before = JSON.stringify(sample);
  assert.deepEqual(calculateAtrTimeframe(sample, parameters, context), {
    status: "available",
    values: [null, null, null, 4.5, null, 5.25]
  });
  assert.equal(JSON.stringify(sample), before);
  assert.deepEqual(
    calculateAtrTimeframe(sample, parameters, { ...context, lastBarClosed: false }).values,
    [null, null, null, 4.5, null, null]
  );
  assert.deepEqual(
    calculateAtrTimeframe(sample, parameters, { ...context, lastBarClosed: undefined }).values,
    [null, null, null, 4.5, null, null]
  );
});

test("unchecked waiting holds previous historical result and develops only the latest chart bar", () => {
  const params = { ...parameters, waitForTimeframeCloses: false };
  assert.deepEqual(calculateAtrTimeframe(sample, params, context).values, [
    null,
    null,
    null,
    4.5,
    4.5,
    5.25
  ]);
  assert.deepEqual(
    calculateAtrTimeframe(sample.slice(0, 5), params, { ...context, lastBarClosed: false }).values,
    [null, null, null, 4.5, 3.75]
  );
  assert.deepEqual(calculateAtrTimeframe(sample.slice(0, 5), parameters, context).values, [
    null,
    null,
    null,
    4.5,
    null
  ]);
});

test("future extrema never leak into earlier child bars", () => {
  const changed = [...sample.slice(0, 5), bar(start + 5 * minute, 16, 200, 15, 19)];
  for (const waitForTimeframeCloses of [true, false]) {
    const params = { ...parameters, waitForTimeframeCloses };
    const before = calculateAtrTimeframe(sample, params, context).values;
    const after = calculateAtrTimeframe(changed, params, context).values;
    assert.deepEqual(after.slice(0, 5), before.slice(0, 5));
    assert.notEqual(after[5], before[5]);
  }
});

test("missing source candles do not become fabricated HTF OHLC; Wilder state skips null periods", () => {
  // The incomplete middle period is not used. Later complete TR=4 seeds with the earlier TR=4.
  const withGap = [
    ...sample.slice(0, 2),
    sample[3],
    bar(start + 4 * minute, 100, 102, 99, 101),
    bar(start + 5 * minute, 101, 103, 100, 102)
  ];
  assert.deepEqual(calculateAtrTimeframe(withGap, parameters, context).values, [
    null,
    null,
    null,
    null,
    4
  ]);
  // A wholly missing period breaks the unknown preceding-close link, preserving RMA's state.
  const absentPeriod = [
    ...sample.slice(0, 4),
    bar(start + 6 * minute, 100, 102, 99, 101),
    bar(start + 7 * minute, 101, 103, 100, 102)
  ];
  assert.deepEqual(calculateAtrTimeframe(absentPeriod, parameters, context).values, [
    null,
    null,
    null,
    4.5,
    null,
    4.25
  ]);
  const missingPrice = sample.map((item, index) =>
    index === 2 ? { ...item, high: null, low: null, open: null, close: null } : item
  );
  assert.deepEqual(calculateAtrTimeframe(missingPrice, parameters, context).values, [
    null,
    null,
    null,
    null,
    null,
    5
  ]);
});

test("UTC days and Monday-based weeks close at actual calendar boundaries", () => {
  const hours = Array.from({ length: 48 }, (_, index) =>
    bar(start + index * 60 * minute, 10 + index, 12 + index, 9 + index, 11 + index)
  );
  const daily = calculateAtrTimeframe(
    hours,
    { length: 1, smoothing: "RMA", timeframe: "1d" },
    { ...context, chartInterval: "1h" }
  ).values;
  assert.deepEqual(
    daily.filter((value) => value !== null),
    [26, 26]
  );
  assert.equal(daily[23], 26);
  assert.equal(daily[47], 26);
  const days = Array.from({ length: 14 }, (_, index) =>
    bar(start + index * day, 10 + index, 12 + index, 9 + index, 11 + index)
  );
  const weekly = calculateAtrTimeframe(
    days,
    { length: 1, smoothing: "RMA", timeframe: "1w" },
    { ...context, chartInterval: "1d" }
  ).values;
  assert.equal(weekly[6], 9);
  assert.equal(weekly[13], 9);
  assert.equal(weekly.filter((value) => value !== null).length, 2);
  assert.equal(
    calculateAtrTimeframe(
      days.slice(1),
      { length: 1, smoothing: "RMA", timeframe: "1w" },
      {
        ...context,
        chartInterval: "1d"
      }
    ).values[5],
    null,
    "a history beginning midweek cannot fabricate a full opening week"
  );
});

test("calendar months use leap-February and real month lengths instead of thirty days", () => {
  const february = Date.UTC(2024, 1, 1);
  const days = Array.from({ length: 60 }, (_, index) =>
    bar(february + index * day, 10 + index, 12 + index, 9 + index, 10 + index)
  );
  const values = calculateAtrTimeframe(
    days,
    { length: 1, smoothing: "RMA", timeframe: "1M" },
    { ...context, chartInterval: "1d" }
  ).values;
  assert.equal(values[28], 31);
  assert.equal(values[59], 33);
  assert.equal(values.filter((value) => value !== null).length, 2);
  const monthly = Array.from({ length: 6 }, (_, index) =>
    bar(Date.UTC(2024, index, 1), 10 + index, 12 + index, 9 + index, 10 + index)
  );
  assert.deepEqual(
    calculateAtrTimeframe(
      monthly,
      { length: 1, smoothing: "RMA", timeframe: "3M" },
      { ...context, chartInterval: "1M" }
    ).values,
    [null, null, 5, null, null, 5]
  );
});

test("unsupported lower, indivisible, exchange-session and missing contexts fail explicitly even without bars", () => {
  for (const [params, ctx, reason] of [
    [{ ...parameters, timeframe: "1m" }, { ...context, chartInterval: "5m" }, /младшие свечи/],
    [{ ...parameters, timeframe: "3m" }, { ...context, chartInterval: "2m" }, /точно собрать/],
    [{ ...parameters, timeframe: "1M" }, { ...context, chartInterval: "1w" }, /точно собрать/],
    [parameters, { ...context, continuousSession: false }, /границы биржевой сессии/],
    [parameters, { ...context, exchangeTimeZone: "Europe/Moscow" }, /границы биржевой сессии/],
    [parameters, {}, /интервал графика/]
  ]) {
    for (const bars of [[], sample]) {
      const result = calculateAtrTimeframe(bars, params, ctx);
      assert.equal(result.status, "unavailable");
      assert.match(result.reason, reason);
      assert.deepEqual(
        result.values,
        bars.map(() => null)
      );
    }
  }
});

test("misaligned chart data and invalid inputs are rejected without sorting or altering source history", () => {
  const shifted = sample.map((item) => ({ ...item, timestamp: item.timestamp + 1000 }));
  assert.equal(calculateAtrTimeframe(shifted, parameters, context).status, "unavailable");
  assert.throws(
    () => calculateAtrTimeframe([...sample].reverse(), parameters, context),
    /increasing/
  );
  assert.throws(() => calculateAtrTimeframe([], { ...parameters, length: 0 }, context), /length/);
  assert.throws(
    () => calculateAtrTimeframe([], { ...parameters, smoothing: "bad" }, context),
    /smoothing/
  );
  assert.throws(
    () => calculateAtrTimeframe([], { ...parameters, timeframe: "bad" }, context),
    /timeframe/
  );
  assert.throws(
    () => calculateAtrTimeframe([], { ...parameters, waitForTimeframeCloses: "bad" }, context),
    /close policy/
  );
});
