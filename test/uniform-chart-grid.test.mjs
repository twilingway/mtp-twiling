import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { UniformAxisTicksCache, uniformGridLabel } = load("model/intervals/uniform-axis-ticks.ts");
const { logicalGridStride } = load("model/intervals/logical-grid.ts");
const { projectedCalendarDomain } = load("model/intervals/projected-time.ts");
const { calendarAxisDisplay } = load("i18n/calendar-axis.ts");
const DAY = 86_400_000;
const bars = (start, count, step = DAY) =>
  Array.from({ length: count }, (_, index) => ({ timestamp: Date.parse(start) + index * step }));
// Actual SIBN daily candle timestamps, MOEX ISS TQBR, fetched independently of this test:
// https://iss.moex.com/iss/engines/stock/markets/shares/boards/TQBR/securities/SIBN/candles.json?interval=24&from=2022-01-03&till=2022-03-31
const sibn = [
  "2022-01-03",
  "2022-01-04",
  "2022-01-05",
  "2022-01-06",
  "2022-01-10",
  "2022-01-11",
  "2022-01-12",
  "2022-01-13",
  "2022-01-14",
  "2022-01-17",
  "2022-01-18",
  "2022-01-19",
  "2022-01-20",
  "2022-01-21",
  "2022-01-24",
  "2022-01-25",
  "2022-01-26",
  "2022-01-27",
  "2022-01-28",
  "2022-01-31",
  "2022-02-01",
  "2022-02-02",
  "2022-02-03",
  "2022-02-04",
  "2022-02-07",
  "2022-02-08",
  "2022-02-09",
  "2022-02-10",
  "2022-02-11",
  "2022-02-14",
  "2022-02-15",
  "2022-02-16",
  "2022-02-17",
  "2022-02-18",
  "2022-02-21",
  "2022-02-22",
  "2022-02-24",
  "2022-02-25",
  "2022-03-28",
  "2022-03-29",
  "2022-03-30",
  "2022-03-31"
].map((date) => Object.freeze({ timestamp: Date.parse(date) }));
const display = (timeframe, timeZone = "UTC", locale = "en") =>
  calendarAxisDisplay(timeframe, { timeZone, locale });
const options = (data, overrides = {}) => ({
  revision: 0,
  from: 0,
  to: data.length - 1,
  width: 800,
  spacing: 20,
  coordinate: (index) => index * 20,
  ...overrides
});
const realTicks = (ticks, data) =>
  ticks.filter((tick) => tick.value >= data[0].timestamp && tick.value <= data.at(-1).timestamp);
function assertUniform(ticks, data, stride, expectedSpacing, tolerance = 1e-7) {
  const positions = new Map(data.map((bar, index) => [bar.timestamp, index]));
  for (let index = 1; index < ticks.length; index++) {
    assert.equal(positions.get(ticks[index].value) - positions.get(ticks[index - 1].value), stride);
    assert.ok(Math.abs(ticks[index].coord - ticks[index - 1].coord - expectedSpacing) <= tolerance);
  }
}

test("density is an integer zoom-only choice with a fixed font budget", () => {
  assert.equal(logicalGridStride(20), 4);
  assert.equal(logicalGridStride(20, 160), 8);
  assert.equal(logicalGridStride(100), 1);
  for (const spacing of [0.01, 0.3, 5.33, 6, 11.1, 24]) {
    const stride = logicalGridStride(spacing);
    assert.ok(Number.isInteger(stride) && stride >= 1);
    assert.ok(stride * spacing >= 80 - 1e-9);
  }
  for (const spacing of [0, -1, NaN, Infinity]) assert.equal(logicalGridStride(spacing), null);
});

test("actual SIBN holiday, weekend, month and long trading gaps keep identical cells", () => {
  const cache = new UniformAxisTicksCache();
  const result = realTicks(cache.get(sibn, "1d", options(sibn)), sibn);
  assert.ok(result.length >= 10);
  assertUniform(result, sibn, 4, 80);
  const calendarSpans = result.slice(1).map((tick, index) => tick.value - result[index].value);
  assert.ok(new Set(calendarSpans).size >= 3, "real calendar durations differ, cell widths do not");
  assert.ok(result.every((tick) => sibn.some((bar) => bar.timestamp === tick.value)));
  assert.ok(result.some((tick) => tick.value === Date.parse("2022-02-01")));
});

test("intraday session pauses and overnight gaps cannot insert a shorter cell", () => {
  const data = [
    ...bars("2026-05-15T07:00:00Z", 12, 900000),
    ...bars("2026-05-15T11:00:00Z", 12, 900000),
    ...bars("2026-05-18T07:00:00Z", 12, 900000)
  ];
  const result = realTicks(
    new UniformAxisTicksCache().get(data, "15m", {
      ...options(data),
      display: display("15m", "Europe/Moscow")
    }),
    data
  );
  assertUniform(result, data, 4, 80);
  assert.ok(result.some((tick) => tick.text === "14:00"));
  assert.ok(result.some((tick) => tick.text.includes("May")));
});

test("Bitcoin month/year boundaries and monthly leap-year candles never change the lattice", () => {
  for (const [timeframe, data] of [
    ["1d", bars("2025-12-01T00:00:00Z", 100)],
    ["1w", bars("2025-12-01T00:00:00Z", 70, 7 * DAY)],
    ["1M", Array.from({ length: 36 }, (_, index) => ({ timestamp: Date.UTC(2023, index, 1) }))]
  ]) {
    const result = realTicks(new UniformAxisTicksCache().get(data, timeframe, options(data)), data);
    assertUniform(result, data, 4, 80);
    assert.ok(result.every((tick) => data.some((bar) => bar.timestamp === tick.value)));
  }
});

test("labels format the actual position in fractional zones and through DST", () => {
  const nepal = display("2m", "Asia/Kathmandu");
  assert.equal(
    uniformGridLabel(
      Date.parse("2026-03-03T04:28:00Z"),
      Date.parse("2026-03-03T04:20:00Z"),
      "2m",
      nepal
    ),
    "10:13"
  );
  const ny = display("1h", "America/New_York");
  assert.equal(
    uniformGridLabel(
      Date.parse("2026-03-08T07:00:00Z"),
      Date.parse("2026-03-08T06:00:00Z"),
      "1h",
      ny
    ),
    "03:00"
  );
  const data = bars("2026-03-07T00:00:00Z", 100, 3600000);
  const utc = new UniformAxisTicksCache().get(data, "1h", {
    ...options(data),
    display: display("1h")
  });
  const local = new UniformAxisTicksCache().get(data, "1h", { ...options(data), display: ny });
  assert.deepEqual(
    utc.map((tick) => tick.value),
    local.map((tick) => tick.value)
  );
  assert.deepEqual(
    utc.map((tick) => tick.coord),
    local.map((tick) => tick.coord)
  );
  assert.notDeepEqual(
    utc.map((tick) => tick.text),
    local.map((tick) => tick.text)
  );
});

test("prepend not divisible by stride preserves existing dates and coordinates after clear", () => {
  const data = bars("2026-01-06T00:00:00Z", 120);
  const cache = new UniformAxisTicksCache();
  const initial = options(data, { from: 20, to: 60, coordinate: (index) => (index - 20) * 20 });
  const before = realTicks(cache.get(data, "1d", initial), data);
  const next = [...bars("2026-01-01T00:00:00Z", 5), ...data];
  cache.clear();
  const after = realTicks(
    cache.get(next, "1d", {
      ...initial,
      revision: 1,
      from: 25,
      to: 65,
      coordinate: (index) => (index - 25) * 20
    }),
    data
  );
  assert.deepEqual(
    after.map(({ value, coord }) => ({ value, coord })),
    before.map(({ value, coord }) => ({ value, coord }))
  );
  cache.clear();
  assert.equal(cache.geometryKey, "4:5", "clearing prepared marks cannot discard the phase");
});

test("trimmed anchor reconciles via an overlapping real bar, and append retains that phase", () => {
  const cache = new UniformAxisTicksCache();
  const data = bars("2026-01-01T00:00:00Z", 120);
  const initial = options(data, { from: 40, to: 80, coordinate: (index) => (index - 40) * 20 });
  const before = realTicks(cache.get(data, "1d", initial), data);
  const trimmed = data.slice(13);
  const after = realTicks(
    cache.get(trimmed, "1d", {
      ...initial,
      revision: 1,
      from: 27,
      to: 67,
      coordinate: (index) => (index - 27) * 20
    }),
    trimmed
  );
  const common = before.filter((tick) => tick.value >= trimmed[0].timestamp);
  assert.deepEqual(
    after.map(({ value, coord }) => ({ value, coord })),
    common.map(({ value, coord }) => ({ value, coord }))
  );
  const appended = [...trimmed, { timestamp: trimmed.at(-1).timestamp + DAY }];
  cache.get(appended, "1d", { ...initial, revision: 2, coordinate: (index) => index * 20 });
  assert.equal(cache.geometryKey, "4:-13");
});

test("unrelated history and dispose reset the old phase without guessing missing trading bars", () => {
  const cache = new UniformAxisTicksCache();
  const initial = bars("2026-01-06T00:00:00Z", 80);
  cache.get(initial, "1d", options(initial));
  const prepended = [...bars("2026-01-01T00:00:00Z", 5), ...initial];
  cache.get(prepended, "1d", options(prepended, { revision: 1 }));
  assert.equal(cache.geometryKey, "4:5");
  const replacement = bars("2030-01-01T00:00:00Z", 80);
  const result = realTicks(
    cache.get(replacement, "1d", options(replacement, { revision: 2 })),
    replacement
  );
  assert.equal(cache.geometryKey, "4:0");
  assertUniform(result, replacement, 4, 80);
  cache.dispose();
  assert.equal(cache.geometryKey, "0:0");
  assert.deepEqual(cache.get([], "1d", options([], { revision: 3 })), []);
});

test("a timeframe change starts a new lattice even when timestamps overlap", () => {
  const cache = new UniformAxisTicksCache();
  const initial = bars("2026-01-06T00:00:00Z", 100);
  cache.get(initial, "1d", options(initial));
  const prepended = [...bars("2026-01-01T00:00:00Z", 5), ...initial];
  cache.get(prepended, "1d", options(prepended, { revision: 1 }));
  assert.equal(cache.geometryKey, "4:5");
  const weekly = bars("2026-01-01T00:00:00Z", 40, 7 * DAY);
  const result = realTicks(cache.get(weekly, "1w", options(weekly, { revision: 2 })), weekly);
  assert.equal(cache.geometryKey, "4:0");
  assertUniform(result, weekly, 4, 80);
});

test("warm reversal prepares dates only once without reading the full history", () => {
  const data = bars("2000-01-01T00:00:00Z", 20000, 3600000);
  let timestampReads = 0,
    dateCalls = 0,
    frozen = false;
  const tracked = new Proxy(data, {
    get(target, key) {
      if (typeof key === "string" && /^\d+$/.test(key)) {
        timestampReads++;
        assert.ok(!frozen, "warm pan must not revisit a history timestamp");
      }
      return Reflect.get(target, key);
    }
  });
  const baseDisplay = display("1h");
  const counted = {
    ...baseDisplay,
    parts: (...args) => {
      dateCalls++;
      return baseDisplay.parts(...args);
    }
  };
  const cache = new UniformAxisTicksCache();
  const request = (shift) =>
    options(tracked, {
      from: 10000 - shift / 20,
      to: 10040 - shift / 20,
      coordinate: (index) => (index - 10000) * 20 + shift,
      display: counted
    });
  // Three viewports plus the two 128px text guards bound the prepared marks. Each mark and
  // its predecessor use at most three history reads through the shared timestamp projector.
  const maximumReads = 6 * (Math.ceil((3 * request(0).width + 2 * 128) / 80) + 2) + 4;
  cache.get(tracked, "1h", request(0));
  assert.ok(
    timestampReads <= maximumReads,
    `bounded preparation read ${timestampReads} timestamps; viewport budget ${maximumReads}`
  );
  const initialReads = timestampReads,
    initialDates = dateCalls;
  frozen = true;
  for (let frame = 0; frame < 120; frame++) cache.get(tracked, "1h", request(Math.sin(frame) * 50));
  assert.equal(timestampReads, initialReads);
  assert.equal(dateCalls, initialDates);
  frozen = false;
  const prior = timestampReads;
  cache.get(tracked, "1h", {
    ...request(0),
    from: 15000,
    to: 15040,
    coordinate: (index) => (index - 15000) * 20
  });
  assert.ok(
    timestampReads - prior <= maximumReads,
    "a far jump prepares bounded screen marks, not the history"
  );
});

test("KLine exact fractional spacing keeps integer slots and only native floor rounding", () => {
  const data = bars("2026-01-01T00:00:00Z", 1000);
  const spacing = 5.33;
  const coordinate = (index) => Math.floor((index - 100 + 0.5) * spacing + 0.375);
  const result = realTicks(
    new UniformAxisTicksCache().get(
      data,
      "1d",
      options(data, {
        from: 100,
        to: 250,
        spacing,
        coordinate,
        exactCoordinates: true
      })
    ),
    data
  );
  const indexFor = new Map(data.map((bar, index) => [bar.timestamp, index]));
  for (const tick of result) assert.equal(tick.coord, coordinate(indexFor.get(tick.value)));
  const gaps = result.slice(1).map((tick, index) => tick.coord - result[index].coord);
  assert.ok(gaps.every((gap) => gap === 106 || gap === 107));
  assert.ok(
    result
      .slice(1)
      .every((tick, index) => indexFor.get(tick.value) - indexFor.get(result[index].value) === 20)
  );
});

test("future minute and monthly positions stay bounded, uniform, and contain no market bars", () => {
  for (const [timeframe, step] of [
    ["1m", 60000],
    ["1M", null]
  ]) {
    const data = Object.freeze([{ timestamp: Date.parse("2024-01-31T00:00:00Z") }]);
    const snapshot = JSON.stringify(data);
    const domain = projectedCalendarDomain(data, step);
    const from = timeframe === "1m" ? 200000 : 0;
    const result = new UniformAxisTicksCache().get(
      data,
      timeframe,
      options(data, {
        from,
        to: from + 100,
        spacing: 10,
        coordinate: (index) => (index - from) * 10
      })
    );
    assert.ok(result.length > 0 && result.length < 50);
    assert.ok(result.every((tick) => tick.value <= domain.end));
    assert.ok(
      result.every((tick) => {
        const index = Math.round(tick.coord / 10 + from);
        return index % 8 === 0 && domain.timestamp(index) === tick.value;
      })
    );
    assert.equal(JSON.stringify(data), snapshot);
  }
});

test("large font changes density, while invalid geometry and out-of-horizon views produce no marks", () => {
  const data = bars("2026-01-01T00:00:00Z", 100);
  const cache = new UniformAxisTicksCache();
  const normal = realTicks(cache.get(data, "1d", options(data)), data);
  const large = realTicks(cache.get(data, "1d", options(data, { fontSize: 22 })), data);
  assertUniform(normal, data, 4, 80);
  assertUniform(large, data, 8, 160);
  for (const changes of [
    { from: NaN },
    { to: -1 },
    { width: 0 },
    { spacing: 0 },
    { from: 1e9, to: 1e9 + 1, coordinate: (i) => (i - 1e9) * 20 }
  ])
    assert.deepEqual(cache.get(data, "1d", options(data, changes)), []);
});

test("Lightweight uses the same calendar marks for grid/axis and preserves boundaries on invalidate", () => {
  const { lightweightCalendar } = load("charts/lightweight-calendar.ts");
  let data = bars("2026-01-06T00:00:00Z", 120),
    start = 20;
  const grid = [],
    labels = [];
  const context = {
    save() {},
    restore() {},
    scale() {},
    setLineDash() {},
    beginPath() {},
    stroke() {},
    lineTo() {},
    moveTo(x) {
      grid.push(x - 0.5);
    },
    fillText(text, x) {
      labels.push({ text, x });
    }
  };
  const chart = {
    timeScale: () => ({
      options: () => ({ barSpacing: 20 }),
      getVisibleLogicalRange: () => ({ from: start, to: start + 40 }),
      logicalToCoordinate: (index) => (index - start) * 20
    })
  };
  const binding = lightweightCalendar(
    chart,
    { timeframe: "1d", settings: { grid: true }, locale: "en", timeZone: "UTC" },
    () => data
  );
  const paint = () => {
    grid.length = 0;
    labels.length = 0;
    binding.paintGrid(context, 800, 400, 1);
    binding
      .timeAxisPaneViews()[0]
      .renderer()
      .draw({
        useBitmapCoordinateSpace: (draw) =>
          draw({
            context,
            horizontalPixelRatio: 1,
            verticalPixelRatio: 1,
            bitmapSize: { width: 800, height: 28 }
          })
      });
    assert.deepEqual(
      grid,
      labels.map((label) => label.x)
    );
    assert.ok(labels.some(({ text }) => text === "Feb"));
    assert.ok(labels.some(({ text }) => text === "Mar"));
    assert.ok(labels.every(({ text }) => /^\d{4}$|^[A-Z][a-z]{2}$/.test(text)));
    return grid.slice();
  };
  const before = paint().filter((x) => x >= 0 && x <= 800);
  data = [...bars("2026-01-01T00:00:00Z", 5), ...data];
  start += 5;
  binding.invalidate();
  assert.deepEqual(
    paint().filter((x) => x >= 0 && x <= 800),
    before
  );
  binding.dispose();
  grid.length = 0;
  binding.paintGrid(context, 800, 400, 1);
  assert.deepEqual(grid, []);
});
