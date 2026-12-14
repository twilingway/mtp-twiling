import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { marketCalendarAxisDisplay } = load("i18n/market-calendar-axis.ts");
const { calendarAxisDisplay } = load("i18n/calendar-axis.ts");
const { TradingViewAxisTicksCache, tradingViewTimeWeight } = load(
  "model/intervals/tradingview-axis-ticks.ts"
);
const zones = ["UTC", "Europe/Moscow", "America/New_York"];
const instant = (date) => Date.parse(date);
const candles = (dates) => dates.map((date) => ({ timestamp: instant(date) }));
const formatter = (row, timeZone, timeframe = "10m") =>
  marketCalendarAxisDisplay(timeframe, { locale: "en", timeZone }, row);
const fields = (parts) => ({ ...parts });
const dateLabels = (data, display, timeframe = "10m") => {
  const ticks = new TradingViewAxisTicksCache().get(data, timeframe, {
    revision: 1,
    from: 0,
    to: data.length - 1,
    width: 1000,
    spacing: 80,
    coordinate: (index) => index * 80,
    display
  });
  return Array.from(ticks)
    .filter((tick) => tick.value <= data.at(-1).timestamp && !tick.text.includes(":"))
    .map(({ value, text }) => [value, text]);
};

test("Bybit/OKX and legacy crypto keep UTC trading-day/month/year labels across view zones", () => {
  const data = candles([
    "2025-12-31T23:50:00Z",
    "2026-01-01T00:00:00Z",
    "2026-01-01T00:10:00Z",
    "2026-01-01T23:50:00Z",
    "2026-01-02T00:00:00Z",
    "2026-01-31T23:50:00Z",
    "2026-02-01T00:00:00Z",
    "2026-02-01T00:10:00Z"
  ]);
  const unchanged = JSON.stringify(data);
  for (const row of [
    { providerRef: { provider: "bybit", category: "spot", symbol: "BTCUSDT" } },
    { providerRef: { provider: "okx", category: "spot", symbol: "BTC-USDT" } },
    {
      providerRef: { provider: "bybit", category: "linear", symbol: "XAUTUSDT" },
      assetClass: "commodity"
    },
    { type: "crypto" },
    { assetClass: "crypto" }
  ]) {
    const expected = dateLabels(data, formatter(row, "UTC"));
    for (const zone of zones) {
      const actual = formatter(row, zone);
      assert.deepEqual(dateLabels(data, actual), expected);
      assert.ok(
        expected.some(
          ([value, text]) => value === instant("2026-01-01T00:00:00Z") && text === "2026"
        )
      );
      assert.ok(
        expected.some(
          ([value, text]) => value === instant("2026-01-02T00:00:00Z") && text === "Jan 2"
        )
      );
      assert.ok(
        expected.some(
          ([value, text]) => value === instant("2026-02-01T00:00:00Z") && text === "Feb"
        )
      );
      assert.deepEqual(fields(actual.parts(instant("2026-01-01T00:00:00Z"))), {
        year: 2026,
        month: 1,
        day: 1,
        hour: 0,
        minute: 0
      });
    }
  }
  assert.equal(JSON.stringify(data), unchanged);
});

test("crypto clock text follows the viewer while UTC calendar parts stay together", () => {
  const row = { type: "crypto" };
  const value = instant("2026-01-01T00:00:00Z");
  for (const [zone, clock] of [
    ["UTC", "00:00"],
    ["Europe/Moscow", "03:00"],
    ["America/New_York", "19:00"]
  ]) {
    const actual = formatter(row, zone);
    assert.equal(actual.clock(value), clock);
    assert.equal(actual.year(value), "2026");
    assert.equal(actual.day(value), "Jan 1");
    assert.equal(actual.parts(value).hour, 0);
    const partsForData = actual.partsForData([{ timestamp: value }]);
    assert.deepEqual(fields(partsForData(value, 0)), fields(actual.parts(value)));
  }
});

test("MOEX's first actual 07:00/10:00/later candle starts a new day, including a weekend gap", () => {
  // Synthetic loaded candles exercise session gaps; these dates are not an exchange schedule.
  const data = candles([
    "2026-03-05T20:50:00Z", // Thursday 23:50 Moscow
    "2026-03-06T04:00:00Z", // Friday 07:00 Moscow
    "2026-03-06T04:10:00Z",
    "2026-03-06T20:50:00Z",
    "2026-03-09T07:00:00Z", // Monday 10:00 Moscow; no weekend candles
    "2026-03-09T07:10:00Z",
    "2026-03-09T20:50:00Z",
    "2026-03-10T09:20:00Z", // First loaded candle at 12:20 Moscow
    "2026-03-10T09:30:00Z"
  ]);
  const original = JSON.stringify(data);
  for (const row of [
    { realExchange: "REAL_EXCHANGE_MOEX" },
    { exchange: "MOEX" },
    { exchange: "moex_morning" },
    { classCode: "TQBR" },
    { classCode: "TQTF" }
  ]) {
    const expected = dateLabels(data, formatter(row, "UTC"));
    for (const zone of zones) {
      const actual = formatter(row, zone);
      assert.deepEqual(dateLabels(data, actual), expected);
      for (const start of ["2026-03-06T04:00:00Z", "2026-03-09T07:00:00Z", "2026-03-10T09:20:00Z"])
        assert.ok(
          expected.some(([value]) => value === instant(start)),
          `${JSON.stringify(row)} ${zone} ${start}`
        );
      const evening = actual.parts(instant("2026-03-06T20:50:00Z"));
      assert.deepEqual(fields(evening), { year: 2026, month: 3, day: 6, hour: 23, minute: 50 });
      assert.equal(actual.day(instant("2026-03-06T20:50:00Z")), "Mar 6");
      assert.ok(!expected.some(([value]) => value === instant("2026-03-06T20:50:00Z")));
    }
  }
  const nextViewerDate = formatter({ exchange: "MOEX" }, "Europe/Astrakhan");
  const evening = instant("2026-03-06T20:50:00Z");
  assert.equal(nextViewerDate.clock(evening), "00:50");
  assert.equal(nextViewerDate.parts(evening).day, 6);
  assert.equal(nextViewerDate.day(evening), "Mar 6");
  assert.equal(JSON.stringify(data), original);
});

test("MOEX month/year labels use the first loaded market-date candle regardless of view zone", () => {
  const data = candles([
    "2025-12-30T20:50:00Z",
    "2025-12-31T04:00:00Z",
    "2025-12-31T20:50:00Z",
    "2026-01-05T07:00:00Z",
    "2026-01-05T20:50:00Z",
    "2026-02-02T04:00:00Z"
  ]);
  const row = { exchange: "moex_close" };
  const expected = dateLabels(data, formatter(row, "UTC"));
  for (const zone of zones) assert.deepEqual(dateLabels(data, formatter(row, zone)), expected);
  assert.ok(
    expected.some(([value, text]) => value === instant("2026-01-05T07:00:00Z") && text === "2026")
  );
  assert.ok(
    expected.some(([value, text]) => value === instant("2026-02-02T04:00:00Z") && text === "Feb")
  );
  const moscow = formatter(row, "America/New_York");
  assert.equal(moscow.clock(instant("2026-01-05T07:00:00Z")), "02:00");
  assert.equal(moscow.parts(instant("2026-01-05T07:00:00Z")).hour, 10);
});

test("unknown venue preserves timezone fallback and class-code inference respects explicit foreign metadata", () => {
  const value = instant("2026-01-01T00:10:00Z");
  for (const row of [
    undefined,
    {},
    { currency: "rub", ticker: "SBER" },
    { classCode: "TQBR", exchange: "NASDAQ" },
    { classCode: "TQTF", realExchange: "REAL_EXCHANGE_NYSE" },
    { classCode: "TQBR", realExchange: "REAL_EXCHANGE_DEALER" }
  ]) {
    for (const zone of zones) {
      const actual = formatter(row, zone);
      const fallback = calendarAxisDisplay("10m", { locale: "en", timeZone: zone });
      assert.deepEqual(fields(actual.parts(value)), fields(fallback.parts(value)));
      assert.equal(actual.day(value), fallback.day(value));
      assert.equal(actual.clock(value), fallback.clock(value));
    }
  }
  const inferred = formatter(
    { classCode: "tqbr", exchange: "unknown", realExchange: "REAL_EXCHANGE_UNSPECIFIED" },
    "UTC"
  );
  assert.equal(inferred.parts(value).hour, 3);
  const cryptoWins = formatter(
    {
      providerRef: { provider: "okx", category: "spot", symbol: "BTC-USDT" },
      exchange: "MOEX",
      classCode: "TQBR"
    },
    "Europe/Moscow"
  );
  assert.equal(cryptoWins.parts(value).hour, 0);
});

test("D/W/M business-date parts and labels stay UTC while clock callbacks remain user-local", () => {
  const value = instant("2026-01-01T00:00:00Z");
  for (const timeframe of ["1d", "1w", "1M"]) {
    for (const row of [undefined, { type: "crypto" }, { realExchange: "REAL_EXCHANGE_MOEX" }]) {
      const actual = formatter(row, "America/New_York", timeframe);
      assert.deepEqual(fields(actual.parts(value)), {
        year: 2026,
        month: 1,
        day: 1,
        hour: 0,
        minute: 0
      });
      assert.equal(actual.year(value), "2026");
      assert.equal(actual.month(value), "Jan");
      assert.equal(actual.day(value), "Jan 1");
      assert.equal(actual.clock(value), "19:00");
    }
  }
});

test("calendar parts and cached data parts use a coherent market clock, not mixed dates/hours", () => {
  for (const [row, before, now, expectedWeight] of [
    [{ type: "crypto" }, "2025-12-31T23:50:00Z", "2026-01-01T00:00:00Z", 70],
    [{ exchange: "MOEX" }, "2026-01-31T20:50:00Z", "2026-02-02T04:00:00Z", 60],
    [{ exchange: "MOEX" }, "2026-03-06T20:50:00Z", "2026-03-09T07:00:00Z", 50]
  ]) {
    const data = candles([before, now]);
    for (const zone of zones) {
      const actual = formatter(row, zone);
      const parts = actual.partsForData(data);
      assert.equal(
        tradingViewTimeWeight(parts(data[1].timestamp, 1), parts(data[0].timestamp, 0)),
        expectedWeight
      );
      assert.deepEqual(
        fields(parts(data[1].timestamp, 1)),
        fields(actual.parts(data[1].timestamp))
      );
      data[1] = { timestamp: instant(now) + 10 * 60_000 };
      assert.deepEqual(
        fields(parts(data[1].timestamp, 1)),
        fields(actual.parts(data[1].timestamp))
      );
      data[1] = { timestamp: instant(now) };
    }
  }
});
