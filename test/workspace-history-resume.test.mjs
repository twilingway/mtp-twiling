import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const hour = 3_600_000;
const initialNow = Date.UTC(2026, 11, 7, 12);
const tick = () => new Promise((resolve) => setImmediate(resolve));
const candle = (timestamp, close) => ({
  timestamp,
  open: close,
  high: close,
  low: close,
  close,
  volume: 1
});
const row = (symbol) => ({
  uid: symbol,
  symbol,
  ticker: symbol,
  name: symbol,
  availability: "available"
});

function fixture(t) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: initialNow });
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const stored = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => stored.get(key) ?? null,
      setItem: (key, value) => stored.set(key, value)
    }
  });
  class TerminalController {
    state = {
      chartRevision: 0,
      owner: "guest",
      rows: [],
      preferences: {},
      candles: [],
      drawings: [],
      images: []
    };
    drawingSettings = { setDialog: (dialog) => this.update({ dialog }) };
    editing = { reset() {} };
    saveView = async () => {
      this.viewWrites++;
    };
    viewWrites = 0;
    disposed = false;
    dispose = () => {
      this.disposed = true;
    };
    constructor(slot) {
      this.workspaceSlot = slot;
    }
    getSnapshot() {
      return this.state;
    }
    update(patch) {
      this.state = { ...this.state, ...patch };
    }
  }
  const load = sourceLoader({
    "screens/terminal/controller.ts": { TerminalController },
    "screens/terminal/workspace-annotations.ts": {
      readWorkspaceAnnotations: async () => ({ drawings: [], images: [] })
    }
  });
  const market = new EventTarget(),
    requests = [],
    watches = [],
    panels = [];
  let now = initialNow,
    activeMarket = market;
  market.owner = "resume-profile";
  market.closed = false;
  market.cachePaused = false;
  market.serverNow = () => now;
  market.loadCandles = (symbol, timeframe, range, options = {}) =>
    new Promise((resolve, reject) => {
      requests.push({ symbol, timeframe, range, options, resolve, reject });
    });
  market.candles = () => assert.fail("tail recovery must use nonselecting loadCandles");
  market.subscribeCandles = () => assert.fail("tail recovery must preserve existing live leases");
  market.watchCandles = (uid, timeframe, listener, signal) => {
    const watch = { uid, timeframe, listener, signal, released: false };
    watches.push(watch);
    return () => {
      watch.released = true;
    };
  };
  const first = row("FIRST"),
    second = row("SECOND");
  const state = {
    owner: market.owner,
    ready: true,
    status: "connected",
    marketReady: true,
    authenticated: true,
    rows: [first, second],
    preferences: {
      timeframe: "1h",
      engine: "kline",
      rangeDays: 1,
      indicators: {},
      chartSettings: { theme: "dark" }
    }
  };
  market.rows = state.rows;
  const parent = {
    getSnapshot: () => state,
    sessionKey: () => activeMarket,
    marketNow: () => now,
    setPreferences: async () => assert.fail("panel must not edit parent preferences")
  };
  const { WorkspacePanelController } = load("screens/terminal/workspace-panel-controller.js");
  const recovery = load("screens/terminal/history-tail-reconciler.js");
  const { TIMEFRAMES } = load("model/history-codec.js");
  const result = (request, candles, covered = true) => ({
    symbol: request.symbol,
    ticker: request.symbol,
    timeframe: request.timeframe,
    candles,
    cached: false,
    requests: 1,
    source: "controlled REST",
    requestedRangeCovered: covered
  });
  t.after(() => {
    panels.forEach((panel) => panel.stop());
    requests.forEach((request) => request.resolve(result(request, [], false)));
    if (previousStorage) Object.defineProperty(globalThis, "localStorage", previousStorage);
    else delete globalThis.localStorage;
  });
  return {
    load,
    market,
    state,
    first,
    second,
    requests,
    watches,
    panels,
    recovery,
    result,
    create(instrument = first) {
      const panel = new WorkspacePanelController(parent, panels.length + 2, () => {});
      panels.push(panel);
      panel.configure(instrument, state);
      panel.chart = {
        camera: { barSpace: panels.length + 5, rightOffsetBars: -panels.length * 10 }
      };
      return panel;
    },
    async initial() {
      await tick();
      requests
        .filter((request) => !request.options.revalidateRange)
        .forEach((request) => request.resolve(result(request, [candle(initialNow - hour, 10)])));
      await tick();
    },
    suspend() {
      recovery.suspendHistoryTailTargets(market);
      now += 2 * hour;
      t.mock.timers.setTime(now);
    },
    resume() {
      recovery.resumeHistoryTailTargets(market);
      t.mock.timers.tick(60);
    },
    emit(index, bar) {
      const watch = watches[index];
      watch.listener({ uid: watch.uid, interval: TIMEFRAMES[watch.timeframe].stream, bar });
    },
    tails: () => requests.filter((request) => request.options.revalidateRange),
    now: () => now,
    replaceMarket: () => {
      activeMarket = new EventTarget();
    }
  };
}

function preserved(panel) {
  const { candles: _candles, ...state } = panel.getSnapshot();
  return { state, camera: panel.chart, cursor: panel.historyFrom, viewWrites: panel.viewWrites };
}

test("two panels share one resume REST request and keep live priority, camera, cursor and feed leases", async (t) => {
  const f = fixture(t),
    first = f.create(),
    second = f.create();
  await f.initial();
  const before = f.panels.map(preserved),
    leaseCount = f.watches.length;
  f.suspend();
  // The new live candle must not erase the boundary recorded before the two-hour gap.
  f.emit(0, candle(f.now(), 30));
  f.emit(1, candle(f.now(), 30));
  f.resume();
  f.resume();
  await tick();
  assert.equal(f.tails().length, 1);
  const request = f.tails()[0];
  assert.ok(request.range.from <= initialNow - hour);
  assert.equal(request.timeframe, "1h");
  f.emit(0, candle(f.now(), 35));
  f.emit(1, candle(f.now(), 35));
  request.resolve(
    f.result(request, [candle(initialNow, 20), candle(initialNow + hour, 25), candle(f.now(), 31)])
  );
  await tick();
  for (const [index, panel] of [first, second].entries()) {
    assert.deepEqual(
      panel.getSnapshot().candles.map(({ timestamp, close }) => [timestamp, close]),
      [
        [initialNow - hour, 10],
        [initialNow, 20],
        [initialNow + hour, 25],
        [f.now(), 35]
      ]
    );
    assert.deepEqual(preserved(panel), before[index]);
  }
  assert.equal(f.watches.length, leaseCount);
  assert.ok(f.watches.every((watch) => !watch.released && !watch.signal.aborted));
});

test("panels sharing a transport interval retain separate effective timeframe recovery", async (t) => {
  const f = fixture(t),
    first = f.create(),
    second = f.create();
  await second.setTimeframe("2m");
  await first.setTimeframe("1m");
  await f.initial();
  f.suspend();
  f.resume();
  await tick();
  assert.deepEqual(
    f
      .tails()
      .map((request) => request.timeframe)
      .sort(),
    ["1m", "2m"]
  );
  for (const request of f.tails())
    request.resolve(f.result(request, [candle(initialNow, request.timeframe === "1m" ? 11 : 22)]));
  await tick();
  assert.equal(first.getSnapshot().preferences.timeframe, "1m");
  assert.equal(second.getSnapshot().preferences.timeframe, "2m");
  assert.equal(first.getSnapshot().candles.at(-1).close, 11);
  assert.equal(second.getSnapshot().candles.at(-1).close, 22);
});

for (const reason of ["instrument", "owner", "timeframe", "client", "import", "clear", "dispose"]) {
  test(`late panel tail result cannot cross ${reason}`, async (t) => {
    const f = fixture(t),
      panel = f.create();
    await f.initial();
    f.suspend();
    f.resume();
    await tick();
    assert.equal(f.tails().length, 1);
    const request = f.tails()[0];
    if (reason === "instrument") panel.configure(f.second, f.state);
    if (reason === "owner") {
      f.state.owner = "new-profile";
      f.market.owner = "new-profile";
      panel.configure(f.first, f.state);
    }
    if (reason === "timeframe") await panel.setTimeframe("5m");
    if (reason === "client") f.replaceMarket();
    if (reason === "import") {
      f.state.importingBackup = true;
      panel.configure(f.first, f.state);
      f.state.importingBackup = false;
      panel.configure(f.first, f.state);
    }
    if (reason === "clear")
      f.recovery.invalidateHistoryTailTargets(f.market, {
        owner: f.state.owner,
        uid: f.first.uid,
        timeframe: "1h"
      });
    if (reason === "dispose") panel.dispose();
    await tick();
    panel.update({ candles: [candle(initialNow - hour, 77)] });
    const before = panel.getSnapshot();
    request.resolve(f.result(request, [candle(initialNow, 999)]));
    await tick();
    assert.equal(
      panel.getSnapshot(),
      before,
      "stale reconciliation cannot publish even a candles-only patch"
    );
    if (reason === "dispose") {
      assert.equal(panel.disposed, true);
      assert.ok(f.watches.every((watch) => watch.released));
    }
  });
}

test("workspace feed records before-live state before append and forwards exact final coverage result", async () => {
  const load = sourceLoader(),
    { startWorkspaceCandleFeed } = load("screens/terminal/workspace-candle-feed.js");
  const { TIMEFRAMES } = load("model/history-codec.js");
  let receive,
    complete,
    visible = [candle(initialNow - hour, 10)];
  const order = [],
    final = {
      candles: [candle(initialNow - hour, 10)],
      cached: false,
      requests: 1,
      requestedRangeCovered: true
    };
  const stop = startWorkspaceCandleFeed(
    {
      watchCandles(_uid, _timeframe, listener) {
        receive = listener;
        return () => {};
      },
      loadCandles() {
        return new Promise((resolve) => {
          complete = resolve;
        });
      }
    },
    {
      uid: "FIRST",
      symbol: "FIRST",
      timeframe: "1h",
      range: { from: initialNow - hour, to: initialNow },
      initial: visible,
      active: () => true,
      beforeLive: () => order.push(["before", visible.at(-1).close]),
      update: (_bar, candles) => {
        visible = candles;
        order.push(["after", visible.at(-1).close]);
      },
      replace: (candles) => {
        visible = candles;
      },
      settle: (_outcome, _hasData, result) => {
        assert.equal(result, final);
        order.push(["settled"]);
      }
    }
  );
  receive({ uid: "FIRST", interval: TIMEFRAMES["1h"].stream, bar: candle(initialNow, 20) });
  assert.deepEqual(order, [
    ["before", 10],
    ["after", 20]
  ]);
  complete(final);
  await tick();
  assert.deepEqual(order.at(-1), ["settled"]);
  stop();
});
