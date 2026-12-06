import assert from "node:assert/strict";
import test from "node:test";
import { sourceModules } from "./helpers/watchlist-sections.mjs";

function fixture() {
  let read;
  const api = sourceModules({
    react: {
      useSyncExternalStore(subscribe, getSnapshot, serverSnapshot) {
        assert.equal(getSnapshot, serverSnapshot);
        read = { subscribe, getSnapshot };
        return getSnapshot();
      }
    }
  })("screens/terminal/chart-values-observer.ts");
  return { ...api, capture: (controller) => { api.useChartValuesRevision(controller); return read; } };
}

test("cache settlement refreshes an already-rendered values reader without a candle or crosshair state update", () => {
  const f = fixture(), controller = {},
    store = f.capture(controller),
    state = { candles: [{ close: 10 }], crosshairTime: 1000 };
  let cached = 9, rendered, renders = 0;
  const render = () => {
    const revision = f.useChartValuesRevision(controller);
    renders++;
    return { value: cached, candle: state.candles[0].close, time: state.crosshairTime, revision };
  };
  const stop = store.subscribe(() => { rendered = render(); });
  rendered = render();
  state.candles = [{ close: 12 }];
  rendered = render(); // React's state render runs before chart-lifecycle's passive cache update.
  assert.deepEqual(rendered, { value: 9, candle: 12, time: 1000, revision: 0 });
  cached = 11;
  assert.equal(rendered.value, 9, "updating the adapter cache alone cannot refresh React readers");
  f.notifyChartValues(controller);
  assert.deepEqual(rendered, { value: 11, candle: 12, time: 1000, revision: 1 });
  assert.equal(renders, 3);
  stop();
});

test("closed-market async initialization notifies its own controller, subscriptions stay stable and unsubscribe stops callbacks", () => {
  const f = fixture(), first = { owner: "same-profile" }, second = { owner: "same-profile" },
    firstStore = f.capture(first), secondStore = f.capture(second);
  let firstCalls = 0, secondCalls = 0;
  const stopFirst = firstStore.subscribe(() => firstCalls++), stopSecond = secondStore.subscribe(() => secondCalls++);
  f.notifyChartValues(first); // Async adapter factory finished with no subsequent quote or hover.
  assert.equal(firstStore.getSnapshot(), 1);
  assert.equal(secondStore.getSnapshot(), 0);
  assert.equal(firstCalls, 1);
  assert.equal(secondCalls, 0);
  const reread = f.capture(first);
  assert.equal(reread.subscribe, firstStore.subscribe);
  assert.equal(reread.getSnapshot, firstStore.getSnapshot);
  stopFirst();
  f.notifyChartValues(first);
  assert.equal(firstCalls, 1);
  assert.equal(firstStore.getSnapshot(), 2);
  f.notifyChartValues(second);
  assert.equal(secondCalls, 1);
  stopSecond();
});
