import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const day = 86_400_000;
const now = Date.UTC(2026, 10, 28);
const immediate = () => new Promise((resolve) => setImmediate(resolve));
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
test.afterEach(() => {
  if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
  else delete globalThis.localStorage;
});
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((accept, decline) => {
    resolve = accept;
    reject = decline;
  });
  return { promise, resolve, reject };
};
const body = (timestamp, close = 50) => ({
  timestamp,
  open: close,
  high: close,
  low: close,
  close,
  volume: 1
});
const instrument = (symbol) => ({
  uid: symbol,
  symbol,
  ticker: symbol,
  name: symbol,
  availability: "available"
});

function fixtures(annotations = async () => ({ drawings: [], images: [] }), serverNow = now) {
  const storage = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    value: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value)
    },
    configurable: true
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
    saveView = async () => {};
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
    "screens/terminal/workspace-annotations.ts": { readWorkspaceAnnotations: annotations }
  });
  const market = new EventTarget();
  const requests = [];
  const watches = [];
  market.serverNow = () => serverNow;
  market.loadCandles = (symbol, timeframe, range, options) => {
    const gate = deferred();
    requests.push({ symbol, timeframe, range, options, ...gate });
    return gate.promise;
  };
  market.watchCandles = (uid, timeframe, listener, signal) => {
    const watch = { uid, timeframe, listener, signal, released: false };
    watches.push(watch);
    return () => {
      watch.released = true;
    };
  };
  const first = instrument("FIRST");
  const second = instrument("SECOND");
  const state = {
    owner: "owner-one",
    ready: true,
    status: "connected",
    marketReady: true,
    authenticated: true,
    rows: [first, second],
    preferences: {
      timeframe: "1h",
      engine: "tradingview",
      rangeDays: 1,
      indicators: { ma: true },
      chartSettings: { theme: "dark" }
    }
  };
  const root = {
    getSnapshot: () => state,
    sessionKey: () => market,
    marketNow: () => serverNow,
    async setPreferences() {
      assert.fail("secondary chart wrote primary preferences");
    }
  };
  const { WorkspacePanelController, loadWorkspaceInstrument, saveWorkspaceInstrument } = load(
    "screens/terminal/workspace-panel-controller.js"
  );
  const selection = [];
  const create = (slot, onSelect = (uid) => selection.push(uid)) =>
    new WorkspacePanelController(root, slot, onSelect);
  return {
    create,
    first,
    second,
    selection,
    root,
    state,
    market,
    requests,
    watches,
    loadWorkspaceInstrument,
    saveWorkspaceInstrument,
    load
  };
}

test("both label palettes are saved by a secondary chart without changing siblings or the profile", async () => {
  const f = fixtures();
  const firstPanel = f.create(2);
  const secondPanel = f.create(3);
  firstPanel.configure(f.first, f.state);
  secondPanel.configure(f.second, f.state);
  await immediate();
  const palettes = {
    dark: { lastPrice: { fill: "#483a5a" } },
    light: { lastPrice: { text: "#240f1a" }, drawings: { fill: "#aabb01", text: "#333333" } }
  };
  await firstPanel.setPreferences({ chartSettings: { theme: "dark", priceAxisLabels: palettes } });
  assert.deepEqual(firstPanel.getSnapshot().preferences.chartSettings.priceAxisLabels, palettes);
  assert.equal(secondPanel.getSnapshot().preferences.chartSettings.priceAxisLabels, undefined);
  assert.equal(f.state.preferences.chartSettings.priceAxisLabels, undefined);
  firstPanel.stop();

  const reopened = f.create(2);
  reopened.configure(f.first, f.state);
  const { lastPriceLabelColors } = f.load("model/last-price-style.js");
  assert.deepEqual(
    lastPriceLabelColors(reopened.getSnapshot().preferences.chartSettings),
    palettes.dark.lastPrice
  );
  f.state.preferences = { ...f.state.preferences, chartSettings: { theme: "light" } };
  reopened.configure(f.first, f.state);
  assert.deepEqual(
    lastPriceLabelColors(reopened.getSnapshot().preferences.chartSettings),
    palettes.light.lastPrice
  );
  reopened.stop();
  secondPanel.stop();
});

test("instrument search survives a watchlist fallback in the same secondary chart", async () => {
  const f = fixtures();
  const panel = f.create(2);
  try {
    panel.configure(f.first, f.state);
    await immediate();
    panel.setDialog("instruments");
    f.state.rows = [f.second];
    panel.configure(f.second, f.state);
    assert.equal(panel.getSnapshot().dialog, "instruments");
    assert.equal(panel.getSnapshot().preferences.instrumentUid, f.second.uid);
    f.state.importingBackup = true;
    panel.configure(f.second, f.state);
    assert.equal(panel.getSnapshot().dialog, null);
  } finally {
    panel.stop();
  }
});

test("timeframe, depth, engine and price style belong to one slot across reopen and owner changes", async () => {
  const f = fixtures();
  const panel = f.create(6);
  panel.configure(f.first, f.state);
  await immediate();
  await panel.setPreferences({
    timeframe: "4h",
    rangeDays: 90,
    engine: "kline",
    chartSettings: { theme: "dark", lastPriceColor: "#7b3fb9" }
  });
  await immediate();
  assert.equal(f.watches[0].released, true);
  assert.equal(f.watches[1].timeframe, "4h");
  f.state.preferences = {
    ...f.state.preferences,
    timeframe: "1d",
    rangeDays: 5,
    engine: "tradingview"
  };
  panel.configure(f.first, f.state);
  assert.equal(f.watches.length, 2);
  assert.equal(panel.getSnapshot().preferences.rangeDays, 90);
  assert.equal(panel.getSnapshot().preferences.engine, "kline");
  assert.equal(panel.getSnapshot().preferences.chartSettings.lastPriceColor, "#7b3fb9");
  await immediate();
  await panel.setPreferences({ chartSettings: { theme: "dark" } });
  assert.equal(panel.getSnapshot().preferences.chartSettings.lastPriceColor, undefined);
  panel.stop();
  const reopened = f.create(6);
  reopened.configure(f.first, f.state);
  assert.equal(reopened.getSnapshot().preferences.timeframe, "4h");
  assert.equal(reopened.getSnapshot().preferences.rangeDays, 90);
  assert.equal(reopened.getSnapshot().preferences.engine, "kline");
  reopened.stop();
  f.state.owner = "owner-two";
  const other = f.create(6);
  other.configure(f.first, f.state);
  assert.equal(other.getSnapshot().preferences.timeframe, "1d");
  assert.equal(other.getSnapshot().preferences.rangeDays, 5);
  assert.equal(other.getSnapshot().preferences.indicators.ma, false);
  other.stop();
  f.saveWorkspaceInstrument("owner-one", 6, "");
  f.saveWorkspaceInstrument("owner-two", 6, "SECOND");
  assert.equal(f.loadWorkspaceInstrument("owner-one", 6), "");
  assert.equal(f.loadWorkspaceInstrument("owner-two", 6), "SECOND");
  assert.equal(f.loadWorkspaceInstrument("owner-one", 7), undefined);
  f.requests.forEach((request) => request.resolve({ candles: [] }));
});

test("progressively loads the selected depth and preserves older bars through the same live lease", async () => {
  const f = fixtures();
  f.state.preferences = { ...f.state.preferences, rangeDays: 35 };
  const panel = f.create(2);
  panel.configure(f.second, f.state);
  await immediate();
  const recent = f.requests[0];
  assert.ok(recent.range.from > now - 35 * day);
  assert.equal(panel.getSnapshot().workspaceHistoryComplete, false);
  recent.resolve({ candles: [body(now - day)] });
  await immediate();
  assert.equal(panel.getSnapshot().candles.length, 1);
  assert.equal(panel.getSnapshot().workspaceHistoryComplete, false);
  const older = f.requests[1];
  assert.equal(older.range.to, recent.range.from);
  older.resolve({ candles: [body(older.range.from)] });
  await immediate();
  const oldest = f.requests[2];
  assert.equal(oldest.range.from, now - 35 * day);
  oldest.resolve({ candles: [body(oldest.range.from)] });
  await immediate();
  assert.equal(panel.getSnapshot().workspaceHistoryComplete, true);
  assert.equal(f.watches.length, 1);
  const { TIMEFRAMES } = f.load("model/history-codec.js");
  f.watches[0].listener({ uid: "SECOND", interval: TIMEFRAMES["1h"].stream, bar: body(now, 74) });
  assert.deepEqual(
    panel.getSnapshot().candles.map(({ timestamp }) => timestamp),
    [oldest.range.from, older.range.from, now - day, now]
  );
  panel.stop();
});

test("failed and retired history extensions cannot mark an auxiliary window complete", async (t) => {
  const f = fixtures();
  f.state.preferences = { ...f.state.preferences, rangeDays: 35 };
  const panel = f.create(2);
  t.after(() => panel.stop());
  panel.configure(f.first, f.state);
  await immediate();
  f.requests[0].resolve({ candles: [body(now - day)] });
  await immediate();
  const retired = f.requests[1];
  panel.configure(f.second, f.state);
  await immediate();
  assert.equal(retired.options.signal.aborted, true);
  retired.resolve({ candles: [body(retired.range.from)] });
  await immediate();
  assert.equal(panel.getSnapshot().workspaceHistoryComplete, false);
  assert.deepEqual(panel.getSnapshot().candles, []);

  f.requests[2].resolve({ candles: [body(now - day)] });
  await immediate();
  f.requests[3].reject(new Error("older history unavailable"));
  await immediate();
  assert.equal(panel.getSnapshot().workspaceHistoryComplete, false);
  assert.equal(panel.getSnapshot().historyHelp, "Не удалось догрузить историю.");
});

test("late history and annotations cannot cross an instrument change", async () => {
  const firstDocument = deferred();
  const f = fixtures((_, symbol) =>
    symbol === "FIRST"
      ? firstDocument.promise
      : Promise.resolve({ drawings: [{ id: "second" }], images: [] })
  );
  const panel = f.create(9);
  panel.configure(f.first, f.state);
  assert.equal(panel.getSnapshot().annotationReady, false);
  await immediate();
  const firstRequest = f.requests[0];
  panel.configure(f.second, f.state);
  await immediate();
  assert.equal(firstRequest.options.signal.aborted, true);
  assert.equal(f.watches[0].released, true);
  firstDocument.resolve({ drawings: [{ id: "first" }], images: [] });
  firstRequest.resolve({ candles: [body(now - day, 100)] });
  f.requests[1].resolve({ candles: [body(now - day, 200)] });
  await immediate();
  assert.equal(panel.getSnapshot().annotationReady, true);
  assert.deepEqual(panel.getSnapshot().drawings, [{ id: "second" }]);
  assert.equal(panel.getSnapshot().candles[0].close, 200);
  await panel.setPreferences({ symbol: "FIRST", instrumentUid: "FIRST" });
  assert.deepEqual(f.selection, ["FIRST"]);
  panel.stop();
});

for (const fromSearch of [false, true]) {
  test(`instrument selection via ${fromSearch ? "add to watchlist" : "preferences"} captures the outgoing view before changing route`, async (t) => {
    const f = fixtures();
    const calls = [];
    const stored = deferred();
    const panel = f.create(2, (uid) => {
      calls.push(["select", uid]);
      panel.configure(
        f.state.rows.find((row) => row.uid === uid),
        f.state
      );
    });
    t.after(() => {
      stored.resolve();
      panel.stop();
    });
    panel.configure(f.first, f.state);
    await immediate();
    await panel.setPreferences({ timeframe: "15m", engine: "kline", rangeDays: 2 });
    panel.saveView = () => {
      calls.push(["capture", panel.getSnapshot().preferences.instrumentUid]);
      return stored.promise;
    };

    const next = fromSearch ? instrument("THIRD") : f.second;
    f.root.addToWatchlist = async () => {
      f.state.rows.push(next);
      return next;
    };
    panel.setDialog("instruments");
    const selection = fromSearch
      ? panel.addInstrument(next)
      : panel.setPreferences({ symbol: next.symbol, instrumentUid: next.uid });
    await immediate();
    assert.deepEqual(calls, [
      ["capture", f.first.uid],
      ["select", next.uid]
    ]);
    assert.equal(panel.getSnapshot().dialog, null);
    const { timeframe, engine, rangeDays, instrumentUid } = panel.getSnapshot().preferences;
    assert.deepEqual(
      { timeframe, engine, rangeDays, instrumentUid },
      {
        timeframe: "15m",
        engine: "kline",
        rangeDays: 2,
        instrumentUid: next.uid
      }
    );
    assert.equal(f.state.preferences.timeframe, "1h");
    stored.resolve();
    await selection;

    calls.length = 0;
    await panel.setPreferences(
      { symbol: f.first.symbol, instrumentUid: f.first.uid },
      false,
      () => false
    );
    assert.deepEqual(calls, []);
    await panel.setPreferences({ symbol: next.symbol, instrumentUid: next.uid });
    assert.deepEqual(calls, [["select", next.uid]]);
  });
}

test("switching SIBN between daily and hourly candles clears only the selected panel atomically", async () => {
  const end = Date.parse("2026-12-01T00:00:00+03:00");
  const f = fixtures(undefined, end);
  const sibn = instrument("SIBN");
  f.state.rows.push(sibn);
  f.state.preferences.timeframe = "1d";
  const panel = f.create(2);
  const sibling = f.create(3);
  // SIBN TQBR MOEX ISS data from 2026-11-30.
  const daily = {
    timestamp: Date.parse("2026-11-30T00:00:00+03:00"),
    open: 506,
    high: 509.8,
    low: 496.2,
    close: 505.5,
    volume: 1002124
  };
  const hourly = {
    timestamp: Date.parse("2026-11-30T07:00:00+03:00"),
    open: 505,
    high: 509,
    low: 496.2,
    close: 503.5,
    volume: 81109
  };

  try {
    panel.configure(sibn, f.state);
    sibling.configure(sibn, f.state);
    await immediate();
    assert.deepEqual(
      f.requests.map(({ timeframe }) => timeframe),
      ["1d", "1d"]
    );
    f.requests.forEach((request) => request.resolve({ candles: [daily] }));
    await immediate();
    assert.deepEqual(panel.getSnapshot().candles, [daily]);
    assert.equal(panel.getSnapshot().workspaceHistoryComplete, true);
    const siblingSnapshot = sibling.getSnapshot();
    const snapshots = [];
    const update = panel.update.bind(panel);
    panel.update = (patch) => {
      update(patch);
      snapshots.push(panel.getSnapshot());
    };

    await panel.setTimeframe("1h");
    await immediate();
    assert.ok(snapshots.length > 0);
    for (const { preferences, candles } of snapshots) {
      assert.equal(preferences.timeframe, "1h");
      assert.deepEqual(candles, []);
    }
    assert.equal(f.watches[0].released, true);
    assert.equal(f.watches[1].released, false);
    assert.equal(f.requests[2].timeframe, "1h");
    f.requests[2].resolve({ candles: [hourly] });
    await immediate();
    assert.deepEqual(panel.getSnapshot().candles, [hourly]);

    await panel.setPreferences({ timeframe: "1h", engine: "kline" });
    assert.equal(panel.getSnapshot().preferences.engine, "kline");
    assert.deepEqual(panel.getSnapshot().candles, [hourly]);
    assert.equal(f.requests.length, 3);

    await panel.setTimeframe("1d");
    assert.deepEqual(panel.getSnapshot().candles, []);
    await immediate();
    assert.equal(f.requests[3].timeframe, "1d");
    f.requests[3].resolve({ candles: [daily] });
    await immediate();
    assert.deepEqual(panel.getSnapshot().candles, [daily]);
    assert.equal(sibling.getSnapshot(), siblingSnapshot);
    assert.equal(f.state.preferences.timeframe, "1d");
  } finally {
    panel.stop();
    sibling.stop();
  }
});

test("third panel rejects late history and live updates after rapid 5m to 15m to 1h switches", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  const f = fixtures();
  f.state.preferences.timeframe = "5m";
  const panel = f.create(3);
  const { TIMEFRAMES } = f.load("model/history-codec.js");
  const previous = [body(now - 300000, 20), body(now - 900000, 30)];
  const current = body(now - 3600000, 40);
  const emit = (watchIndex, timeframe, bar) =>
    f.watches[watchIndex].listener({
      uid: f.first.uid,
      interval: TIMEFRAMES[timeframe].stream,
      bar
    });

  try {
    panel.configure(f.first, f.state);
    await immediate();
    emit(0, "5m", previous[0]);
    assert.deepEqual(panel.getSnapshot().candles, [previous[0]]);
    await panel.setTimeframe("15m");
    assert.deepEqual(panel.getSnapshot().candles, []);
    await immediate();
    emit(1, "15m", previous[1]);
    assert.deepEqual(panel.getSnapshot().candles, [previous[1]]);
    await panel.setTimeframe("1h");
    assert.deepEqual(panel.getSnapshot().candles, []);
    await immediate();

    assert.deepEqual(
      f.requests.map(({ timeframe }) => timeframe),
      ["5m", "15m", "1h"]
    );
    assert.deepEqual(
      f.watches.map(({ released }) => released),
      [true, true, false]
    );
    for (const [index, candle] of previous.entries()) {
      assert.equal(f.requests[index].options.signal.aborted, true);
      f.requests[index].options.onProgress({ candles: [candle], cached: false, completed: 1 });
      f.requests[index].resolve({ candles: [candle] });
      emit(index, f.watches[index].timeframe, candle);
      emit(2, f.watches[index].timeframe, candle);
    }
    await immediate();
    assert.deepEqual(panel.getSnapshot().candles, []);
    f.requests[2].resolve({ candles: [current] });
    await immediate();
    const live = body(now, 44);
    emit(2, "1h", live);
    assert.equal(panel.getSnapshot().preferences.timeframe, "1h");
    assert.deepEqual(panel.getSnapshot().candles, [current, live]);

    const camera = { barSpace: 8, rightOffsetBars: -20 };
    panel.chart = { camera };
    const revision = panel.getSnapshot().chartRevision;
    const cursor = panel.historyFrom;
    const leases = f.watches.length;
    const { resumeHistoryTailTargets } = f.load("screens/terminal/history-tail-reconciler.js");
    // TerminalSession owns bank-reconnect wiring; this isolated fixture invokes its shared bridge.
    resumeHistoryTailTargets(f.market, "bank");
    t.mock.timers.tick(60);
    await immediate();
    assert.equal(f.requests[3].timeframe, "1h");
    assert.equal(f.requests[3].options.revalidateRange, true);
    assert.deepEqual(panel.getSnapshot().candles, [current, live]);
    f.requests[3].resolve({ candles: [current, live], requestedRangeCovered: true });
    await immediate();
    assert.deepEqual(panel.getSnapshot().candles, [current, live]);
    assert.equal(panel.chart.camera, camera);
    assert.equal(panel.getSnapshot().chartRevision, revision);
    assert.equal(panel.historyFrom, cursor);
    assert.equal(f.watches.length, leases);
    assert.equal(f.watches[2].released, false);
  } finally {
    panel.stop();
  }
});

test("new auxiliary panels accept a timeframe while their drawing documents load", async () => {
  const reads = [];
  const f = fixtures(() => {
    const gate = deferred();
    reads.push(gate);
    return gate.promise;
  });
  f.state.preferences.timeframe = "5m";
  const second = f.create(2);
  const third = f.create(3);
  const drawings = [{ id: "kept" }];

  try {
    second.configure(f.first, f.state);
    third.configure(f.second, f.state);
    await immediate();
    assert.equal(second.getSnapshot().annotationReady, false);
    assert.equal(third.getSnapshot().annotationReady, false);

    await second.setPreferences({ timeframe: "15m", engine: "kline" });
    assert.equal(second.getSnapshot().preferences.timeframe, "5m");
    assert.equal(second.getSnapshot().preferences.engine, "tradingview");
    await second.setTimeframe("15m");
    await third.setTimeframe("1h");
    await immediate();
    assert.equal(second.getSnapshot().preferences.timeframe, "15m");
    assert.equal(third.getSnapshot().preferences.timeframe, "1h");
    assert.deepEqual(
      f.requests.map(({ timeframe }) => timeframe),
      ["5m", "5m", "15m", "1h"]
    );

    f.state.backupBusy = true;
    second.configure(f.first, f.state);
    await second.setTimeframe("30m");
    assert.equal(second.getSnapshot().preferences.timeframe, "15m");

    reads[0].resolve({ drawings: [{ id: "retired" }], images: [] });
    reads[1].resolve({ drawings: [{ id: "retired" }], images: [] });
    await immediate();
    assert.equal(second.getSnapshot().annotationReady, false);
    assert.equal(third.getSnapshot().annotationReady, false);
    reads[2].resolve({ drawings, images: [] });
    reads[3].resolve({ drawings, images: [] });
    await immediate();
    assert.equal(second.getSnapshot().annotationReady, true);
    assert.deepEqual(second.getSnapshot().drawings, drawings);
    assert.equal(third.getSnapshot().annotationReady, true);
    assert.deepEqual(third.getSnapshot().drawings, drawings);
  } finally {
    second.stop();
    third.stop();
  }
});

test("changing an auxiliary timeframe keeps the already loaded drawing document", async () => {
  let reads = 0;
  const drawings = [{ id: "support" }];
  const f = fixtures(async () => {
    reads++;
    return { drawings, images: [] };
  });
  const panel = f.create(2);
  panel.configure(f.second, f.state);
  await immediate();
  assert.equal(panel.getSnapshot().annotationReady, true);
  await panel.setTimeframe("4h");
  assert.equal(panel.getSnapshot().annotationReady, true);
  assert.deepEqual(panel.getSnapshot().drawings, drawings);
  assert.equal(reads, 1);
  panel.stop();
});

test("history admissions are limited to four per session and queued aborts never call the provider", async () => {
  const f = fixtures();
  const { loadPanelCandles } = f.load("screens/terminal/workspace-panel-candle-queue.js");
  const abort = new AbortController();
  const ask = (symbol, signal) =>
    loadPanelCandles(f.market, symbol, "1h", { from: 1, to: 2 }, { signal });
  const firstFour = Array.from({ length: 4 }, (_, i) => ask(String(i)));
  const cancelled = ask("cancelled", abort.signal);
  const last = ask("last");
  const check = assert.rejects(cancelled, { name: "AbortError" });
  await immediate();
  assert.equal(f.requests.length, 4);
  abort.abort();
  await check;
  f.requests[0].resolve({ candles: [] });
  await immediate();
  assert.deepEqual(
    f.requests.map(({ symbol }) => symbol),
    ["0", "1", "2", "3", "last"]
  );
  f.requests.slice(1).forEach((request) => request.resolve({ candles: [] }));
  await Promise.all([...firstFour, last]);
});
