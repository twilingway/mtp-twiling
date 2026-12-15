import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { dailyCalendarStep } = load("model/intervals/daily-calendar-step.ts");
const { TradingViewAxisTicksCache } = load("model/intervals/tradingview-axis-ticks.ts");
const { calendarAxisDisplay } = load("i18n/calendar-axis.ts");
const { projectedCalendarDomain } = load("model/intervals/projected-time.ts");
const DAY = 86_400_000;
const display = () => calendarAxisDisplay("1d", { locale: "en", timeZone: "Europe/Moscow" });
const date = (value) => new Date(value).toISOString().slice(0, 10);
const monthKey = (value) => {
  const instant = new Date(value);
  return instant.getUTCFullYear() * 12 + instant.getUTCMonth();
};
function daily(start, end, weekdays = false) {
  const result = [];
  for (let timestamp = Date.parse(start); timestamp <= Date.parse(end); timestamp += DAY) {
    const instant = new Date(timestamp);
    if (weekdays && (instant.getUTCDay() === 0 || instant.getUTCDay() === 6)) continue;
    // A deliberately shortened January exercises spacing below the usual 80px target.
    if (weekdays && instant.getUTCMonth() === 0 && instant.getUTCDate() <= 7) continue;
    result.push({ timestamp });
  }
  return result;
}
const options = (data, axis, spacing = 2, overrides = {}) => ({
  revision: 1,
  display: axis,
  from: 0,
  to: data.length,
  width: Math.max(800, data.length * spacing),
  spacing,
  coordinate: (index) => index * spacing,
  ...overrides
});
const get = (data, axis, spacing, overrides = {}, cache = new TradingViewAxisTicksCache()) =>
  cache.get(data, "1d", options(data, axis, spacing, overrides));
const real = (ticks, data) =>
  Array.from(ticks).filter((tick) => tick.value <= data.at(-1).timestamp);
const signatures = (ticks) => Array.from(ticks, ({ value, text }) => [value, text]);

test("daily density chooses one calendar period from spacing and relative font size", () => {
  for (const [spacing, fontSize, months] of [
    [8, 11, 1],
    [4, 11, 1],
    [3.9, 11, 3],
    [2, 11, 3],
    [1, 11, 6],
    [0.5, 11, 12],
    [0.25, 11, 24],
    [0.1, 11, 60],
    [0.05, 11, 120],
    [0.025, 11, 240],
    [0.01, 11, 600],
    [0.005, 11, 1200],
    [0.0025, 11, 2400],
    [0.001, 11, 6000],
    [8, 22, 1],
    [4, 22, 3],
    [2, 22, 6],
    [1, 22, 12],
    [4, 33, 3],
    [2, 33, 6],
    [3, 8, 1]
  ])
    assert.equal(dailyCalendarStep(spacing, fontSize), months, `${spacing}px/${fontSize}px`);
  assert.equal(dailyCalendarStep(4), 1);
  for (const invalid of [0, -1, NaN, Infinity, -Infinity]) {
    assert.throws(() => dailyCalendarStep(invalid), RangeError);
    assert.throws(() => dailyCalendarStep(2, invalid), RangeError);
  }
});

test("all ordinary calendar bands keep equal month gaps without extra year lines or greedy thinning", () => {
  const data = Array.from({ length: 401 * 12 }, (_, index) => ({
    timestamp: Date.UTC(1800, index, 1)
  }));
  const axis = display();
  for (const [spacing, months] of [
    [8, 1],
    [2, 3],
    [1, 6],
    [0.5, 12],
    [0.25, 24],
    [0.1, 60],
    [0.05, 120],
    [0.025, 240],
    [0.01, 600],
    [0.005, 1200]
  ]) {
    const ticks = real(get(data, axis, spacing), data);
    assert.ok(ticks.length >= 4, `${months} months: insufficient marks`);
    assert.equal(ticks[0].value, Date.UTC(1800, 0, 1));
    for (let index = 0; index < ticks.length; index++) {
      const tick = ticks[index],
        instant = new Date(tick.value);
      assert.equal(monthKey(tick.value) % months, 0, `${months}: ${date(tick.value)}`);
      assert.equal(
        tick.text,
        instant.getUTCMonth() === 0 ? axis.year(tick.value) : axis.month(tick.value)
      );
      if (index) assert.equal(monthKey(tick.value) - monthKey(ticks[index - 1].value), months);
    }
  }
});

test("calendar days and MOEX-like weekdays preserve actual month coordinates and January labels", () => {
  const expectedWeekdays = [
    "2026-01-08",
    "2026-02-02",
    "2026-03-02",
    "2026-04-01",
    "2026-05-01",
    "2026-06-01",
    "2026-07-01",
    "2026-08-03",
    "2026-09-01",
    "2026-10-01",
    "2026-11-02",
    "2026-12-01"
  ];
  for (const weekdays of [false, true]) {
    const data = daily("2025-11-14", "2027-02-16", weekdays);
    const axis = display();
    const monthly = real(get(data, axis, 4), data).filter(
      (tick) => new Date(tick.value).getUTCFullYear() === 2026
    );
    const expected = weekdays
      ? expectedWeekdays
      : expectedWeekdays.map((value) => `${value.slice(0, 7)}-01`);
    assert.deepEqual(
      monthly.map((tick) => date(tick.value)),
      expected
    );
    assert.equal(monthly[0].text, "2026");
    const indices = new Map(data.map((point, index) => [point.timestamp, index]));
    assert.ok(monthly.every((tick) => tick.coord === indices.get(tick.value) * 4));
    const gaps = monthly.slice(1).map((tick, index) => tick.coord - monthly[index].coord);
    assert.ok(new Set(gaps).size > 1, "actual calendar lengths should remain visible");
    if (weekdays)
      assert.ok(Math.min(...gaps) < 80, "a short month must not lose its next boundary");
    for (const [spacing, selectedMonths] of [
      [2, [1, 4, 7, 10]],
      [1, [1, 7]],
      [0.5, [1]]
    ]) {
      const ticks = real(get(data, axis, spacing), data).filter(
        (tick) => new Date(tick.value).getUTCFullYear() === 2026
      );
      assert.deepEqual(
        ticks.map((tick) => new Date(tick.value).getUTCMonth() + 1),
        selectedMonths
      );
    }
  }
});

test("zoom round trips, pan clipping and interior history changes preserve selected dates", () => {
  const data = daily("2018-01-01", "2030-12-31", true);
  const axis = display();
  const cache = new TradingViewAxisTicksCache();
  const snapshots = new Map();
  for (const spacing of [8, 2, 1, 0.5, 0.25])
    snapshots.set(spacing, signatures(real(get(data, axis, spacing, {}, cache), data)));
  for (const spacing of [0.25, 0.5, 1, 2, 8])
    assert.deepEqual(
      signatures(real(get(data, axis, spacing, {}, cache), data)),
      snapshots.get(spacing)
    );
  const pan = (from, width) =>
    get(
      data,
      axis,
      2,
      {
        from,
        to: from + width / 2,
        width,
        coordinate: (index) => (index - from) * 2
      },
      cache
    );
  const a = pan(1100, 500),
    b = pan(1105, 450);
  const atlas = new Map(a.map((tick) => [tick.value, tick]));
  for (const tick of b.filter((tick) => tick.coord >= -400 && tick.coord <= 800)) {
    assert.ok(atlas.has(tick.value));
    assert.equal(tick.coord, atlas.get(tick.value).coord - 10);
  }
  assert.deepEqual(signatures(pan(1100, 500)), signatures(a));
  const cropped = data.slice(200, -100);
  const commonStart = cropped[0].timestamp + 45 * DAY,
    commonEnd = cropped.at(-1).timestamp - 45 * DAY;
  const interior = (ticks) =>
    signatures(
      Array.from(ticks).filter((tick) => tick.value >= commonStart && tick.value <= commonEnd)
    );
  const whole = get(data, axis, 2, { revision: 2 }, cache);
  const trimmed = get(cropped, axis, 2, { revision: 3 }, cache);
  assert.deepEqual(interior(trimmed), interior(whole));
  const prepended = get(data, axis, 2, { revision: 4 }, cache);
  assert.deepEqual(interior(prepended), interior(trimmed));
  cache.clear();
  assert.deepEqual(
    signatures(real(get(data, axis, 2, { revision: 4 }, cache), data)),
    snapshots.get(2)
  );
});

test("partial first months and absent selected months do not transfer their marks", () => {
  const data = [
    "2026-01-15",
    "2026-01-16",
    "2026-02-02",
    "2026-03-02",
    "2026-05-04",
    "2026-06-01",
    "2026-07-02",
    "2026-08-03",
    "2026-10-05"
  ].map((value) => ({ timestamp: Date.parse(value) }));
  const axis = display();
  assert.deepEqual(
    real(get(data, axis, 2), data).map((tick) => date(tick.value)),
    ["2026-07-02", "2026-10-05"]
  );
  const firstDay = [{ timestamp: Date.parse("2026-01-01") }, ...data];
  assert.deepEqual(
    real(get(firstDay, axis, 2), firstDay).map((tick) => date(tick.value)),
    ["2026-01-01", "2026-07-02", "2026-10-05"]
  );
  const missingJanuary = ["2025-12-29", "2026-02-02", "2026-03-02"].map((value) => ({
    timestamp: Date.parse(value)
  }));
  const monthly = real(get(missingJanuary, axis, 4), missingJanuary);
  assert.deepEqual(signatures(monthly), [
    [Date.parse("2026-02-02"), "Feb"],
    [Date.parse("2026-03-02"), "Mar"]
  ]);
});

test("projected daily suffixes share the loaded calendar period and stay within the nine-month domain", () => {
  const data = daily("2025-09-17", "2026-08-31");
  const prefix = data.slice(0, 80);
  const axis = display();
  const domain = projectedCalendarDomain(prefix, DAY);
  for (const spacing of [8, 2, 1, 0.5, 0.25]) {
    const overrides = {
      from: 120,
      to: 190,
      width: 70 * spacing,
      coordinate: (index) => (index - 120) * spacing
    };
    const loaded = get(data, axis, spacing, overrides);
    const projected = get(prefix, axis, spacing, overrides);
    assert.ok(projected.length > 0);
    assert.deepEqual(signatures(projected), signatures(loaded), `spacing ${spacing}`);
    assert.deepEqual(
      Array.from(projected, (tick) => tick.coord),
      Array.from(loaded, (tick) => tick.coord)
    );
    assert.ok(projected.every((tick) => tick.value <= domain.end));
  }
});

test("warm daily pan and resize perform no source reads or formatting", () => {
  const values = daily("2010-01-01", "2030-12-31", true);
  let reads = 0,
    formats = 0;
  const data = values.map((point) => ({
    get timestamp() {
      reads++;
      return point.timestamp;
    }
  }));
  const base = display();
  const counted = Object.fromEntries(
    Object.entries(base).map(([name, callback]) => [
      name,
      (...args) => {
        formats++;
        return callback(...args);
      }
    ])
  );
  const cache = new TradingViewAxisTicksCache();
  const pan = (from, width) =>
    get(
      data,
      counted,
      2,
      {
        from,
        to: from + width / 2,
        width,
        coordinate: (index) => (index - from) * 2
      },
      cache
    );
  const initial = pan(2000, 600),
    key = cache.geometryKey;
  reads = 0;
  formats = 0;
  const moved = pan(2003, 550);
  assert.ok(moved.length > 0);
  assert.equal(cache.geometryKey, key);
  assert.equal(reads, 0);
  assert.equal(formats, 0);
  assert.deepEqual(signatures(pan(2000, 600)), signatures(initial));
  assert.equal(reads, 0);
  assert.equal(formats, 0);
});

test("ordinary exact projection uses actual integer candle slots without mutating input; detailed daily dates remain available", () => {
  const data = Object.freeze(
    daily("2025-11-13", "2027-04-16", true).map((point) => Object.freeze(point))
  );
  const before = JSON.stringify(data),
    axis = display(),
    called = [];
  const from = 100,
    coordinate = (index) => Math.floor((index - from) * 7.37);
  const ticks = real(
    get(data, axis, 7.37, {
      from,
      to: from + 800 / 7.37,
      width: 800,
      exactCoordinates: true,
      coordinate: (index) => {
        called.push(index);
        return coordinate(index);
      }
    }),
    data
  );
  const indices = new Map(data.map((point, index) => [point.timestamp, index]));
  assert.ok(ticks.length > 0 && called.length > 0);
  assert.ok(called.every(Number.isInteger));
  for (const tick of ticks) assert.equal(tick.coord, coordinate(indices.get(tick.value)));
  assert.equal(JSON.stringify(data), before);
  const ordinary = real(get(data, axis, 8), data);
  const detailed = real(get(data, axis, 24), data);
  assert.ok(detailed.length > ordinary.length);
  assert.ok(detailed.some((tick) => /\d+ \w+|\w+ \d+/.test(tick.text)));
});
