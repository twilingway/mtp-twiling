import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { TradingViewAxisTicksCache } = load("model/intervals/tradingview-axis-ticks.ts");
const { marketCalendarAxisDisplay } = load("i18n/market-calendar-axis.ts");
const MINUTE = 60_000;
const crypto = { type: "crypto" };
const moex = { realExchange: "REAL_EXCHANGE_MOEX" };
const spacings = [6, 8, 10, 12, 14.5, 16, 20, 26.67, 30, 40, 80];
// Expected product zoom bands, independent of the production step selector.
const bands = [
  ["1m", 1, [15, 10, 10, 10, 10, 5, 5, 3, 3, 2, 1]],
  ["2m", 2, [30, 20, 20, 20, 20, 10, 10, 10, 10, 10, 2]],
  ["3m", 3, [60, 30, 30, 30, 30, 15, 15, 15, 15, 15, 3]],
  ["5m", 5, [120, 60, 60, 60, 30, 30, 20, 15, 15, 10, 5]],
  ["10m", 10, [180, 120, 120, 120, 60, 60, 60, 30, 30, 20, 10]],
  ["15m", 15, [240, 180, 120, 120, 120, 120, 60, 60, 60, 30, 15]],
  ["30m", 30, [720, 360, 240, 240, 180, 180, 120, 120, 120, 60, 30]],
  ["1h", 60, [1440, 720, 720, 720, 360, 360, 240, 180, 180, 120, 60]],
  ["2h", 120, [2880, 1440, 1440, 1440, 720, 720, 720, 360, 360, 240, 120]]
];
const display = (timeframe, row = crypto, timeZone = "Europe/Moscow") =>
  marketCalendarAxisDisplay(timeframe, { locale: "en", timeZone }, row);
const bars = (start, count, minutes) =>
  Array.from({ length: count }, (_, index) => ({
    timestamp: Date.parse(start) + index * minutes * MINUTE
  }));
const request = (data, axis, spacing, overrides = {}) => ({
  revision: 1,
  from: 0,
  to: data.length,
  width: Math.max(800, data.length * spacing),
  spacing,
  coordinate: (index) => index * spacing,
  display: axis,
  ...overrides
});
const clocks = (ticks, data) =>
  Array.from(ticks).filter(
    (tick) =>
      tick.text.includes(":") &&
      tick.value >= data[0].timestamp &&
      tick.value <= data.at(-1).timestamp
  );
const signature = (ticks) => Array.from(ticks, ({ value, text }) => [value, text]);
function canonical(ticks, axis, period, message) {
  for (const tick of ticks) {
    const date = axis.parts(tick.value);
    assert.equal((date.hour * 60 + date.minute) % period, 0, `${message}: ${tick.text}`);
    assert.equal(tick.value % MINUTE, 0, `${message}: nonzero seconds`);
    assert.equal(tick.text, axis.clock(tick.value), `${message}: relabeled candle`);
  }
}

test("reported 5m, 15m and 30m starts produce whole calendar hours instead of :55/:45/:30", () => {
  for (const [timeframe, minutes, start, spacing, period, required] of [
    ["5m", 5, "2026-03-02T03:55:00Z", 10, 60, [16, 17]],
    ["15m", 15, "2026-03-02T03:45:00Z", 14.5, 120, [16, 18]],
    ["30m", 30, "2026-03-02T03:30:00Z", 14.5, 180, [15, 18]]
  ]) {
    const data = bars(start, Math.ceil(900 / minutes), minutes);
    const original = JSON.stringify(data);
    const snapshots = [];
    for (const zone of ["UTC", "Europe/Moscow", "America/New_York"]) {
      const axis = display(timeframe, moex, zone);
      const selected = clocks(
        new TradingViewAxisTicksCache().get(data, timeframe, request(data, axis, spacing)),
        data
      );
      canonical(selected, axis, period, `${timeframe}/${zone}`);
      for (const hour of required)
        assert.ok(
          selected.some((tick) => axis.parts(tick.value).hour === hour),
          `${timeframe}/${hour}`
        );
      snapshots.push(selected.map((tick) => tick.value));
    }
    assert.deepEqual(snapshots[0], snapshots[1]);
    assert.deepEqual(snapshots[1], snapshots[2]);
    assert.equal(JSON.stringify(data), original);
  }
});

test("every native intraday zoom keeps its calendar phase with partial first history and prepend", () => {
  for (const [timeframe, minutes, periods] of bands)
    for (const [row, start] of [
      [crypto, "2026-03-02T06:55:00Z"],
      [moex, "2026-03-02T03:55:00Z"]
    ]) {
      const data = bars(start, Math.ceil((3 * 1440) / minutes), minutes);
      const prepended = [{ timestamp: data[0].timestamp - minutes * MINUTE }, ...data];
      const axis = display(timeframe, row, "America/New_York");
      const cache = new TradingViewAxisTicksCache();
      for (let index = 0; index < spacings.length; index++) {
        const spacing = spacings[index],
          period = periods[index];
        const original = cache.get(data, timeframe, request(data, axis, spacing));
        const selected = clocks(original, data);
        canonical(selected, axis, period, `${timeframe}/${spacing}`);
        if (period < 1440) assert.ok(selected.length > 0, `${timeframe}/${spacing}: empty clocks`);
        const changed = cache.get(
          prepended,
          timeframe,
          request(prepended, axis, spacing, { revision: 2 })
        );
        canonical(clocks(changed, prepended), axis, period, `${timeframe}/${spacing}/prepend`);
        assert.ok(Array.from(changed).every((tick) => tick.value >= prepended[0].timestamp));
      }
    }
});

test("a missing whole-hour slot is skipped instead of moving its clock to the next candle", () => {
  const missing = Date.parse("2026-03-02T14:00:00Z"); // 17:00 Moscow.
  const data = bars("2026-03-02T03:55:00Z", 170, 5).filter((point) => point.timestamp !== missing);
  const axis = display("5m", moex);
  const selected = clocks(
    new TradingViewAxisTicksCache().get(data, "5m", request(data, axis, 10)),
    data
  );
  canonical(selected, axis, 60, "missing 17:00");
  assert.ok(!selected.some((tick) => tick.value === missing));
  assert.ok(!selected.some((tick) => tick.value === missing + 5 * MINUTE));
  assert.ok(selected.some((tick) => tick.value === Date.parse("2026-03-02T15:00:00Z")));
});

test("virtual 08:00 lies between actual Moscow 07:00/09:00 and exact projection calls only integer slots", () => {
  const data = Object.freeze(
    bars("2026-03-01T22:00:00Z", 14, 120).map((point, index) =>
      Object.freeze({
        ...point,
        open: 100 + index,
        high: 102 + index,
        low: 99 + index,
        close: 101 + index
      })
    )
  );
  const before = JSON.stringify(data);
  const axis = display("2h", moex);
  const value = Date.parse("2026-03-02T05:00:00Z");
  const affine = new TradingViewAxisTicksCache().get(data, "2h", request(data, axis, 60));
  assert.equal(affine.find((tick) => tick.value === value)?.coord, 3.5 * 60);
  const called = [];
  const nativeX = (index) => Math.floor(index * 60.37 + 0.2);
  const exact = new TradingViewAxisTicksCache().get(
    data,
    "2h",
    request(data, axis, 60, {
      exactCoordinates: true,
      coordinate: (index) => {
        called.push(index);
        return nativeX(index);
      }
    })
  );
  const virtual = exact.find((tick) => tick.value === value);
  assert.ok(virtual);
  assert.equal(virtual.text, "08:00");
  assert.equal(virtual.coord, (nativeX(3) + nativeX(4)) / 2);
  assert.ok(called.length > 0 && called.every(Number.isInteger));
  assert.ok(!data.some((point) => point.timestamp === value));
  assert.equal(JSON.stringify(data), before);
});

test("overnight gaps have no virtual clocks, while an exact right endpoint remains eligible", () => {
  const data = [
    "2026-03-02T04:00:00Z",
    "2026-03-02T06:00:00Z",
    "2026-03-02T08:00:00Z",
    "2026-03-02T10:00:00Z",
    "2026-03-02T12:00:00Z",
    "2026-03-02T14:00:00Z",
    "2026-03-02T16:00:00Z",
    "2026-03-02T18:00:00Z",
    "2026-03-02T20:00:00Z",
    "2026-03-03T04:00:00Z",
    "2026-03-03T06:00:00Z",
    "2026-03-03T09:00:00Z",
    "2026-03-03T11:00:00Z",
    "2026-03-03T13:00:00Z"
  ].map((value) => ({ timestamp: Date.parse(value) }));
  const axis = display("2h", moex);
  const selected = clocks(
    new TradingViewAxisTicksCache().get(data, "2h", request(data, axis, 80)),
    data
  );
  canonical(selected, axis, 120, "overnight");
  assert.ok(
    !selected.some((tick) => tick.value > data[8].timestamp && tick.value < data[9].timestamp)
  );
  assert.ok(selected.some((tick) => tick.value === Date.parse("2026-03-03T09:00:00Z")));
});

test("source seconds never leak into canonical clocks and projected arithmetic suffix matches loaded history", () => {
  for (const [timeframe, minutes, start, spacing, period] of [
    ["5m", 5, "2026-03-02T03:55:30Z", 10, 60],
    ["2h", 120, "2026-03-01T22:00:00Z", 60, 240]
  ]) {
    const data = bars(start, Math.ceil((6 * 1440) / minutes), minutes);
    const axis = display(timeframe, moex);
    const options = request(data, axis, spacing);
    const loaded = new TradingViewAxisTicksCache().get(data, timeframe, options);
    const projected = new TradingViewAxisTicksCache().get(data.slice(0, 3), timeframe, options);
    assert.deepEqual(signature(projected), signature(loaded), timeframe);
    const selected = clocks(loaded, data);
    assert.ok(selected.length > 0);
    canonical(selected, axis, period, timeframe);
  }
});

test("unknown-market DST skips nonexistent 02:00 and preserves both distinct fall 01:00 epochs", () => {
  const axis = display("1h", {}, "America/New_York");
  const spring = bars("2026-03-08T05:00:00Z", 8, 60);
  const springTicks = clocks(
    new TradingViewAxisTicksCache().get(spring, "1h", request(spring, axis, 80)),
    spring
  );
  canonical(springTicks, axis, 60, "spring");
  assert.ok(springTicks.some((tick) => tick.text === "01:00"));
  assert.ok(springTicks.some((tick) => tick.text === "03:00"));
  assert.ok(!springTicks.some((tick) => tick.text === "02:00"));
  const fall = bars("2026-11-01T04:00:00Z", 8, 60);
  const fallTicks = clocks(
    new TradingViewAxisTicksCache().get(fall, "1h", request(fall, axis, 80)),
    fall
  );
  assert.deepEqual(
    fallTicks.filter((tick) => tick.text === "01:00").map((tick) => tick.value),
    [Date.parse("2026-11-01T05:00:00Z"), Date.parse("2026-11-01T06:00:00Z")]
  );
  assert.equal(new Set(fallTicks.map((tick) => tick.value)).size, fallTicks.length);
});

test("unknown-market quarter-hour timezone uses calendar-zero minute boundaries between native candles", () => {
  const data = bars("2026-03-03T00:00:00Z", 180, 2);
  const axis = display("2m", {}, "Asia/Kathmandu");
  const selected = clocks(
    new TradingViewAxisTicksCache().get(data, "2m", request(data, axis, 80)),
    data
  );
  canonical(selected, axis, 2, "Kathmandu");
  assert.ok(
    selected.some(
      (tick) => tick.value === Date.parse("2026-03-03T00:15:00Z") && tick.text === "06:00"
    )
  );
  assert.ok(!selected.some((tick) => tick.text === "06:01"));
});
