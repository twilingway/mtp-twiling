import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

class Clock {
  time = 0;
  serial = 0;
  timers = new Map();
  now = () => this.time;
  setTimeout = (callback, delay) => {
    const id = ++this.serial;
    this.timers.set(id, { callback, at: this.time + delay });
    return id;
  };
  clearTimeout = (id) => this.timers.delete(id);
  tick(delay) {
    const until = this.time + delay;
    for (let count = 0; count < 200; count++) {
      const next = [...this.timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > until) {
        this.time = until;
        return;
      }
      this.time = next[1].at;
      this.timers.delete(next[0]);
      next[1].callback();
    }
    assert.fail("Unbounded recovery timer loop");
  }
}
class Socket {
  readyState = 0;
  onopen = null;
  onmessage = null;
  onclose = null;
  onerror = null;
  sent = [];
  closed = 0;
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  message(data) {
    this.onmessage?.({ data: typeof data === "string" ? data : JSON.stringify(data) });
  }
  send(data) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
    this.closed++;
  }
  drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code, wasClean: false });
  }
  ack() {
    const command = JSON.parse(this.sent.at(-1));
    for (const arg of command.args) this.message({ event: command.op, id: command.id, arg });
  }
}
const spot = { provider: "okx", category: "spot", symbol: "BTC-USDT" };
function publicFixture(provider) {
  const clock = new Clock(),
    sockets = [],
    events = [];
  const factory = () => {
    const socket = new Socket();
    sockets.push(socket);
    return socket;
  };
  const load = sourceLoader();
  const stream =
    provider === "bybit"
      ? new (load("services/providers/bybit/websocket.ts").BybitStream)("linear", {
          clock,
          socketFactory: factory,
          recovery: { online: () => true, listen: () => () => {} },
          onEvent: (event) => events.push(event)
        })
      : new (load("services/providers/okx/stream.ts").OkxStream)({
          clock,
          socket: factory,
          onQuote: (quote) => events.push(quote),
          onCandles() {}
        });
  stream.setSubscriptions(
    provider === "bybit" ? { tickers: ["BTCUSDT"], candles: [] } : { tickers: [spot], candles: [] }
  );
  stream.start();
  return {
    stream,
    clock,
    sockets,
    events,
    open(socket = sockets.at(-1)) {
      socket.open();
      if (provider === "okx") socket.ack();
    }
  };
}

for (const provider of ["bybit", "okx"]) {
  test(`${provider}: hidden endpoint retries slowly after fast budget without online events`, () => {
    const f = publicFixture(provider);
    f.clock.tick(100_000);
    assert.equal(f.sockets.length, 6);
    assert.equal(f.clock.timers.size, 1);
    f.clock.tick(20_999);
    assert.equal(f.sockets.length, 6);
    f.clock.tick(1);
    assert.equal(f.sockets.length, 7);
    f.open();
    const socket = f.sockets.at(-1);
    socket.message(
      provider === "bybit"
        ? {
            topic: "tickers.BTCUSDT",
            type: "snapshot",
            ts: 1000,
            data: { symbol: "BTCUSDT", lastPrice: "100" }
          }
        : {
            arg: { channel: "tickers", instId: spot.symbol },
            data: [
              {
                instId: spot.symbol,
                instType: "SPOT",
                ts: "1790000000000",
                last: "100",
                open24h: "90"
              }
            ]
          }
    );
    assert.equal(f.events.length, 1);
    f.stream.dispose();
    assert.equal(f.clock.timers.size, 0);
    f.clock.tick(120_000);
    f.stream.wake();
    assert.equal(f.sockets.length, 7);
  });

  test(`${provider}: healthy pong burst preserves one socket and one subscription`, () => {
    const f = publicFixture(provider);
    f.open();
    f.clock.time = 25_000;
    f.sockets[0].message(
      provider === "bybit" ? { op: "ping", ret_msg: "pong", success: true } : "pong"
    );
    const sent = f.sockets[0].sent.length;
    for (let i = 0; i < 10; i++) f.stream.wake();
    assert.equal(f.sockets.length, 1);
    assert.equal(f.sockets[0].sent.length, sent);
    f.stream.dispose();
    assert.equal(f.clock.timers.size, 0);
  });

  for (const state of [0, 1, 2]) {
    test(`${provider}: frozen stale socket state ${state} retires late callbacks without waiting onclose`, () => {
      const f = publicFixture(provider);
      if (state !== 0) f.open();
      const old = f.sockets[0];
      const callbacks = {
        open: old.onopen,
        message: old.onmessage,
        close: old.onclose,
        error: old.onerror
      };
      old.readyState = state;
      f.clock.time += 120_000;
      for (let i = 0; i < 5; i++) f.stream.wake();
      assert.equal(f.sockets.length, 2);
      // OKX retires an already-CLOSING socket without calling close() a second time.
      assert.equal(old.closed, provider === "okx" && state === 2 ? 0 : 1);
      for (const name of ["onopen", "onmessage", "onclose", "onerror"])
        assert.equal(old[name], null);
      assert.equal(f.clock.timers.size, 1, "only the new connection deadline remains");
      callbacks.open?.();
      callbacks.message?.({ data: "pong" });
      callbacks.close?.({ code: 1006, wasClean: false });
      callbacks.error?.();
      assert.equal(f.events.length, 0);
      assert.equal(f.sockets.length, 2);
      assert.equal(f.sockets[1].sent.length, 0);
      f.open();
      assert.equal(f.sockets[1].sent.length, 1);
      f.stream.dispose();
      assert.equal(f.clock.timers.size, 0);
    });
  }

  test(`${provider}: wake respects connect and retry deadlines`, () => {
    const f = publicFixture(provider);
    for (let i = 0; i < 5; i++) f.stream.wake();
    assert.equal(f.sockets.length, 1);
    f.sockets[0].drop();
    f.clock.time = 999;
    f.stream.wake();
    assert.equal(f.sockets.length, 1);
    f.clock.time = 1000;
    f.stream.wake();
    assert.equal(f.sockets.length, 2);
    f.stream.dispose();
    assert.equal(f.clock.timers.size, 0);
  });
}

function bankFixture() {
  const clock = new Clock(),
    sockets = [],
    data = [];
  class TestDate extends Date {
    static now() {
      return clock.time;
    }
  }
  class WebSocket extends Socket {
    static OPEN = 1;
    constructor() {
      super();
      sockets.push(this);
    }
  }
  const intervals = new Map();
  const context = vm.createContext({
    Date: TestDate,
    WebSocket,
    DOMException,
    AbortSignal,
    AbortController,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    setInterval: (callback) => {
      const id = ++clock.serial;
      intervals.set(id, callback);
      return id;
    },
    clearInterval: (id) => intervals.delete(id)
  });
  const root = fileURLToPath(new URL("../src/", import.meta.url)),
    modules = new Map();
  function load(relative) {
    const file = path.resolve(root, relative).replace(/\.js$/, ".ts");
    assert.ok(!path.relative(root, file).startsWith(".."));
    if (modules.has(file)) return modules.get(file).exports;
    const module = { exports: {} };
    modules.set(file, module);
    const code = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
    }).outputText;
    new vm.Script(`(function(require,module,exports){${code}\n})`, { filename: file }).runInContext(
      context
    )(
      (spec) => load(path.relative(root, path.resolve(path.dirname(file), spec))),
      module,
      module.exports
    );
    return module.exports;
  }
  const { BankTransport } = load("services/tbank-transport.ts");
  const transport = new BankTransport("fixture-only", {
    connecting() {},
    open() {},
    data: (value) => data.push(value),
    error() {}
  });
  transport.connect();
  return { clock, sockets, transport, data, intervals };
}

for (const state of [0, 1, 2]) {
  test(`bank: stale state ${state} reconnects once and ignores retired callbacks`, () => {
    const f = bankFixture(),
      old = f.sockets[0];
    if (state !== 0) old.open();
    const callbacks = [old.onopen, old.onmessage, old.onclose, old.onerror];
    old.readyState = state;
    f.clock.time += 120_000;
    for (let i = 0; i < 5; i++) f.transport.wake();
    assert.equal(f.sockets.length, 2);
    callbacks[0]?.();
    callbacks[1]?.({ data: '{"ping":{}}' });
    callbacks[2]?.({ code: 4016 });
    callbacks[3]?.();
    assert.equal(f.data.length, 0);
    f.sockets[1].open();
    f.clock.time += 120_000;
    for (const callback of [...f.intervals.values()]) callback();
    assert.equal(f.sockets.length, 3);
    f.transport.close();
    assert.equal(f.clock.timers.size + f.intervals.size, 0);
  });
}

test("bank: valid ping without trades keeps healthy wake bursts inert; malformed JSON cannot refresh liveness", () => {
  const f = bankFixture();
  f.sockets[0].open();
  f.clock.time = 40_000;
  f.sockets[0].message({ ping: { time: new Date(40_000).toISOString() } });
  f.clock.time = 60_000;
  for (let i = 0; i < 10; i++) f.transport.wake();
  assert.equal(f.sockets.length, 1);
  assert.equal(f.sockets[0].sent.length, 1);
  f.clock.time = 90_000;
  f.sockets[0].message("invalid");
  f.transport.wake();
  assert.equal(f.sockets.length, 2);
  f.transport.close();
});

test("bank: terminal auth stays terminal and rate deadline survives repeated wake/connect", () => {
  const auth = bankFixture();
  auth.sockets[0].drop(4016);
  auth.clock.time = 120_000;
  auth.transport.wake();
  auth.transport.connect();
  assert.equal(auth.sockets.length, 1);
  assert.equal(auth.clock.timers.size + auth.intervals.size, 0);
  auth.transport.close();
  const rate = bankFixture();
  rate.sockets[0].drop(4008);
  for (let i = 0; i < 5; i++) {
    rate.transport.wake();
    rate.transport.connect();
  }
  rate.clock.tick(59_999);
  assert.equal(rate.sockets.length, 1);
  rate.clock.tick(1);
  assert.equal(rate.sockets.length, 2);
  rate.sockets[1].drop(4008);
  rate.transport.close();
  rate.clock.tick(120_000);
  rate.transport.wake();
  assert.equal(rate.sockets.length, 2);
  assert.equal(rate.clock.timers.size + rate.intervals.size, 0);
});

test("market wake forwards only to existing transports and respects pause/disposal", () => {
  const { MarketClient } = sourceLoader()("services/market-client.ts");
  const calls = [];
  const client = Object.create(MarketClient.prototype);
  client.bank = { wake: () => calls.push("bank") };
  client.publicMarket = { wake: () => calls.push("public") };
  client.closedValue = false;
  client.paused = false;
  client.wakeTransports();
  assert.deepEqual(calls, ["bank", "public"]);
  client.paused = true;
  client.wakeTransports();
  client.paused = false;
  client.closedValue = true;
  client.wakeTransports();
  assert.deepEqual(calls, ["bank", "public"]);
});

test("public wake preserves ticker/candle ownership without sync, start or REST snapshots", () => {
  const { PublicMarket } = sourceLoader()("services/market-public.ts");
  const calls = [];
  const market = Object.create(PublicMarket.prototype);
  market.lifetime = new AbortController();
  market.cachePaused = false;
  market.streams = new Map([["linear", { wake: () => calls.push("bybit") }]]);
  market.okx = { wake: () => calls.push("okx") };
  market.wake();
  assert.deepEqual(calls, ["bybit", "okx"]);
  market.cachePaused = true;
  market.wake();
  market.cachePaused = false;
  market.lifetime.abort();
  market.wake();
  assert.deepEqual(calls, ["bybit", "okx"]);
});
