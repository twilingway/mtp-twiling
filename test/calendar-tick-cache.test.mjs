import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";
import { nativeFixture } from "./native-technical-fixture.mjs";

const source = sourceLoader();
const axis = source("model/intervals/axis-ticks.ts");
const { calendarAxisDisplay } = source("i18n/calendar-axis.ts");
const { projectedCalendarDomain } = source("model/intervals/projected-time.ts");
const bars = (start, count, step = 1800000) =>
  Array.from({ length: count }, (_, index) => ({ timestamp: Date.parse(start) + index * step }));
function instrument() {
  let calculations = 0;
  const load = sourceLoader({
    "model/intervals/axis-ticks.ts": {
      ...axis,
      calendarAxisTicks: (...args) => {
        calculations++;
        return axis.calendarAxisTicks(...args);
      }
    }
  });
  return {
    load,
    Cache: load("model/intervals/axis-ticks-cache.ts").CalendarAxisTicksCache,
    count: () => calculations
  };
}
const optionsFor = (data, timeframe = "30m", timeZone = "Europe/Moscow") => ({
  revision: 0,
  from: 0,
  to: data.length - 1,
  width: 800,
  coordinate: (index) => (index * 800) / Math.max(1, data.length),
  display: calendarAxisDisplay(timeframe, { timeZone, locale: "ru" })
});
function canonicalReference(data, timeframe, options) {
  if (!data.length) return [];
  const first = Math.max(0, Math.floor(options.from));
  const origin = options.coordinate(first);
  const spacing = options.spacing ?? options.coordinate(first + 1) - origin;
  if (!Number.isFinite(spacing) || spacing <= 0)
    return axis.calendarAxisTicks(data, timeframe, options);
  const domain = projectedCalendarDomain(
    data,
    timeframe === "1M"
      ? null
      : Number.parseInt(timeframe) *
          (timeframe.endsWith("w")
            ? 604800000
            : timeframe.endsWith("d")
              ? 86400000
              : timeframe.endsWith("h")
                ? 3600000
                : 60000)
  );
  return axis
    .calendarAxisTicks(data, timeframe, {
      ...options,
      from: 0,
      to: domain.lastIndex,
      width: (domain.lastIndex + 1) * spacing,
      coordinate: (index) => index * spacing
    })
    .map((tick) => ({
      ...tick,
      coord: options.exactCoordinates
        ? options.coordinate(tick.coord / spacing)
        : origin + (tick.coord / spacing - first) * spacing
    }))
    .filter((tick) => tick.coord >= -options.width && tick.coord <= 2 * options.width);
}
function assertTicks(actual, expected) {
  assert.deepEqual(
    Array.from(actual, ({ value, text }) => ({ value, text })),
    Array.from(expected, ({ value, text }) => ({ value, text }))
  );
  for (let index = 0; index < actual.length; index++)
    assert.ok(Math.abs(actual[index].coord - expected[index].coord) < 1e-7);
}

test("canonical cache preserves DST, Kathmandu, D/W/M and future calendar semantics", () => {
  const monthly = Array.from({ length: 20 }, (_, index) => ({
    timestamp: Date.UTC(2025, index, 1)
  }));
  const cases = [
    ["30m", "America/New_York", bars("2026-03-07T00:00:00Z", 180)],
    ["30m", "America/New_York", bars("2026-10-31T00:00:00Z", 180)],
    ["2m", "Asia/Kathmandu", bars("2026-03-03T00:00:00Z", 800, 120000)],
    ["1d", "America/New_York", bars("2025-12-01T00:00:00Z", 100, 86400000)],
    ["1w", "Europe/Moscow", bars("2025-01-01T00:00:00Z", 80, 604800000)],
    ["1M", "Europe/Moscow", monthly]
  ];
  for (const [timeframe, zone, data] of cases) {
    const { Cache } = instrument();
    const cache = new Cache();
    for (const locale of ["ru", "en"]) {
      const options = {
        ...optionsFor(data, timeframe, zone),
        to: data.length + 160,
        coordinate: (index) => (index * 800) / (data.length + 160),
        display: calendarAxisDisplay(timeframe, { timeZone: zone, locale })
      };
      const expected = canonicalReference(data, timeframe, options);
      const actual = cache.get(data, timeframe, options);
      assertTicks(actual, expected);
      assert.equal(
        cache.get(data, timeframe, { ...options, coordinate: options.coordinate.bind(null) }),
        actual
      );
      const whitespace = {
        ...options,
        from: data.length + 1,
        to: data.length + 8,
        coordinate: (index) => ((index - data.length - 1) * 800) / 7
      };
      assertTicks(
        cache.get(data, timeframe, whitespace),
        canonicalReference(data, timeframe, whitespace)
      );
    }
  }
});

test("pan reprojects the canonical atlas without walking dates; semantic changes invalidate", () => {
  const data = bars("2026-01-01T00:00:00Z", 240);
  const { Cache, count } = instrument();
  const cache = new Cache();
  let options = optionsFor(data);
  const first = cache.get(data, "30m", options);
  const noWalk = new Proxy(data, {
    get(target, key) {
      if (typeof key === "string" && /^\d+$/.test(key)) assert.fail("cache hit walked a timestamp");
      return Reflect.get(target, key);
    }
  });
  assert.equal(
    cache.get(noWalk, "30m", { ...options, coordinate: (index) => (index * 800) / 240 }),
    first
  );
  assert.equal(count(), 1);
  for (const change of [
    { from: -0.000000001 },
    { to: 239.000000001 },
    { width: 800.000000001 },
    { coordinate: (index) => (index * 800) / 240 + 0.000000001 }
  ]) {
    options = { ...options, ...change };
    const before = count();
    assertTicks(cache.get(noWalk, "30m", options), canonicalReference(data, "30m", options));
    assert.equal(count(), before, "pan and tiny geometry changes only project prepared marks");
  }
  for (const change of [
    { coordinate: (index) => index * (800 / 240 + 0.000000001) },
    { coordinate: (index) => -index * (800 / 240 + 0.000000001) },
    { display: calendarAxisDisplay("30m", { timeZone: "Asia/Kathmandu", locale: "en" }) },
    { revision: 1 }
  ]) {
    options = { ...options, ...change };
    const before = count();
    assertTicks(cache.get(data, "30m", options), canonicalReference(data, "30m", options));
    assert.equal(count(), before + 1);
  }
  const before = count();
  cache.get(data, "1d", options);
  assert.equal(count(), before + 1, "timeframe is part of the key");
  cache.get(data, "30m", options);
  assert.equal(count(), before + 2, "only the most recent result is retained");
  cache.clear();
  cache.get(data, "30m", options);
  assert.equal(count(), before + 3);
});

test("explicit revision covers interior timestamp changes, append, prepend and empty data", () => {
  let data = bars("2026-01-01T00:00:00Z", 240);
  const { Cache, count } = instrument();
  const cache = new Cache();
  let options = optionsFor(data);
  const first = cache.get(data, "30m", options);
  data[120] = { ...data[120], open: 4, high: 5, low: 3, close: 4, volume: 999 };
  assert.equal(cache.get(data, "30m", options), first);
  assert.equal(count(), 1);
  for (const next of [
    data.map((bar, index) => (index === 120 ? { ...bar, timestamp: bar.timestamp + 60000 } : bar)),
    [...data, { timestamp: data.at(-1).timestamp + 1800000 }],
    [{ timestamp: data[0].timestamp - 1800000 }, ...data],
    []
  ]) {
    data = next;
    options = { ...options, revision: options.revision + 1 };
    assertTicks(cache.get(data, "30m", options), canonicalReference(data, "30m", options));
  }
  assert.equal(count(), 5);
  const valid = bars("2026-01-01T00:00:00Z", 240);
  cache.get(valid, "30m", options);
  const before = count();
  for (const coordinate of [() => NaN, () => Infinity, () => 0])
    assert.deepEqual(cache.get(valid, "30m", { ...options, coordinate }), []);
  cache.get(valid, "30m", options);
  assert.equal(count(), before + 4, "invalid projection releases the previous result");
});

test("120 pan frames reuse semantic ticks while month and year boundaries cross both edges", () => {
  const data = bars("2024-01-01T00:00:00Z", 1000, 86400000);
  const { Cache, count } = instrument();
  const cache = new Cache();
  const baseOptions = optionsFor(data, "1d");
  const noWalk = new Proxy(data, {
    get(target, key) {
      if (typeof key === "string" && /^\d+$/.test(key))
        assert.fail("pan visited a market timestamp");
      return Reflect.get(target, key);
    }
  });
  let previous;
  for (let frame = 0; frame <= 120; frame++) {
    const options = {
      ...baseOptions,
      from: 300 + frame / 3,
      to: 380 + frame / 3,
      width: 480,
      spacing: 6,
      coordinate: (index) => (index - 300) * 6 - frame * 2
    };
    const ticks = cache.get(frame ? noWalk : data, "1d", options);
    if (previous) {
      const current = new Map(ticks.map((tick) => [tick.value, tick]));
      for (const tick of previous)
        if (tick.coord >= 0 && tick.coord <= 480) {
          assert.ok(current.has(tick.value), "a line crossing the edge remains in overscan");
          assert.ok(Math.abs(current.get(tick.value).coord - tick.coord + 2) < 1e-8);
        }
    }
    previous = ticks;
  }
  assert.equal(count(), 1, "120 moving frames do not derive dates or select collisions again");
});

test("future reserve refills preserve the globally selected dates already on screen", () => {
  const data = bars("2025-11-01T00:00:00Z", 60, 86400000);
  const { Cache, count } = instrument();
  const cache = new Cache();
  const display = calendarAxisDisplay("1d", { locale: "en", timeZone: "UTC" });
  for (let from = 0; from < 320; from += 8) {
    const options = {
      revision: 0,
      display,
      from,
      to: from + 40,
      width: 160,
      spacing: 4,
      coordinate: (index) => (index - from) * 4
    };
    assertTicks(cache.get(data, "1d", options), canonicalReference(data, "1d", options));
  }
  assert.ok(count() > 1, "the future atlas actually crossed refill thresholds");
  assert.ok(count() < 12, "future reserve is reused across consecutive pan frames");
});

test("fractional KLine spacing retains native per-tick floor phase without date scans", () => {
  const data = bars("2026-01-01T00:00:00Z", 1000, 3600000);
  const { Cache, count } = instrument();
  const cache = new Cache();
  let phase = 0.1;
  const options = {
    ...optionsFor(data, "1h"),
    from: 300,
    to: 380,
    width: 500,
    spacing: 6.3,
    exactCoordinates: true,
    coordinate: (index) => Math.floor((index - 300) * 6.3 + phase)
  };
  const first = cache.get(data, "1h", options);
  phase = 0.6;
  const next = cache.get(data, "1h", options);
  assert.equal(count(), 1);
  assert.equal(
    options.coordinate(300),
    0,
    "the origin alone cannot detect this native phase change"
  );
  let changed = 0;
  const before = new Map(first.map((tick) => [tick.value, tick.coord]));
  for (const tick of next) {
    const logical = (tick.value - data[0].timestamp) / 3600000;
    assert.equal(tick.coord, options.coordinate(logical));
    if (before.has(tick.value) && before.get(tick.value) !== tick.coord) changed++;
  }
  assert.ok(changed > 0);
});

test("initial high-zoom minute future capture is bounded to reserve instead of nine months", () => {
  const data = bars("2026-01-01T00:00:00Z", 1, 60000);
  const base = calendarAxisDisplay("1m", { locale: "en", timeZone: "America/New_York" });
  let calls = 0;
  const instants = new Set();
  const display = {
    year: base.year,
    month: base.month,
    day: base.day,
    clock: base.clock,
    parts(instant) {
      calls++;
      instants.add(instant);
      return base.parts(instant);
    }
  };
  const { Cache } = instrument();
  const ticks = new Cache().get(data, "1m", {
    revision: 0,
    from: 0,
    to: 20,
    width: 480,
    spacing: 24,
    coordinate: (index) => index * 24,
    display
  });
  assert.ok(ticks.length > 3);
  // The iterator also probes neighbours/month/day boundaries. Their calls scale with the
  // captured three-screen prefix and priority guard, rather than the 390,000-minute horizon.
  const capturedSlots = Math.ceil((3 * 480 + 512) / 24) + 3;
  assert.ok(instants.size <= capturedSlots, `distinct projected dates: ${instants.size}`);
  assert.ok(calls <= 8 * capturedSlots, `lazy high-zoom future parts calls: ${calls}`);
});

test("far-future high-zoom refills visit only the guarded suffix after first preparation", () => {
  const data = bars("2026-01-01T00:00:00Z", 1, 60000);
  const base = calendarAxisDisplay("1m", { locale: "en", timeZone: "America/New_York" });
  const instants = new Set();
  let calls = 0;
  const display = {
    year: base.year,
    month: base.month,
    day: base.day,
    clock: base.clock,
    parts(instant) {
      calls++;
      instants.add(instant);
      return base.parts(instant);
    }
  };
  const { Cache, count } = instrument();
  const cache = new Cache();
  const width = 240,
    spacing = 24,
    advance = 25;
  const options = (from) => ({
    revision: 0,
    display,
    from,
    to: from + width / spacing,
    width,
    spacing,
    coordinate: (index) => (index - from) * spacing
  });
  cache.get(data, "1m", options(5000));
  assert.ok(
    instants.size > 5000,
    "first distant preparation establishes the canonical prefix once"
  );
  const tailSlots = advance + Math.ceil(512 / spacing) + 6;
  for (let frame = 1; frame <= 20; frame++) {
    instants.clear();
    calls = 0;
    const ticks = cache.get(data, "1m", options(5000 + frame * advance));
    assert.ok(ticks.length > 2);
    assert.ok(instants.size <= tailSlots, `refill ${frame}: ${instants.size} distinct dates`);
    assert.ok(calls <= 8 * tailSlots, `refill ${frame}: ${calls} parts probes`);
  }
  assert.equal(count(), 21, "the bound covers twenty actual atlas extensions, not just cache hits");
});

test("seeded suffixes match fresh global selection through year/month, DST and fractional zones", () => {
  const cases = [
    ["1d", "UTC", "2025-11-01T00:00:00Z", 86400000],
    ["30m", "America/New_York", "2026-03-07T00:00:00Z", 1800000],
    ["30m", "America/New_York", "2026-10-31T00:00:00Z", 1800000],
    ["2m", "Asia/Kathmandu", "2026-03-03T00:00:00Z", 120000]
  ];
  const { Cache } = instrument();
  for (const [timeframe, timeZone, start, step] of cases)
    for (const spacing of [0.2, 80 / 30, 24, 80]) {
      const data = bars(start, 15, step);
      const display = calendarAxisDisplay(timeframe, { locale: "en", timeZone });
      const cache = new Cache();
      const width = 160;
      const advance = Math.ceil((width + 128) / spacing);
      for (let frame = 0; frame < 8; frame++) {
        const from = frame * advance;
        const options = {
          revision: 0,
          display,
          from,
          to: from + width / spacing,
          width,
          spacing,
          coordinate: (index) => (index - from) * spacing
        };
        const actual = cache.get(data, timeframe, options);
        const expected = new Cache().get(data, timeframe, options);
        try {
          assertTicks(actual, expected);
        } catch (error) {
          error.message = `${timeframe}/${timeZone}/spacing=${spacing}/frame=${frame}: ${error.message}`;
          throw error;
        }
      }
    }
});

test("protected-prefix seeds are deduplicated and their full label width constrains suffix cells", () => {
  const data = bars("2026-01-01T00:00:00Z", 20, 86400000);
  const seed = { value: data[9].timestamp, coord: 216, text: "A deliberately long prefix label" };
  const ticks = axis.calendarAxisTicks(data, "1d", {
    from: 10,
    to: 19,
    width: 500,
    spacing: 24,
    coordinate: (index) => index * 24,
    seedTicks: [seed, seed]
  });
  assert.equal(ticks.filter((tick) => tick.value === seed.value).length, 1);
  for (const tick of ticks)
    if (tick.value !== seed.value)
      assert.ok(
        Math.abs(tick.coord - seed.coord) >=
          Math.max(56, (tick.text.length + seed.text.length) * 3.5)
      );
});

function canvas() {
  const calls = [];
  return {
    calls,
    save() {},
    restore() {},
    scale() {},
    setLineDash() {},
    beginPath() {},
    stroke() {
      calls.push(["stroke"]);
    },
    moveTo(x, y) {
      calls.push(["move", x, y]);
    },
    lineTo(x, y) {
      calls.push(["line", x, y]);
    },
    measureText: (text) => ({ width: text.length * 6 }),
    fillText(text, x, y) {
      calls.push(["text", text, x, y]);
    },
    clearRect() {
      calls.length = 0;
    }
  };
}

test("shared binding derives grid+axis once, but paints every cleared Y/DPR/height frame", () => {
  const data = bars("2025-01-01T00:00:00Z", 15094);
  let dateCalls = 0;
  const load = sourceLoader({
    "i18n/calendar-axis.ts": {
      calendarAxisDisplay: (...args) => {
        const display = calendarAxisDisplay(...args);
        return {
          ...display,
          parts: (...values) => {
            dateCalls++;
            return display.parts(...values);
          }
        };
      }
    }
  });
  const { lightweightCalendar } = load("charts/lightweight-calendar.ts");
  let shift = 0;
  const chart = {
    timeScale: () => ({
      getVisibleLogicalRange: () => ({ from: 0, to: data.length - 1 }),
      logicalToCoordinate: (index) => (index * 800) / data.length + shift
    })
  };
  const binding = lightweightCalendar(
    chart,
    {
      timeframe: "30m",
      settings: { grid: true },
      locale: "ru",
      timeZone: "Europe/Moscow"
    },
    () => data
  );
  const grid = canvas(),
    axisCanvas = canvas();
  const paint = (height, ratio) => {
    grid.clearRect();
    axisCanvas.clearRect();
    binding.paintGrid(grid, 800, height, ratio);
    binding
      .timeAxisPaneViews()[0]
      .renderer()
      .draw({
        useBitmapCoordinateSpace: (draw) =>
          draw({
            context: axisCanvas,
            horizontalPixelRatio: ratio,
            verticalPixelRatio: ratio,
            bitmapSize: { width: 800 * ratio, height: 28 * ratio }
          })
      });
    assert.ok(grid.calls.some(([kind]) => kind === "stroke"));
    assert.ok(axisCanvas.calls.some(([kind]) => kind === "text"));
    assert.ok(grid.calls.filter(([kind]) => kind === "line").every(([, , y]) => y === height));
  };
  paint(708, 2.75);
  const preparedCalls = dateCalls;
  assert.ok(preparedCalls > 0);
  for (let index = 0; index < 10; index++) paint(600 + index, index % 2 ? 1 : 2.75);
  assert.equal(
    dateCalls,
    preparedCalls,
    "Y/height/DPR repaint must not format prepared dates again"
  );
  data[0] = { ...data[0], close: 123, volume: 456 };
  paint(700, 1);
  assert.equal(dateCalls, preparedCalls);
  shift = 0.000000001;
  paint(700, 1);
  assert.equal(dateCalls, preparedCalls, "pan retains prepared uniform marks");
  binding.invalidate();
  paint(700, 1);
  assert.ok(dateCalls > preparedCalls);
  const invalidatedCalls = dateCalls;
  binding.dispose();
  grid.clearRect();
  axisCanvas.clearRect();
  binding.paintGrid(grid, 800, 700, 1);
  binding
    .timeAxisPaneViews()[0]
    .renderer()
    .draw({
      useBitmapCoordinateSpace: (draw) =>
        draw({
          context: axisCanvas,
          horizontalPixelRatio: 1,
          verticalPixelRatio: 1,
          bitmapSize: { width: 800, height: 28 }
        })
    });
  assert.equal(
    dateCalls,
    invalidatedCalls,
    "stale views cannot repopulate the cache after dispose"
  );
  assert.deepEqual(grid.calls, []);
  assert.deepEqual(axisCanvas.calls, []);
});

test("real adapter invalidates setData and temporal insertions but retains same-time OHLC updates", () => {
  const fixture = nativeFixture("lightweight");
  const { TradingViewAxisTicksCache } = fixture.load("model/intervals/tradingview-axis-ticks.ts");
  const original = TradingViewAxisTicksCache.prototype.clear;
  let clears = 0;
  TradingViewAxisTicksCache.prototype.clear = function () {
    clears++;
    return original.call(this);
  };
  const data = bars("2026-01-01T00:00:00Z", 240, 86400000).map((bar) => ({
    ...bar,
    open: 100,
    high: 110,
    low: 90,
    close: 105,
    volume: 1000
  }));
  try {
    fixture.adapter.setData(data, false);
    assert.equal(clears, 1);
    fixture.adapter.updateBar({ ...data.at(-1), close: 106, volume: 2000 });
    fixture.adapter.updateBar({ ...data[120], high: 111 });
    assert.equal(clears, 1, "existing last and historical timestamps retain the cache");
    fixture.adapter.updateBar({ ...data.at(-1), timestamp: data.at(-1).timestamp + 86400000 });
    fixture.adapter.updateBar({ ...data[0], timestamp: data[0].timestamp - 86400000 });
    assert.equal(clears, 3);
    fixture.adapter.setData(
      data.map((bar, index) =>
        index === 120 ? { ...bar, timestamp: bar.timestamp + 60000 } : bar
      ),
      false
    );
    assert.equal(
      clears,
      4,
      "interior timestamp replacement invalidates despite unchanged endpoints"
    );
    fixture.adapter.setData(data, false);
    assert.equal(clears, 5, "every setData invalidates, including restored timestamps");
    fixture.adapter.destroy();
    assert.equal(clears, 6);
  } finally {
    TradingViewAxisTicksCache.prototype.clear = original;
  }
});
