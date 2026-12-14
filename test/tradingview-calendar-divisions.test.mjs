import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { TradingViewAxisTicksCache, tradingViewTimeWeight } = load(
  "model/intervals/tradingview-axis-ticks.ts"
);
const { calendarAxisDisplay } = load("i18n/calendar-axis.ts");
const { NATIVE_TIMEFRAME_CONFIG } = load("model/intervals/native-timeframes.ts");
const { projectedCalendarDomain } = load("model/intervals/projected-time.ts");
const MINUTE = 60_000,
  DAY = 86_400_000;
const bars = (start, count, step = DAY) =>
  Array.from({ length: count }, (_, index) => ({ timestamp: Date.parse(start) + index * step }));
const display = (timeframe, timeZone = "UTC") =>
  calendarAxisDisplay(timeframe, { locale: "en", timeZone });
const options = (overrides = {}) => ({
  revision: 1,
  from: 0,
  to: 100,
  width: 800,
  spacing: 10,
  coordinate: (index) => index * 10,
  ...overrides
});
const get = (data, timeframe, overrides = {}, cache = new TradingViewAxisTicksCache()) =>
  cache.get(data, timeframe, options(overrides));
const real = (ticks, data) =>
  Array.from(ticks).filter((tick) => tick.value <= data.at(-1).timestamp);
const signatures = (ticks) => Array.from(ticks, ({ value, text }) => [value, text]);

test("daily ordinary zoom uses actual month/year boundaries and zoom admits dates", () => {
  const data = bars("2025-11-10T00:00:00Z", 150);
  const ordinary = real(get(data, "1d", { display: display("1d"), width: 1800 }), data);
  assert.deepEqual(
    ordinary.map((tick) => new Date(tick.value).toISOString().slice(0, 10)),
    ["2025-12-01", "2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01"]
  );
  assert.deepEqual(
    ordinary.map((tick) => tick.text),
    ["Dec", "2026", "Feb", "Mar", "Apr"]
  );
  const detailed = real(
    get(data, "1d", {
      display: display("1d"),
      width: 5000,
      spacing: 24,
      coordinate: (index) => index * 24
    }),
    data
  );
  assert.ok(detailed.some((tick) => /\d+ \w+|\w+ \d+/.test(tick.text)));
  assert.ok(detailed.length > ordinary.length);
});

test("weekly and monthly charts label months/year only, including gaps", () => {
  const weekly = bars("2025-11-10T00:00:00Z", 30, 7 * DAY);
  for (const timeframe of ["1w", "1M"]) {
    const data =
      timeframe === "1w"
        ? weekly
        : Array.from({ length: 20 }, (_, index) => ({ timestamp: Date.UTC(2025, index, 1) }));
    const ticks = real(
      get(data, timeframe, {
        display: display(timeframe),
        spacing: 80,
        coordinate: (index) => index * 80,
        width: 3000
      }),
      data
    );
    assert.ok(ticks.some((tick) => tick.text === "2026"));
    assert.ok(ticks.every((tick) => /^\d{4}$|^[A-Za-z]+$/.test(tick.text)));
  }
  const gapped = [
    "2025-12-29",
    "2025-12-30",
    "2026-01-05",
    "2026-01-06",
    "2026-02-03",
    "2026-03-02"
  ].map((date) => ({ timestamp: Date.parse(date) }));
  const ticks = real(
    get(gapped, "1d", { display: display("1d"), spacing: 80, coordinate: (index) => index * 80 }),
    gapped
  );
  assert.ok(ticks.some((tick) => tick.value === Date.parse("2026-01-05") && tick.text === "2026"));
  assert.ok(ticks.some((tick) => tick.value === Date.parse("2026-02-03") && tick.text === "Feb"));
  assert.ok(ticks.every((tick) => gapped.some((point) => point.timestamp === tick.value)));
});

test("each intraday timeframe fills hours/minutes and preserves month/year hierarchy", () => {
  for (const timeframe of ["1m", "2m", "3m", "5m", "10m", "15m", "30m", "1h", "2h", "4h"]) {
    const step = NATIVE_TIMEFRAME_CONFIG[timeframe].ms;
    const count = Math.ceil((3 * DAY) / step);
    const data = bars("2025-12-31T12:00:00Z", count, step);
    const spacing = timeframe === "4h" ? 32 : 16;
    const ticks = real(
      get(data, timeframe, {
        display: display(timeframe),
        spacing,
        coordinate: (index) => index * spacing,
        width: count * spacing
      }),
      data
    );
    assert.ok(
      ticks.some((tick) => tick.value === Date.parse("2026-01-01") && tick.text === "2026"),
      timeframe
    );
    assert.ok(
      ticks.some((tick) => /^\d{2}:\d{2}$/.test(tick.text)),
      timeframe
    );
    if (timeframe === "4h") {
      const compact = real(
        get(data, timeframe, {
          display: display(timeframe),
          spacing: 16,
          coordinate: (index) => index * 16,
          width: count * 16
        }),
        data
      );
      assert.ok(compact.every((tick) => !tick.text.includes(":")));
    }
    const feb = bars("2026-01-31T12:00:00Z", count, step);
    const month = real(
      get(feb, timeframe, {
        display: display(timeframe),
        spacing: 16,
        coordinate: (index) => index * 16,
        width: count * 16
      }),
      feb
    );
    assert.ok(
      month.some((tick) => tick.value === Date.parse("2026-02-01") && tick.text === "Feb"),
      timeframe
    );
  }
});

test("short history inside a day projects clock detail before the first future midnight", () => {
  const data = bars("2026-01-01T12:01:00Z", 1, MINUTE);
  const ticks = get(data, "1m", {
    display: display("1m"),
    spacing: 20,
    coordinate: (index) => index * 20
  });
  assert.ok(ticks.some((tick) => tick.text === "12:30"));
  assert.ok(ticks.some((tick) => tick.text === "13:00"));
  assert.ok(
    ticks.some((tick) => tick.text.includes(":") && tick.value < Date.parse("2026-01-01T12:30:00Z"))
  );
});

test("LC weights distinguish 12/6/3/1 hour and 30/5/1 minute crossed buckets", () => {
  const date = (hour, minute, day = 2, month = 1, year = 2026) => ({
    year,
    month,
    day,
    hour,
    minute
  });
  for (const [hour, minute, expected] of [
    [12, 0, 33],
    [6, 0, 32],
    [3, 0, 31],
    [1, 0, 30],
    [0, 30, 22],
    [0, 5, 21],
    [0, 1, 20]
  ]) {
    const total = hour * 60 + minute;
    assert.equal(
      tradingViewTimeWeight(
        date(hour, minute),
        date(Math.floor((total - 1) / 60), (total - 1) % 60)
      ),
      expected
    );
  }
  assert.equal(tradingViewTimeWeight(date(0, 0), date(23, 59, 1)), 50);
  assert.equal(tradingViewTimeWeight(date(0, 0, 1, 2), date(23, 59, 31)), 60);
  assert.equal(tradingViewTimeWeight(date(0, 0, 1), date(23, 59, 31, 12, 2025)), 70);
});

test("selected timezone controls both crossed boundaries and actual clock text", () => {
  const data = bars("2026-03-03T00:00:00Z", 72, 60 * MINUTE);
  const local = real(
    get(data, "1h", {
      display: display("1h", "Europe/Moscow"),
      width: 1500,
      spacing: 20,
      coordinate: (index) => index * 20
    }),
    data
  );
  const utc = real(
    get(data, "1h", {
      display: display("1h"),
      width: 1500,
      spacing: 20,
      coordinate: (index) => index * 20
    }),
    data
  );
  assert.ok(
    local.some(
      (tick) => tick.value === Date.parse("2026-03-03T21:00:00Z") && !tick.text.includes(":")
    )
  );
  assert.ok(
    utc.some(
      (tick) => tick.value === Date.parse("2026-03-04T00:00:00Z") && !tick.text.includes(":")
    )
  );
  const nepal = bars("2026-03-03T00:00:00Z", 160, 2 * MINUTE);
  const ticks = real(
    get(nepal, "2m", {
      display: display("2m", "Asia/Kathmandu"),
      spacing: 80,
      width: 14000,
      coordinate: (index) => index * 80
    }),
    nepal
  );
  assert.ok(
    ticks.some((tick) => tick.value === Date.parse("2026-03-03T00:16:00Z") && tick.text === "06:01")
  );
});

test("spring and autumn DST retain actual midnight dates for loaded and projected bars", () => {
  for (const [start, midnight1, midnight2, hours] of [
    ["2026-03-07T05:00:00Z", "2026-03-08T05:00:00Z", "2026-03-09T04:00:00Z", 23],
    ["2026-10-31T04:00:00Z", "2026-11-01T04:00:00Z", "2026-11-02T05:00:00Z", 25]
  ]) {
    const loaded = bars(start, 96, 60 * MINUTE);
    for (const data of [loaded, loaded.slice(0, 3)]) {
      const ticks = get(data, "1h", {
        display: display("1h", "America/New_York"),
        width: 2200,
        spacing: 20,
        coordinate: (index) => index * 20
      });
      const a = ticks.find((tick) => tick.value === Date.parse(midnight1));
      const b = ticks.find((tick) => tick.value === Date.parse(midnight2));
      assert.ok(a && b);
      assert.ok(!a.text.includes(":") && !b.text.includes(":"));
      assert.equal((b.value - a.value) / (60 * MINUTE), hours);
    }
  }
});

test("warm pan never rereads source timestamps or reformats, and viewport clipping preserves subset", () => {
  let reads = 0,
    formats = 0;
  const values = bars("2026-01-01T00:00:00Z", 12_000, MINUTE);
  const data = values.map((point) => ({
    get timestamp() {
      reads++;
      return point.timestamp;
    }
  }));
  const actual = display("1m");
  const counted = Object.fromEntries(
    Object.entries(actual).map(([name, callback]) => [
      name,
      (...args) => {
        formats++;
        return callback(...args);
      }
    ])
  );
  const cache = new TradingViewAxisTicksCache();
  const request = (from, width = 800) =>
    options({
      display: counted,
      from,
      to: from + width / 10,
      width,
      coordinate: (index) => (index - from) * 10
    });
  const initial = cache.get(data, "1m", request(5000));
  const key = cache.geometryKey;
  reads = 0;
  formats = 0;
  const moved = cache.get(data, "1m", request(5003));
  assert.equal(reads, 0);
  assert.equal(formats, 0);
  assert.equal(cache.geometryKey, key);
  const shared = new Set(initial.map((tick) => tick.value));
  assert.ok(
    moved
      .filter((tick) => tick.coord > -700 && tick.coord < 1400)
      .every((tick) => shared.has(tick.value))
  );
  const resized = cache.get(data, "1m", request(5003, 700));
  assert.equal(reads, 0);
  assert.equal(formats, 0);
  const other = new TradingViewAxisTicksCache().get(values, "1m", request(5003, 700));
  assert.deepEqual(signatures(resized), signatures(other));
});

test("future minute windows seek distant bounds without scanning the entire nine-month horizon", () => {
  const data = bars("2026-01-01T00:00:00Z", 2, MINUTE);
  let parts = 0;
  const actual = display("1m", "Asia/Kathmandu");
  const counted = {
    ...actual,
    parts: (value) => {
      parts++;
      return actual.parts(value);
    }
  };
  const cache = new TradingViewAxisTicksCache();
  const domain = projectedCalendarDomain(data, MINUTE);
  const from = domain.lastIndex - 500;
  const request = (offset) =>
    options({
      display: counted,
      from: offset,
      to: offset + 80,
      coordinate: (index) => (index - offset) * 10
    });
  const ticks = cache.get(data, "1m", request(from));
  assert.ok(ticks.length > 10);
  assert.ok(ticks.every((tick) => tick.value <= domain.end));
  assert.ok(parts < 40_000, `unexpected full-horizon scan: ${parts}`);
  parts = 0;
  cache.get(data, "1m", request(from + 2));
  assert.equal(parts, 0);
  assert.equal(data.length, 2);
  parts = 0;
  const zoomedOut = get(data, "1m", {
    display: counted,
    spacing: 0.001,
    coordinate: (index) => index * 0.001
  });
  assert.ok(zoomedOut.length > 0);
  assert.ok(parts < 40_000, `zoomed-out future scan: ${parts}`);
});

test("lazy projected selection matches canonical selection when the same dates are loaded", () => {
  const all = bars("2026-03-01T00:00:00Z", 9000, MINUTE);
  for (const spacing of [3, 10, 80]) {
    for (const timeZone of ["UTC", "Asia/Kathmandu", "America/New_York"]) {
      const from = 7000;
      const overrides = {
        display: display("1m", timeZone),
        from,
        to: from + 800 / spacing,
        spacing,
        coordinate: (index) => (index - from) * spacing
      };
      const projected = get(all.slice(0, 20), "1m", overrides);
      const loaded = get(all, "1m", overrides);
      assert.deepEqual(signatures(projected), signatures(loaded), `${spacing} ${timeZone}`);
    }
  }
});

test("future expansion, clear and disposal retain deterministic visible selection", () => {
  const data = bars("2026-01-01T00:00:00Z", 5, MINUTE);
  const cache = new TradingViewAxisTicksCache();
  const request = (from) =>
    options({ from, to: from + 80, coordinate: (index) => (index - from) * 10 });
  const before = cache.get(data, "1m", request(5000));
  const key = cache.geometryKey;
  cache.get(data, "1m", request(5250));
  assert.equal(cache.geometryKey, key);
  assert.deepEqual(signatures(cache.get(data, "1m", request(5000))), signatures(before));
  cache.clear();
  assert.deepEqual(signatures(cache.get(data, "1m", request(5000))), signatures(before));
  cache.dispose();
  assert.deepEqual(signatures(cache.get(data, "1m", request(5000))), signatures(before));
});

test("font scaling changes density; KLine projects only selected integer slots", () => {
  const data = bars("2026-01-02T00:00:00Z", 1000, MINUTE);
  const cache = new TradingViewAxisTicksCache();
  const normal = cache.get(data, "1m", options());
  const key = cache.geometryKey;
  const large = cache.get(data, "1m", options({ fontSize: 22 }));
  assert.ok(large.length < normal.length);
  assert.notEqual(cache.geometryKey, key);
  const projected = [];
  const exact = get(data, "1m", {
    spacing: 10.37,
    exactCoordinates: true,
    coordinate: (index) => {
      projected.push(index);
      return Math.floor(index * 10.37);
    }
  });
  assert.ok(projected.every(Number.isInteger));
  assert.equal(projected.length, exact.length + 1);
  for (const tick of exact)
    assert.equal(tick.coord, Math.floor(((tick.value - data[0].timestamp) / MINUTE) * 10.37));
});

test("revision reflects timestamp replacement, append/prepend/trim and same-length replacement", () => {
  const cache = new TradingViewAxisTicksCache();
  let data = bars("2025-12-20T00:00:00Z", 60);
  let revision = 1;
  const check = () => {
    const overrides = { revision: revision++, display: display("1d"), width: 1800 };
    const actual = cache.get(data, "1d", options(overrides));
    const expected = get(data, "1d", overrides);
    assert.deepEqual(signatures(actual), signatures(expected));
  };
  check();
  data = [...bars("2025-12-15T00:00:00Z", 5), ...data];
  check();
  data = data.slice(8);
  check();
  data = [...data, ...bars("2026-02-18T00:00:00Z", 20)];
  check();
  data = data.map((point) => ({ timestamp: point.timestamp + 365 * DAY }));
  check();
  data[15] = { timestamp: data[15].timestamp + 60 * MINUTE };
  check();
});

test("invalid viewport/geometry and unsupported intervals do not emit marks", () => {
  const data = bars("2026-01-01T00:00:00Z", 20);
  const cache = new TradingViewAxisTicksCache();
  for (const overrides of [
    { width: 0 },
    { from: NaN },
    { from: 2, to: 1 },
    { spacing: 0 },
    { spacing: -1 },
    { spacing: Infinity },
    { fontSize: NaN },
    { coordinate: () => NaN }
  ])
    assert.deepEqual(Array.from(get(data, "1d", overrides, cache)), []);
  assert.deepEqual(Array.from(get([], "1d", {}, cache)), []);
  assert.equal(get(data, "45m", {}, cache), null);
  assert.ok(get(data, "1d", {}, cache).length > 0);
});
