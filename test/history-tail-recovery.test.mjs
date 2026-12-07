import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const START = Date.parse("2026-12-01T10:00:00Z"),
  MINUTE = 60000;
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
function fixture(t) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: START });
  const api = sourceLoader()("screens/terminal/history-tail-reconciler.ts");
  const requests = [],
    entries = [];
  const client = {
    closed: false,
    cachePaused: false,
    loadCandles(symbol, timeframe, range, options) {
      return new Promise((resolve, reject) =>
        requests.push({ symbol, timeframe, range, options, resolve, reject })
      );
    }
  };
  const register = (patch = {}) => {
    const state = { candles: [bar(START)], ready: true, current: true, writes: 0 };
    const target = {
      client,
      owner: "device",
      uid: "A",
      symbol: "A",
      timeframe: "1m",
      current: () => state.current,
      ready: () => state.ready,
      readCandles: () => state.candles,
      rangeFloor: (now) => now - 7 * 86400000,
      replaceCandles: (candles) => {
        state.candles = candles;
        state.writes++;
      },
      ...patch
    };
    const registration = api.registerHistoryTailTarget(target);
    entries.push(registration);
    return { state, target, registration };
  };
  t.after(() => {
    for (const entry of entries) entry.dispose();
  });
  const pump = async (ms = 50) => {
    t.mock.timers.tick(ms);
    await drain();
  };
  const success = async (request, candles = []) => {
    request.resolve({ candles, requestedRangeCovered: true });
    await drain();
  };
  return { api, client, requests, register, pump, success };
}

function hiddenContext(t, connected = true) {
  const document = Object.assign(new EventTarget(), { visibilityState: "hidden" });
  const navigator = { onLine: connected };
  const previous = new Map(
    ["document", "navigator"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  );
  Object.defineProperty(globalThis, "document", { configurable: true, value: document });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: navigator });
  t.after(() => {
    for (const [key, descriptor] of previous)
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
  });
  return { document, navigator };
}

test("two-hour suspension, live before visibility, burst signals and duplicate charts share one confirmed REST tail", async (t) => {
  const f = fixture(t),
    a = f.register(),
    b = f.register();
  f.api.suspendHistoryTailTargets(f.client);
  t.mock.timers.setTime(START + 2 * 3600000);
  const fresh = bar(Date.now(), 9);
  for (const item of [a, b]) {
    item.registration.beforeLive(fresh);
    item.state.candles.push(fresh);
  }
  await f.pump();
  assert.equal(f.requests.length, 0);
  f.api.resumeHistoryTailTargets(f.client);
  f.api.resumeHistoryTailTargets(f.client, "bank");
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  assert.equal(f.requests.length, 1);
  const request = f.requests[0];
  assert.equal(request.range.from, START - 2 * MINUTE);
  assert.equal(request.options.revalidateRange, true);
  assert.equal(request.options.uid, "A");
  const during = bar(fresh.timestamp, 15);
  a.registration.beforeLive(during);
  a.state.candles[a.state.candles.length - 1] = during;
  await f.success(request, [bar(START + MINUTE, 3), bar(fresh.timestamp, 4)]);
  assert.equal(a.state.candles.at(-1).close, 15);
  assert.equal(b.state.candles.at(-1).close, 4);
  assert.ok(a.state.candles.some((item) => item.timestamp === START + MINUTE));
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  assert.equal(f.requests.length, 1);
});

test("identical transport bases do not merge effective 2m and 3m histories; sibling disposal cannot cancel a shared request", async (t) => {
  const f = fixture(t),
    a = f.register(),
    sibling = f.register();
  f.register({ timeframe: "2m" });
  f.register({ timeframe: "3m" });
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  assert.equal(f.requests.length, 3);
  a.registration.dispose();
  assert.equal(f.requests[0].options.signal.aborted, false);
  for (const request of f.requests) await f.success(request, [bar(START + MINUTE)]);
  assert.equal(a.state.writes, 0);
  assert.equal(sibling.state.writes, 1);
});

test("initial history completes without cancellation, then a pending resume uses its earlier uncovered anchor", async (t) => {
  const f = fixture(t),
    a = f.register();
  a.state.ready = false;
  f.api.suspendHistoryTailTargets(f.client);
  t.mock.timers.setTime(START + 2 * 3600000);
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  assert.equal(f.requests.length, 0);
  a.state.ready = true;
  a.registration.historySettled({ from: START - MINUTE, to: START }, true);
  await f.pump();
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].range.from, START - 2 * MINUTE);
  await f.success(f.requests[0]);
});

test("cache-only/partial failure preserves the boundary for backoff; successful empty REST ends retries", async (t) => {
  const f = fixture(t),
    a = f.register();
  f.api.suspendHistoryTailTargets(f.client);
  t.mock.timers.setTime(START + 2 * 3600000);
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  f.requests[0].resolve({ candles: [bar(Date.now())], cached: true, requests: 0 });
  await drain();
  assert.equal(a.state.writes, 0);
  await f.pump(1000);
  assert.equal(f.requests.length, 2);
  assert.equal(f.requests[1].range.from, START - 2 * MINUTE);
  f.requests[1].reject(new Error("partial REST failed"));
  await drain();
  await f.pump(2000);
  assert.equal(f.requests.length, 3);
  await f.success(f.requests[2], []);
  await f.pump(120000);
  assert.equal(f.requests.length, 3);
  assert.equal(a.state.candles.length, 1);
});

test("clear invalidates a delayed response and its signal, but keeps registrations for the next resume", async (t) => {
  const f = fixture(t),
    a = f.register();
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  const old = f.requests[0];
  f.api.invalidateHistoryTailTargets(f.client, { owner: "device", uid: "A", timeframe: "1m" });
  assert.equal(old.options.signal.aborted, true);
  await f.success(old, [bar(START + MINUTE)]);
  assert.equal(a.state.writes, 0);
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  assert.equal(f.requests.length, 2);
  await f.success(f.requests[1]);
  assert.equal(a.state.writes, 1);
});

test("changed owner/import/generation or disposed target cannot accept a delayed result", async (t) => {
  const f = fixture(t),
    a = f.register();
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  a.state.current = false;
  await f.success(f.requests[0], [bar(START + MINUTE)]);
  assert.equal(a.state.writes, 0);
  a.registration.dispose();
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  assert.equal(f.requests.length, 1);
});

test("offline return keeps its old anchor and an online wake extends recovery through the current time", async (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const network = { onLine: false };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: network });
  t.after(() =>
    previous
      ? Object.defineProperty(globalThis, "navigator", previous)
      : delete globalThis.navigator
  );
  const f = fixture(t),
    a = f.register();
  f.api.suspendHistoryTailTargets(f.client);
  t.mock.timers.setTime(START + 3600000);
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  assert.equal(f.requests.length, 0);
  t.mock.timers.setTime(START + 2 * 3600000);
  network.onLine = true;
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].range.from, START - 120000);
  assert.ok(f.requests[0].range.to >= START + 2 * 3600000);
  await f.success(f.requests[0]);
  assert.equal(a.state.writes, 1);
});

test("an old in-flight REST completing after suspension cannot erase a newly observed live gap", async (t) => {
  const f = fixture(t),
    a = f.register();
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  const old = f.requests[0];
  f.api.suspendHistoryTailTargets(f.client);
  t.mock.timers.setTime(START + 2 * 3600000);
  const fresh = bar(Date.now(), 9);
  a.registration.beforeLive(fresh);
  a.state.candles.push(fresh);
  await f.success(old, []);
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  assert.equal(f.requests.length, 2);
  assert.equal(f.requests[1].range.from, START - 120000);
  await f.success(f.requests[1], [bar(START + 60000)]);
  assert.ok(a.state.candles.some((item) => item.timestamp === START + 60000));
});

test("double disposal and an old request finally cannot remove a new group with the same series key", async (t) => {
  const f = fixture(t),
    old = f.register();
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  const priorRequest = f.requests[0];
  old.registration.dispose();
  const current = f.register();
  old.registration.dispose();
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  assert.equal(f.requests.length, 2);
  await f.success(priorRequest, [bar(START + MINUTE, 4)]);
  assert.equal(old.state.writes, 0);
  assert.equal(current.state.writes, 0);
  await f.success(f.requests[1], [bar(START + MINUTE, 9)]);
  assert.equal(current.state.writes, 1);
  assert.equal(current.state.candles.at(-1).close, 9);
});

for (const provider of ["bank", "bybit", "okx"]) {
  test(`hidden Windows ${provider} reconnect recovers its old anchor without a foreground signal`, async (t) => {
    const environment = hiddenContext(t),
      f = fixture(t);
    const providerRef =
      provider === "bank" ? undefined : { provider, category: "spot", symbol: "BTCUSDT" };
    const a = f.register(providerRef ? { providerRef } : {});
    f.api.backgroundHistoryTailTargets(f.client);
    t.mock.timers.setTime(START + 2 * 3600000);
    f.api.resumeHistoryTailTargets(f.client, providerRef ? { provider, category: "spot" } : "bank");
    await f.pump();
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].range.from, START - 120000);
    await f.success(f.requests[0], [bar(START + MINUTE)]);
    assert.equal(a.state.candles.length, 2);
    assert.equal(environment.document.visibilityState, "hidden");
  });
}

test("hidden live gap alone starts REST, preserves newer WS and completes without foreground", async (t) => {
  const environment = hiddenContext(t),
    f = fixture(t),
    a = f.register();
  f.api.backgroundHistoryTailTargets(f.client);
  t.mock.timers.setTime(START + 2 * 3600000);
  const fresh = bar(Date.now(), 9);
  a.registration.beforeLive(fresh);
  a.state.candles.push(fresh);
  await f.pump();
  assert.equal(f.requests.length, 1);
  const during = bar(fresh.timestamp, 15);
  a.registration.beforeLive(during);
  a.state.candles[a.state.candles.length - 1] = during;
  await f.success(f.requests[0], [bar(START + MINUTE), bar(fresh.timestamp, 4)]);
  assert.equal(a.state.candles.at(-1).close, 15);
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  assert.equal(f.requests.length, 1);
  assert.equal(environment.document.visibilityState, "hidden");
});

test("hidden REST retries use bounded backoff and offline-online recovery does not require visibility", async (t) => {
  const environment = hiddenContext(t, false),
    f = fixture(t),
    a = f.register();
  f.api.backgroundHistoryTailTargets(f.client);
  t.mock.timers.setTime(START + 2 * 3600000);
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  assert.equal(f.requests.length, 0);
  environment.navigator.onLine = true;
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  assert.equal(f.requests.length, 1);
  f.requests[0].reject(new Error("temporary endpoint outage"));
  await drain();
  await f.pump(999);
  assert.equal(f.requests.length, 1);
  await f.pump(1);
  assert.equal(f.requests.length, 2);
  assert.equal(f.requests[1].range.from, START - 120000);
  await f.success(f.requests[1], [bar(START + MINUTE)]);
  assert.equal(a.state.candles.length, 2);
  assert.equal(environment.document.visibilityState, "hidden");
});

test("explicit freeze blocks hidden reconnect and live-gap work until an awake signal", async (t) => {
  const environment = hiddenContext(t),
    f = fixture(t),
    a = f.register();
  f.api.suspendHistoryTailTargets(f.client);
  t.mock.timers.setTime(START + 2 * 3600000);
  const fresh = bar(Date.now());
  a.registration.beforeLive(fresh);
  a.state.candles.push(fresh);
  f.api.resumeHistoryTailTargets(f.client, "bank");
  await f.pump(5000);
  assert.equal(f.requests.length, 0);
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  assert.equal(f.requests.length, 1);
  await f.success(f.requests[0], [bar(START + MINUTE)]);
  assert.equal(environment.document.visibilityState, "hidden");
});

test("cache pause and client close suppress background requests independently of visibility", async (t) => {
  hiddenContext(t);
  const f = fixture(t);
  f.register();
  f.api.backgroundHistoryTailTargets(f.client);
  f.client.cachePaused = true;
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  assert.equal(f.requests.length, 0);
  f.client.cachePaused = false;
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  assert.equal(f.requests.length, 1);
  await f.success(f.requests[0]);
  t.mock.timers.setTime(START + 3600000);
  f.client.closed = true;
  f.api.resumeHistoryTailTargets(f.client);
  await f.pump();
  assert.equal(f.requests.length, 1);
});
