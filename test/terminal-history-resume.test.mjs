import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const START = Date.parse("2026-12-01T10:00:00Z");
const bar = (timestamp, close = 1) => ({
  timestamp,
  open: close,
  high: close,
  low: close,
  close,
  volume: 1
});
const drain = async () => {
  for (let index = 0; index < 12; index++) await Promise.resolve();
};

for (const provider of ["bank", "bybit", "okx"]) {
  for (const hidden of [false, true])
    test(`primary ${provider} reconnect restores a two-hour gap without loading history, restarting feeds or changing camera${hidden ? " while Windows PWA stays hidden" : ""}`, async (t) => {
      t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: START });
      let activeSession;
      const globals = {
        window: new EventTarget(),
        document: Object.assign(new EventTarget(), {
          visibilityState: hidden ? "hidden" : "visible"
        }),
        requestAnimationFrame: (callback) => setTimeout(callback, 0),
        cancelAnimationFrame: (timer) => clearTimeout(timer)
      };
      const previous = new Map(
        Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
      );
      for (const [key, value] of Object.entries(globals))
        Object.defineProperty(globalThis, key, { configurable: true, value });
      t.after(() => {
        activeSession?.dispose();
        for (const [key, descriptor] of previous)
          if (descriptor) Object.defineProperty(globalThis, key, descriptor);
          else delete globalThis[key];
      });
      const unexpectedStorage = () => {
        throw new Error("A reconnect tail must not read or write IndexedDB directly");
      };
      const load = sourceLoader({
        "services/storage-v2.ts": { restoreSession: async () => null },
        // Session/history import camera and workspace helpers; this fixture never activates a profile.
        // Keep native IndexedDB's top-level await outside the synchronous source loader.
        "services/storage-db.ts": {
          all: unexpectedStorage,
          get: unexpectedStorage,
          put: unexpectedStorage,
          transaction: unexpectedStorage
        },
        "services/market-client.ts": { MarketClient: class {} },
        "screens/terminal/controller-bridge.ts": {
          errorText: (e) => e.message,
          isAbort: (e) => e.name === "AbortError"
        }
      });
      const { TerminalHistory } = load("screens/terminal/controller-history.ts");
      const { TerminalSession } = load("screens/terminal/controller-session.ts");
      const { TIMEFRAMES } = load("model/history-codec.ts");
      const requests = [],
        camera = { from: 123, to: 456 };
      let fullLoads = 0,
        feedStarts = 0,
        transportWakes = 0;
      const client = Object.assign(new EventTarget(), {
        closed: false,
        cachePaused: false,
        wakeTransports: () => {
          transportWakes++;
        },
        start: () => {
          feedStarts++;
          return Promise.resolve({});
        },
        close: () => Promise.resolve(),
        loadCandles(symbol, timeframe, range, options) {
          return new Promise((resolve) =>
            requests.push({ symbol, timeframe, range, options, resolve })
          );
        }
      });
      const providerRef =
        provider === "bank" ? undefined : { provider, category: "spot", symbol: "BTCUSDT" };
      const row = {
        uid: "selected",
        symbol: "selected",
        ticker: "selected",
        ...(providerRef ? { providerRef } : {})
      };
      let state = {
        owner: "device",
        rows: [row],
        candles: [bar(START)],
        loading: false,
        marketReady: true,
        preferences: { symbol: row.symbol, instrumentUid: row.uid, timeframe: "1m", rangeDays: 7 },
        camera,
        chartRevision: 7,
        pricesDirection: new Map()
      };
      const patches = [];
      const bridge = {
        getState: () => state,
        getChart: () => null,
        getClient: () => client,
        isAlive: () => !session.disposed,
        update: (patch) => {
          patches.push(patch);
          state = { ...state, ...patch };
        },
        notify() {}
      };
      const history = new TerminalHistory(bridge);
      const session = new TerminalSession({
        ...bridge,
        resetHistory: () => history.reset(),
        loadHistory: async () => {
          fullLoads++;
        },
        isClearingHistory: () => false,
        flush: async () => {},
        mutateCandles: (candles) => {
          state = { ...state, candles };
        },
        beforeLiveCandle: (candle) => history.beforeLive(candle)
      });
      session.client = client;
      activeSession = session;
      if (hidden) {
        session.activate = async (_token, _name, lifecycle) => {
          session.activation++;
          session.attach(client, lifecycle);
          return client;
        };
        await session.start();
        patches.length = 0;
      } else session.attach(client, 0);
      history.beforeLive(state.candles[0]);
      if (hidden) globals.document.dispatchEvent(new Event("visibilitychange"));
      t.mock.timers.setTime(START + 2 * 3600000);
      const candle = bar(Date.now(), 11);
      // The WS update comes first, before any reconnect/visibility handler.
      client.dispatchEvent(
        new CustomEvent("candle", {
          detail: { uid: row.uid, interval: TIMEFRAMES["1m"].stream, bar: candle }
        })
      );
      client.dispatchEvent(
        new CustomEvent(provider === "bank" ? "bank-reconnect" : "market-reconnect", {
          detail: providerRef && { provider: providerRef.provider, category: providerRef.category }
        })
      );
      if (hidden) globals.window.dispatchEvent(new Event("online"));
      t.mock.timers.tick(50);
      await drain();
      assert.equal(requests.length, 1);
      assert.equal(requests[0].range.from, START - 120000);
      assert.equal(requests[0].options.revalidateRange, true);
      requests[0].resolve({
        requestedRangeCovered: true,
        candles: [bar(START + 60000, 4), candle]
      });
      await drain();
      assert.ok(state.candles.some((item) => item.timestamp === START + 60000));
      assert.equal(state.candles.at(-1).close, 11);
      assert.equal(fullLoads, 0);
      assert.equal(feedStarts, 0);
      assert.equal(state.camera, camera);
      assert.equal(state.chartRevision, 7);
      if (hidden) {
        assert.equal(globals.document.visibilityState, "hidden");
        assert.ok(transportWakes >= 1);
        for (const event of ["focus", "pageshow", "online"])
          globals.window.dispatchEvent(new Event(event));
        t.mock.timers.tick(50);
        await drain();
        assert.equal(requests.length, 1);
        assert.equal(feedStarts, 0);
        assert.equal(globals.document.visibilityState, "hidden");
      }
      assert.ok(patches.every((patch) => Object.keys(patch).every((key) => key === "candles")));
    });
}

for (const mode of ["ready-empty", "cold-empty", "cold-cached"]) {
  test(`online burst ${mode} uses transport wake for ready clients and one shared cold start`, async (t) => {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: START });
    const window = new EventTarget(),
      document = Object.assign(new EventTarget(), { visibilityState: "hidden" });
    const previous = new Map(
      ["window", "document"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
    );
    Object.defineProperty(globalThis, "window", { configurable: true, value: window });
    Object.defineProperty(globalThis, "document", { configurable: true, value: document });
    let activeSession;
    t.after(() => {
      activeSession?.dispose();
      for (const [key, descriptor] of previous)
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
    });
    const load = sourceLoader({
      "services/storage-v2.ts": { restoreSession: async () => null },
      "services/storage-db.ts": {},
      "services/market-client.ts": { MarketClient: class {} },
      "screens/terminal/controller-bridge.ts": { errorText: (error) => error.message }
    });
    const { TerminalSession } = load("screens/terminal/controller-session.ts");
    let state = {
      owner: "device",
      marketReady: mode === "ready-empty",
      status: "offline",
      candles: mode === "cold-cached" ? [bar(START)] : [],
      rows: [],
      preferences: {},
      pricesDirection: new Map()
    };
    let starts = 0,
      wakes = 0,
      fullLoads = 0,
      resolveStart;
    const pendingStart = new Promise((resolve) => {
      resolveStart = resolve;
    });
    const client = Object.assign(new EventTarget(), {
      closed: false,
      wakeTransports: () => {
        wakes++;
      },
      start: () => {
        starts++;
        return pendingStart;
      },
      close: () => Promise.resolve()
    });
    const session = new TerminalSession({
      getState: () => state,
      getChart: () => null,
      update: (patch) => {
        state = { ...state, ...patch };
      },
      notify() {},
      resetHistory() {},
      loadHistory: async () => {
        fullLoads++;
      },
      flush: async () => {},
      isClearingHistory: () => false,
      mutateCandles: (candles) => {
        state = { ...state, candles };
      }
    });
    activeSession = session;
    session.client = client;
    session.activate = async () => {
      session.activation++;
      return client;
    };
    session.applyBankState = () => {
      state = { ...state, marketReady: true };
    };
    await session.start();
    for (let index = 0; index < 3; index++) window.dispatchEvent(new Event("online"));
    assert.equal(starts, mode === "ready-empty" ? 0 : 1);
    assert.equal(wakes, 3);
    assert.equal(fullLoads, 0);
    resolveStart({ rows: [], marketReady: true });
    await drain();
    assert.equal(fullLoads, mode === "cold-empty" ? 1 : 0);
    for (let index = 0; index < 3; index++) window.dispatchEvent(new Event("online"));
    assert.equal(starts, mode === "ready-empty" ? 0 : 1);
    assert.equal(document.visibilityState, "hidden");
  });
}
