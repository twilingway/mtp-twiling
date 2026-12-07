import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { TBankClient } = load("services/tbank-client.ts");
const { PublicMarket } = load("services/market-public.ts");
const { MarketClient } = load("services/market-client.ts");
const { planHistoryRangeRequests, historyRangeCovered } = load(
  "services/history-range-revalidation.ts"
);
const NOW = Date.parse("2026-12-07T12:00:00Z"),
  MINUTE = 60_000,
  DAY = 86_400_000;
const RANGE = { from: NOW - 120 * MINUTE, to: NOW };
const OLD_RANGE = { from: NOW - 120 * MINUTE, to: NOW - 10 * MINUTE };
const bar = (timestamp, close = 11) => ({
  timestamp,
  open: 10,
  high: 12,
  low: 9,
  close,
  volume: 1
});
const bankBar = (timestamp, close = 11) => ({
  time: new Date(timestamp).toISOString(),
  open: { units: "10", nano: 0 },
  high: { units: "12", nano: 0 },
  low: { units: "9", nano: 0 },
  close: { units: String(close), nano: 0 },
  volume: "1"
});
const bybitBar = (timestamp) => [String(timestamp), "10", "12", "9", "11", "1", "11"];
const okxBar = (timestamp) => [String(timestamp), "10", "12", "9", "11", "1", "1", "11", "1"];
const row = (uid = "bank-uid", providerRef) => ({
  uid,
  symbol: providerRef ? uid : "SBER",
  ticker: providerRef?.symbol ?? "SBER",
  name: "Fixture",
  currency: "RUB",
  color: "#ffffff",
  mark: "S",
  figi: null,
  step: 0.01,
  price: null,
  previousClose: null,
  availability: "available",
  ...(providerRef ? { providerRef } : {})
});

function freezeClock(t, online = true) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine: online } });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "navigator", descriptor);
    else delete globalThis.navigator;
  });
  t.mock.method(Date, "now", () => NOW);
  t.mock.method(globalThis, "fetch", () => {
    throw new Error("Actual network is forbidden");
  });
}

function cacheFixture(cached = [], coverage = []) {
  const writes = [],
    reads = [];
  let coverageReads = 0;
  const cache = {
    loadHistory: async (...identity) => {
      reads.push(identity);
      return structuredClone(cached);
    },
    loadCoverage: async () => {
      coverageReads++;
      return structuredClone(coverage);
    },
    saveHistory: async (...args) => {
      writes.push(structuredClone(args));
    },
    loadMarket: async () => undefined,
    loadWatchlist: async () => [],
    loadCatalog: async () => undefined,
    saveMarket: async () => {},
    saveWatchlist: async () => {},
    saveWatchlistSnapshot: async () => {},
    saveCatalog: async () => {}
  };
  return { cache, writes, reads, coverageReads: () => coverageReads };
}

function bankFixture({ cached = [], coverage = [], respond, authenticated = true } = {}) {
  const storage = cacheFixture(cached, coverage),
    calls = [];
  const client = new TBankClient("fixture-token", "Fixture", storage.cache, "device");
  client.owner = "device";
  client.authenticated = authenticated;
  client.rows = [row()];
  let selections = 0;
  client.subscribeCandles = () => {
    selections++;
  };
  client.request = async (service, method, body, signal) => {
    assert.equal(service, "MarketDataService");
    assert.equal(method, "GetCandles");
    signal?.throwIfAborted();
    calls.push(body);
    const candles = respond
      ? await respond(body, calls.length, signal)
      : [bankBar(Date.parse(body.from))];
    return { candles };
  };
  return {
    ...storage,
    client,
    calls,
    selections: () => selections,
    read: (range = RANGE, options = {}) => client.candles("SBER", "1m", range, options, false)
  };
}

function publicFixture(provider, { cached = [], coverage = [], respond, online = true } = {}) {
  const storage = cacheFixture(cached, coverage),
    calls = [];
  const ref = { provider, category: "spot", symbol: provider === "okx" ? "BTC-USDT" : "BTCUSDT" };
  const instrument = row(`${provider}:spot:${ref.symbol}`, ref);
  const http = {
    get: async (path, params, signal) => {
      signal?.throwIfAborted();
      calls.push({ path, params });
      const rows = respond
        ? await respond(params, calls.length, signal)
        : [provider === "okx" ? okxBar(OLD_RANGE.from) : bybitBar(Number(params.start))];
      if (provider === "okx") {
        assert.equal(path, "/api/v5/market/history-candles");
        return rows;
      }
      assert.equal(path, "/v5/market/kline");
      return { time: NOW, result: { category: ref.category, symbol: ref.symbol, list: rows } };
    }
  };
  const market = new PublicMarket(
    () => "device",
    storage.cache,
    {
      quote() {},
      candle() {},
      notice() {},
      reconnect() {}
    },
    {
      http,
      okx: { http },
      online: () => online,
      stream: () => {
        throw new Error("History must not create live streams");
      }
    }
  );
  let selections = 0;
  market.select = () => {
    selections++;
  };
  return {
    ...storage,
    market,
    instrument,
    calls,
    selections: () => selections,
    read: (range = OLD_RANGE, options = {}) =>
      market.candles(instrument, "1m", range, options, false)
  };
}

test("bank revalidation bypasses full cached coverage and the 15-second recent shortcut", async (t) => {
  freezeClock(t);
  const cached = [bar(RANGE.from)],
    coverage = [{ ...RANGE, fetchedAt: NOW }];
  const f = bankFixture({ cached, coverage, respond: () => [bankBar(RANGE.from + MINUTE)] });
  const ordinary = await f.read();
  assert.equal(ordinary.requests, 0);
  assert.equal(ordinary.requestedRangeCovered, true);
  assert.equal(f.calls.length, 0);
  const restored = await f.read(RANGE, { revalidateRange: true });
  assert.equal(restored.requestedRangeCovered, true);
  assert.deepEqual(
    restored.candles.map((value) => value.timestamp),
    [RANGE.from, RANGE.from + MINUTE]
  );
  assert.equal(f.calls.length, 1);
  assert.equal(Date.parse(f.calls[0].from), RANGE.from);
  assert.equal(Date.parse(f.calls[0].to), RANGE.to);
  assert.equal(f.coverageReads(), 1, "Forced request does not read cached coverage");
  assert.equal(f.selections(), 0);
});

test("bank normal online load combines provider coverage with its completed fresh tail", async (t) => {
  freezeClock(t);
  const f = bankFixture({ coverage: [{ ...RANGE, fetchedAt: NOW - MINUTE }] });
  const result = await f.read();
  assert.equal(result.requests, 1);
  assert.equal(Date.parse(f.calls[0].from), NOW - 2 * MINUTE);
  assert.equal(result.requestedRangeCovered, true);
});

for (const provider of ["bybit", "okx"]) {
  test(`${provider} revalidates the bounded range despite cached coverage without selecting a feed`, async (t) => {
    freezeClock(t);
    const f = publicFixture(provider, { cached: [bar(OLD_RANGE.from)], coverage: [OLD_RANGE] });
    const ordinary = await f.read();
    assert.equal(ordinary.requests, 0);
    assert.equal(ordinary.requestedRangeCovered, true);
    const result = await f.read(OLD_RANGE, { revalidateRange: true });
    assert.equal(result.requestedRangeCovered, true);
    assert.equal(f.calls.length, 1);
    if (provider === "bybit") {
      assert.equal(Number(f.calls[0].params.start), OLD_RANGE.from);
      assert.equal(Number(f.calls[0].params.end), OLD_RANGE.to);
    } else assert.equal(Number(f.calls[0].params.after), OLD_RANGE.to + 1);
    assert.equal(f.coverageReads(), 1);
    assert.equal(f.writes.length, 1);
    assert.deepEqual(f.writes[0][4].from, OLD_RANGE.from);
    assert.deepEqual(f.writes[0][4].to, OLD_RANGE.to);
    assert.equal(f.selections(), 0);
  });

  test(`${provider} normal online load retains provider coverage plus completed fresh tail proof`, async (t) => {
    freezeClock(t);
    const f = publicFixture(provider, { coverage: [RANGE], respond: () => [] });
    const result = await f.read(RANGE);
    assert.equal(result.requests, 1);
    assert.equal(result.requestedRangeCovered, true);
  });

  test(`${provider} successful empty REST confirms range; offline cached result does not`, async (t) => {
    freezeClock(t);
    const empty = publicFixture(provider, { coverage: [OLD_RANGE], respond: () => [] });
    const result = await empty.read(OLD_RANGE, { revalidateRange: true });
    assert.equal(result.requestedRangeCovered, true);
    assert.deepEqual(result.candles, []);
    assert.equal(empty.calls.length, 1);
    assert.deepEqual(empty.writes[0][3], []);
    const offline = publicFixture(provider, { online: false, cached: [bar(OLD_RANGE.from)] });
    const cached = await offline.read(OLD_RANGE, { revalidateRange: true });
    assert.notEqual(cached.requestedRangeCovered, true);
    assert.equal(offline.calls.length, 0);
    assert.equal(offline.writes.length, 0);
    assert.deepEqual(cached.candles, [bar(OLD_RANGE.from)]);
  });

  test(`${provider} failure on a later native page cannot produce a range proof or coverage write`, async (t) => {
    freezeClock(t);
    const f = publicFixture(provider, {
      coverage: [OLD_RANGE],
      respond: (_params, page) => {
        if (page > 1) throw new Error("Later native page failed");
        return [
          provider === "okx" ? okxBar(OLD_RANGE.from + MINUTE) : bybitBar(OLD_RANGE.from + MINUTE)
        ];
      }
    });
    await assert.rejects(f.read(OLD_RANGE, { revalidateRange: true }), /Later native page failed/);
    assert.equal(f.calls.length, 2);
    assert.equal(f.writes.length, 0);
    assert.equal(f.selections(), 0);
  });
}

test("bank successful empty REST is covered, while offline and unauthenticated paths are not", async (t) => {
  freezeClock(t, false);
  const f = bankFixture({ cached: [bar(RANGE.from)], coverage: [RANGE], respond: () => [] });
  const offline = await f.read(RANGE, { revalidateRange: true });
  assert.notEqual(offline.requestedRangeCovered, true);
  assert.equal(f.calls.length, 0);
  globalThis.navigator.onLine = true;
  const empty = bankFixture({ coverage: [RANGE], respond: () => [] });
  const result = await empty.read(RANGE, { revalidateRange: true });
  assert.equal(result.requestedRangeCovered, true);
  assert.deepEqual(result.candles, []);
  assert.equal(empty.calls.length, 1);
  const unauthenticated = bankFixture({ authenticated: false, respond: () => [] });
  assert.notEqual(
    (await unauthenticated.read(RANGE, { revalidateRange: true })).requestedRangeCovered,
    true
  );
});

test("bank bounded multi-chunk revalidation cannot acknowledge a failed later chunk", async (t) => {
  freezeClock(t);
  const range = { from: NOW - 3 * DAY, to: NOW - 10 * MINUTE };
  const f = bankFixture({
    coverage: [range],
    respond: (body, page) => {
      if (page === 2) throw new Error("Later bank chunk failed");
      return [bankBar(Date.parse(body.from))];
    }
  });
  await assert.rejects(f.read(range, { revalidateRange: true }), /Later bank chunk failed/);
  assert.equal(f.calls.length, 2);
  assert.equal(f.writes.length, 1, "Only the fully completed earlier chunk may persist");
  assert.equal(Date.parse(f.calls[0].from), range.from);
  assert.equal(Date.parse(f.calls[0].to), range.from + DAY);
  assert.equal(f.selections(), 0);
});

test("loadCandles forwards revalidation without changing live leases; no-key cache-only cannot confirm", async (t) => {
  freezeClock(t);
  const bank = bankFixture({ coverage: [RANGE] });
  const client = new MarketClient("fixture-token", "Fixture", bank.cache, {
    owner: "device",
    bankFactory: () => bank.client
  });
  client.rows = bank.client.rows;
  t.after(() => client.close());
  const result = await client.loadCandles("SBER", "1m", RANGE, {
    uid: "bank-uid",
    revalidateRange: true
  });
  assert.equal(result.requestedRangeCovered, true);
  assert.equal(bank.calls.length, 1);
  assert.equal(bank.selections(), 0);
  const cache = cacheFixture([bar(RANGE.from)], [RANGE]);
  const noKey = new MarketClient(null, "Fixture", cache.cache, { owner: "device" });
  noKey.rows = [row()];
  t.after(() => noKey.close());
  const cached = await noKey.loadCandles("SBER", "1m", RANGE, {
    uid: "bank-uid",
    revalidateRange: true
  });
  assert.equal(cached.requests, 0);
  assert.notEqual(cached.requestedRangeCovered, true);
  assert.equal(cache.writes.length, 0);
});

test("purge/background-history abort fences a late bank REST result before storage writes", async (t) => {
  freezeClock(t);
  let release, entered;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const ready = new Promise((resolve) => {
    entered = resolve;
  });
  const f = bankFixture({
    respond: async () => {
      entered();
      await gate;
      return [bankBar(RANGE.from)];
    }
  });
  const client = new MarketClient("fixture-token", "Fixture", f.cache, {
    owner: "device",
    bankFactory: () => f.client
  });
  client.rows = f.client.rows;
  t.after(() => client.close());
  const pending = client.loadCandles("SBER", "1m", RANGE, {
    uid: "bank-uid",
    revalidateRange: true
  });
  const rejected = assert.rejects(pending, { name: "AbortError" });
  await ready;
  client.cachePaused = true;
  client.cachePaused = false;
  release();
  await rejected;
  assert.equal(f.writes.length, 0);
  assert.equal(f.selections(), 0);
});

for (const provider of ["bybit", "okx"]) {
  test(`${provider} late REST after cancellation cannot resurrect stored history`, async (t) => {
    freezeClock(t);
    let release, entered;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const ready = new Promise((resolve) => {
      entered = resolve;
    });
    const f = publicFixture(provider, {
      respond: async () => {
        entered();
        await gate;
        return [provider === "okx" ? okxBar(OLD_RANGE.from) : bybitBar(OLD_RANGE.from)];
      }
    });
    const abort = new AbortController();
    const pending = f.read(OLD_RANGE, { revalidateRange: true, signal: abort.signal });
    const rejected = assert.rejects(pending, { name: "AbortError" });
    await ready;
    abort.abort();
    release();
    await rejected;
    assert.equal(f.writes.length, 0);
    assert.equal(f.selections(), 0);
  });
}

test("normal provider coverage and forced fresh proof retain exact bounded/page limits", (t) => {
  freezeClock(t);
  assert.equal(historyRangeCovered(RANGE, [], [RANGE]), true);
  assert.equal(historyRangeCovered(RANGE, []), false, "Forced reads cannot use past coverage");
  assert.equal(historyRangeCovered(RANGE, [{ from: RANGE.from + MINUTE, to: RANGE.to }]), false);
  assert.equal(
    historyRangeCovered(RANGE, [
      { from: RANGE.from, to: RANGE.from + MINUTE },
      { from: RANGE.from + 2 * MINUTE, to: RANGE.to }
    ]),
    false
  );
  assert.equal(
    historyRangeCovered(RANGE, [
      { from: RANGE.from, to: RANGE.from + MINUTE },
      { from: RANGE.from + MINUTE, to: RANGE.to }
    ]),
    true
  );
  assert.deepEqual(planHistoryRangeRequests(RANGE, "1m", [RANGE], NOW, "public", true), [RANGE]);
  const point = { from: RANGE.from, to: RANGE.from };
  assert.deepEqual(planHistoryRangeRequests(point, "1m", [point], NOW, "bank", true), [point]);
  assert.equal(historyRangeCovered(point, []), false);
  assert.equal(historyRangeCovered(point, [point]), true);
  assert.throws(() => planHistoryRangeRequests({ from: 10, to: 9 }, "1m", [], NOW, "bank", true));
});
