import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { TradingViewAxisTicksCache } = load("model/intervals/tradingview-axis-ticks.ts");
const { marketCalendarAxisDisplay } = load("i18n/market-calendar-axis.ts");
const { projectedCalendarDomain } = load("model/intervals/projected-time.ts");
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const spacings = [6, 8, 10, 12, 14.5, 16, 20, 26.67, 30, 40, 80];
const crypto = { type: "crypto" };
const moex = { realExchange: "REAL_EXCHANGE_MOEX" };
const display = (timeframe, row = crypto, timeZone = "UTC") =>
  marketCalendarAxisDisplay(timeframe, { locale: "en", timeZone }, row);
const continuous = (minutes, days = 4) =>
  Array.from({ length: (days * 1440) / minutes }, (_, index) => ({
    timestamp: Date.UTC(2026, 2, 1) + index * minutes * MINUTE
  }));
function sessionBars() {
  const result = [];
  for (let day = 1; day <= 14; day++) {
    const weekday = new Date(Date.UTC(2026, 2, day)).getUTCDay();
    // Synthetic sessions exercise 18/10-bar day lengths; they are not a trading calendar.
    const weekend = weekday === 0 || weekday === 6;
    for (let hour = weekend ? 10 : 6; hour <= (weekend ? 19 : 23); hour++)
      result.push({ timestamp: Date.UTC(2026, 2, day, hour - 3) });
  }
  return result;
}
function request(data, spacing, axis, from = 0, width = Math.max(800, data.length * spacing)) {
  return {
    revision: 1,
    from,
    to: from + width / spacing,
    width,
    spacing,
    coordinate: (index) => (index - from) * spacing,
    display: axis
  };
}
const realTicks = (ticks, data) =>
  Array.from(ticks).filter(
    (tick) => tick.value >= data[0].timestamp && tick.value <= data.at(-1).timestamp
  );
const clockTicks = (ticks, data) =>
  realTicks(ticks, data).filter((tick) => tick.text.includes(":"));
const signatures = (ticks) => Array.from(ticks, ({ value, text }) => [value, text]);
const dayKey = (parts) => `${parts.year}-${parts.month}-${parts.day}`;
function logicalDayPositions(data, axis) {
  const starts = new Map();
  const positions = new Map();
  data.forEach((point, index) => {
    const key = dayKey(axis.parts(point.timestamp));
    if (!starts.has(key)) starts.set(key, index);
    positions.set(point.timestamp, index - starts.get(key));
  });
  return positions;
}

test("hourly zoom uses one nice clock period without smaller detail between session boundaries", () => {
  const data = sessionBars();
  const original = JSON.stringify(data);
  const axis = display("1h", moex, "Europe/Moscow");
  const expected = [1440, 720, 720, 720, 360, 360, 240, 180, 180, 120, 60];
  const cache = new TradingViewAxisTicksCache();
  const results = new Map();
  const positions = logicalDayPositions(data, axis);
  for (let index = 0; index < spacings.length; index++) {
    const spacing = spacings[index],
      period = expected[index];
    const ticks = cache.get(data, "1h", request(data, spacing, axis));
    const clocks = clockTicks(ticks, data);
    for (const tick of clocks) {
      assert.equal(positions.get(tick.value) % (period / 60), 0, `${spacing}: ${tick.text}`);
      assert.ok(positions.get(tick.value) >= period / 60);
    }
    if (period === 360) {
      assert.ok(clocks.length > 0);
      assert.deepEqual(
        clocks
          .filter((tick) => axis.parts(tick.value).day === 2)
          .map((tick) => axis.parts(tick.value).hour),
        [12, 18]
      );
    }
    const firstByDay = new Map();
    for (const point of data) {
      const date = axis.parts(point.timestamp);
      const key = `${date.year}-${date.month}-${date.day}`;
      if (!firstByDay.has(key)) firstByDay.set(key, point.timestamp);
    }
    for (const tick of realTicks(ticks, data).filter((tick) => !tick.text.includes(":"))) {
      const date = axis.parts(tick.value);
      assert.equal(tick.value, firstByDay.get(`${date.year}-${date.month}-${date.day}`));
    }
    results.set(spacing, signatures(realTicks(ticks, data)));
  }
  assert.deepEqual(results.get(14.5), results.get(16));
  assert.deepEqual(results.get(8), results.get(10));
  assert.deepEqual(results.get(10), results.get(12));
  assert.deepEqual(results.get(26.67), results.get(30));
  for (const spacing of [...spacings].reverse())
    assert.deepEqual(
      signatures(realTicks(cache.get(data, "1h", request(data, spacing, axis)), data)),
      results.get(spacing)
    );
  cache.clear();
  assert.deepEqual(
    signatures(realTicks(cache.get(data, "1h", request(data, 14.5, axis)), data)),
    results.get(14.5)
  );
  assert.equal(JSON.stringify(data), original);
});

test("continuous hourly data has 6h, 12h and 3h clocks in the requested zoom bands", () => {
  const data = continuous(60);
  const axis = display("1h");
  for (const [spacing, hours] of [
    [14.5, [6, 12, 18]],
    [10, [12]],
    [30, [3, 6, 9, 12, 15, 18, 21]]
  ]) {
    const ticks = new TradingViewAxisTicksCache().get(data, "1h", request(data, spacing, axis));
    const clocks = clockTicks(ticks, data).filter((tick) => axis.parts(tick.value).day === 2);
    assert.deepEqual(
      clocks.map((tick) => axis.parts(tick.value).hour),
      hours
    );
  }
});

test("all sub-hour native charts keep an equal clock lattice on a continuous session while zooming and returning", () => {
  const cases = [
    ["1m", 1, [15, 10, 10, 10, 10, 5, 5, 3, 3, 2, 1]],
    ["5m", 5, [120, 60, 60, 60, 30, 30, 20, 15, 15, 10, 5]],
    ["15m", 15, [240, 180, 120, 120, 120, 120, 60, 60, 60, 30, 15]],
    ["30m", 30, [720, 360, 240, 240, 180, 180, 120, 120, 120, 60, 30]]
  ];
  for (const [timeframe, minutes, expectedPeriods] of cases) {
    const data = continuous(minutes);
    const axis = display(timeframe);
    const cache = new TradingViewAxisTicksCache();
    const results = new Map();
    for (let index = 0; index < spacings.length; index++) {
      const spacing = spacings[index],
        period = expectedPeriods[index];
      const ticks = cache.get(data, timeframe, request(data, spacing, axis));
      const clocks = clockTicks(ticks, data).filter((tick) => axis.parts(tick.value).day === 2);
      const observedMinutes = clocks.map(
        (tick) => axis.parts(tick.value).hour * 60 + axis.parts(tick.value).minute
      );
      const expectedMinutes = [];
      for (let minute = period; minute < 1440; minute += period) expectedMinutes.push(minute);
      assert.deepEqual(observedMinutes, expectedMinutes, `${timeframe}, spacing ${spacing}`);
      for (let clock = 1; clock < clocks.length; clock++)
        assert.equal(clocks[clock].value - clocks[clock - 1].value, period * MINUTE);
      results.set(spacing, signatures(realTicks(ticks, data)));
    }
    for (const spacing of [...spacings].reverse())
      assert.deepEqual(
        signatures(realTicks(cache.get(data, timeframe, request(data, spacing, axis)), data)),
        results.get(spacing)
      );
  }
});

test("the chosen nice clock period contains whole native candles", () => {
  for (const [timeframe, minutes, spacing, period] of [
    ["15m", 15, 60, 30],
    ["10m", 10, 60, 20],
    ["2h", 120, 60, 240]
  ]) {
    const data = continuous(minutes);
    const axis = display(timeframe);
    const ticks = new TradingViewAxisTicksCache().get(
      data,
      timeframe,
      request(data, spacing, axis)
    );
    const clocks = clockTicks(ticks, data).filter((tick) => axis.parts(tick.value).day === 2);
    const expected = [];
    for (let minute = period; minute < 1440; minute += period) expected.push(minute);
    assert.deepEqual(
      clocks.map((tick) => axis.parts(tick.value).hour * 60 + axis.parts(tick.value).minute),
      expected,
      timeframe
    );
  }
});

test("market clock alignment stays in Moscow while clock labels follow the viewer", () => {
  const data = sessionBars();
  const moscow = display("1h", moex, "Europe/Moscow");
  const newYork = display("1h", moex, "America/New_York");
  const a = realTicks(
    new TradingViewAxisTicksCache().get(data, "1h", request(data, 14.5, moscow)),
    data
  );
  const b = realTicks(
    new TradingViewAxisTicksCache().get(data, "1h", request(data, 14.5, newYork)),
    data
  );
  assert.deepEqual(
    a.map((tick) => tick.value),
    b.map((tick) => tick.value)
  );
  assert.deepEqual(
    signatures(a.filter((tick) => !tick.text.includes(":"))),
    signatures(b.filter((tick) => !tick.text.includes(":")))
  );
  const clocks = b.filter((tick) => tick.text.includes(":"));
  const positions = logicalDayPositions(data, moscow);
  assert.ok(clocks.length > 0);
  for (const tick of clocks) {
    assert.equal(positions.get(tick.value) % 6, 0);
    assert.equal(tick.text, newYork.clock(tick.value));
    assert.notEqual(tick.text, moscow.clock(tick.value));
  }
});

test("each actual day resets from its first candle, including partial days and missing hours", () => {
  const data = [];
  for (const [day, hours] of [
    [2, [6, 7, 9, 10, 11, 12, 13, 14, 16, 17, 18, 19]],
    [3, [9, 10, 11, 12, 13, 14, 15, 16, 17, 18]]
  ])
    for (const hour of hours) data.push({ timestamp: Date.UTC(2026, 2, day, hour - 3) });
  const axis = display("1h", moex, "Europe/Moscow");
  const cache = new TradingViewAxisTicksCache();
  const ticks = cache.get(data, "1h", request(data, 20, axis));
  const clocks = clockTicks(ticks, data);
  const positions = logicalDayPositions(data, axis);
  assert.ok(clocks.every((tick) => positions.get(tick.value) % 4 === 0));
  assert.deepEqual(
    clocks
      .filter((tick) => axis.parts(tick.value).day === 2)
      .map((tick) => axis.parts(tick.value).hour),
    [11, 16]
  );
  assert.deepEqual(
    clocks
      .filter((tick) => axis.parts(tick.value).day === 3)
      .map((tick) => axis.parts(tick.value).hour),
    [13, 17]
  );

  const partial = Array.from({ length: 60 }, (_, index) => ({
    timestamp: Date.UTC(2026, 2, 1, 10) + index * 60 * MINUTE
  }));
  const utc = display("1h");
  const options = request(partial, 14.5, utc);
  const loaded = new TradingViewAxisTicksCache().get(partial, "1h", options);
  const projected = new TradingViewAxisTicksCache().get(partial.slice(0, 3), "1h", options);
  assert.deepEqual(signatures(projected), signatures(loaded));
  const firstDayClocks = clockTicks(loaded, partial).filter(
    (tick) => utc.parts(tick.value).day === 1
  );
  assert.deepEqual(
    firstDayClocks.map((tick) => utc.parts(tick.value).hour),
    [16]
  );
  const prepended = [{ timestamp: Date.UTC(2026, 2, 1, 9) }, ...partial];
  const changed = cache.get(prepended, "1h", { ...request(prepended, 14.5, utc), revision: 2 });
  assert.deepEqual(
    clockTicks(changed, prepended)
      .filter((tick) => utc.parts(tick.value).day === 1)
      .map((tick) => utc.parts(tick.value).hour),
    [15]
  );
});

test("4h shows only first available ISO-week candles, without midweek month/year/day marks", () => {
  const data = [
    "2025-12-30T07:00:00Z",
    "2025-12-31T07:00:00Z",
    "2026-01-01T07:00:00Z",
    "2026-01-02T07:00:00Z",
    "2026-01-05T07:00:00Z",
    "2026-01-06T07:00:00Z",
    "2026-01-30T07:00:00Z",
    "2026-02-01T07:00:00Z",
    "2026-02-02T07:00:00Z"
  ].map((date) => ({ timestamp: Date.parse(date) }));
  const expected = [data[0].timestamp, data[4].timestamp, data[6].timestamp, data[8].timestamp];
  const snapshots = [];
  for (const timeZone of ["UTC", "Europe/Moscow", "America/New_York"]) {
    const axis = display("4h", moex, timeZone);
    const ticks = realTicks(
      new TradingViewAxisTicksCache().get(data, "4h", request(data, 80, axis)),
      data
    );
    assert.deepEqual(
      ticks.map((tick) => tick.value),
      expected
    );
    assert.ok(ticks.every((tick) => !tick.text.includes(":")));
    snapshots.push(signatures(ticks));
  }
  assert.deepEqual(snapshots[0], snapshots[1]);
  assert.deepEqual(snapshots[1], snapshots[2]);
  const edge = [
    "2026-03-06T07:00:00Z",
    "2026-03-08T20:00:00Z",
    "2026-03-08T21:00:00Z",
    "2026-03-09T07:00:00Z"
  ].map((date) => ({ timestamp: Date.parse(date) }));
  const axis = display("4h", moex, "America/New_York");
  const ticks = realTicks(
    new TradingViewAxisTicksCache().get(edge, "4h", request(edge, 80, axis)),
    edge
  );
  assert.deepEqual(
    ticks.map((tick) => tick.value),
    [edge[0].timestamp, edge[2].timestamp]
  );
});

test("DST day resets use all actual market-date transitions and match lazy projected suffixes", () => {
  for (const start of ["2026-03-07T05:00:00Z", "2026-10-31T04:00:00Z"]) {
    const data = Array.from({ length: 96 }, (_, index) => ({
      timestamp: Date.parse(start) + index * 60 * MINUTE
    }));
    const axis = display("1h", {}, "America/New_York");
    const options = request(data, 14.5, axis);
    const loaded = new TradingViewAxisTicksCache().get(data, "1h", options);
    const future = new TradingViewAxisTicksCache().get(data.slice(0, 3), "1h", options);
    assert.deepEqual(signatures(future), signatures(loaded));
    const positions = logicalDayPositions(data, axis);
    for (const tick of clockTicks(loaded, data)) assert.equal(positions.get(tick.value) % 6, 0);
  }
});

test("within one band pan, reverse pan and clear preserve timestamps without rereads or formatting", () => {
  const values = continuous(5);
  let reads = 0,
    calls = 0;
  const data = values.map((point) => ({
    get timestamp() {
      reads++;
      return point.timestamp;
    }
  }));
  const base = display("5m");
  const counted = Object.fromEntries(
    Object.entries(base).map(([name, callback]) => [
      name,
      (...args) => {
        calls++;
        return callback(...args);
      }
    ])
  );
  const cache = new TradingViewAxisTicksCache();
  const a = cache.get(data, "5m", request(data, 14.5, counted, 200, 800));
  const key = cache.geometryKey;
  reads = 0;
  calls = 0;
  const b = cache.get(data, "5m", request(data, 16, counted, 205, 800));
  assert.equal(cache.geometryKey, key);
  assert.equal(reads, 0);
  assert.equal(calls, 0);
  const overlap = new Set(a.map((tick) => tick.value));
  assert.ok(
    b
      .filter((tick) => tick.coord >= 0 && tick.coord <= 800)
      .every((tick) => overlap.has(tick.value))
  );
  const returned = cache.get(data, "5m", request(data, 14.5, counted, 200, 800));
  assert.deepEqual(signatures(returned), signatures(a));
  assert.equal(reads, 0);
  assert.equal(calls, 0);
  cache.clear();
  assert.deepEqual(
    signatures(cache.get(data, "5m", request(data, 14.5, counted, 200, 800))),
    signatures(a)
  );
});

test("lazy single-step future agrees with loaded dates for sub-hour, hourly and DST windows", () => {
  for (const [timeframe, minutes, spacing] of [
    ["1m", 1, 14.5],
    ["5m", 5, 20],
    ["15m", 15, 60],
    ["30m", 30, 14.5],
    ["1h", 60, 14.5],
    ["4h", 240, 60]
  ]) {
    const data = continuous(minutes, 12);
    const axis = display(timeframe, moex, "America/New_York");
    const from = Math.floor(data.length * 0.6);
    const options = request(data, spacing, axis, from, 800);
    const loaded = new TradingViewAxisTicksCache().get(data, timeframe, options);
    const future = new TradingViewAxisTicksCache().get(data.slice(0, 20), timeframe, options);
    assert.deepEqual(signatures(future), signatures(loaded), timeframe);
  }
});

test("far minute futures stay bounded and exact coordinates receive selected integer indices", () => {
  const data = continuous(1).slice(0, 2);
  const domain = projectedCalendarDomain(data, MINUTE);
  let calls = 0;
  const base = display("1m");
  const counted = {
    ...base,
    parts: (value) => {
      calls++;
      return base.parts(value);
    }
  };
  const cache = new TradingViewAxisTicksCache();
  const from = domain.lastIndex - 500;
  const projected = [];
  const options = {
    ...request(data, 14.5, counted, from, 800),
    exactCoordinates: true,
    coordinate: (index) => {
      projected.push(index);
      return Math.floor((index - from) * 14.5);
    }
  };
  const ticks = cache.get(data, "1m", options);
  assert.ok(ticks.length > 0);
  assert.ok(ticks.every((tick) => tick.value <= domain.end));
  assert.ok(calls < 40_000, `full future scan: ${calls}`);
  assert.ok(projected.every(Number.isInteger));
  calls = 0;
  cache.get(data, "1m", options);
  assert.equal(calls, 0);
  assert.equal(data.length, 2);
});
