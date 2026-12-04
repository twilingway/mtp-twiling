import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const bundle = await build({
  entryPoints: [fileURLToPath(new URL("../src/model/ohlc-inspection.ts", import.meta.url))],
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
  logLevel: "silent"
});
const { createOhlcInspection, OHLC_HOLD_MS } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`
);

const point = { x: 20, y: 40 };
const touch = (id = 1, startedAt = 0) => ({ id, point, touch: true, startedAt });

function simulate(onHold, onActivate) {
  let now = 0;
  const jobs = [];
  const shown = [];
  const activated = [];
  const inspection = createOhlcInspection(
    onHold,
    (timestamp) => shown.push(timestamp),
    (run, delay) => {
      assert.equal(delay, OHLC_HOLD_MS);
      const job = { run, at: now + delay, cancelled: false, fired: false };
      jobs.push(job);
      return () => {
        job.cancelled = true;
      };
    },
    (timestamp) => {
      activated.push(timestamp);
      onActivate?.(inspection, timestamp, shown);
    }
  );
  return {
    inspection,
    shown,
    activated,
    jobs,
    current: () => shown.at(-1) ?? null,
    advance(milliseconds) {
      now += milliseconds;
      for (const job of jobs) {
        if (job.cancelled || job.fired || job.at > now) continue;
        job.fired = true;
        job.run();
      }
    }
  };
}

for (const onHold of [false, true]) {
  test(`touch claims inspection after 480 ms with mouse hold setting ${onHold}`, () => {
    const state = simulate(onHold, (inspection, timestamp, shown) => {
      assert.equal(inspection.active(), true);
      assert.equal(inspection.owns(1), true);
      assert.equal(timestamp, 1000);
      assert.deepEqual(shown, [], "ownership transfers before publishing the card");
    });
    const { inspection } = state;
    inspection.down(touch(), 1000);
    assert.equal(inspection.touchPress(), true);
    assert.equal(inspection.hasPress(1), true);
    assert.equal(inspection.active(), false);
    assert.equal(inspection.owns(1), false);
    state.advance(OHLC_HOLD_MS - 1);
    assert.equal(state.current(), null);
    state.advance(1);
    assert.equal(state.current(), 1000);
    assert.deepEqual(state.activated, [1000]);
    inspection.hover(9000);
    assert.equal(state.current(), 1000);
  });

  test(`claimed touch follows many candles, retains empty-space ownership and pins release: ${onHold}`, () => {
    const state = simulate(onHold);
    const { inspection } = state;
    inspection.down(touch(), 1000);
    state.advance(OHLC_HOLD_MS);
    for (let index = 2; index <= 30; index++) {
      inspection.move(1, { x: index * 30, y: 200 }, () => index * 1000);
      assert.equal(state.current(), index * 1000);
      assert.equal(inspection.owns(1), true);
    }
    inspection.move(2, point, () => assert.fail("other pointer must not sample a bar"));
    inspection.move(1, point, () => null);
    assert.equal(state.current(), null);
    assert.equal(inspection.owns(1), true);
    assert.equal(inspection.touchPress(), true);
    inspection.move(1, { x: 600, y: 800 }, () => 40000);
    inspection.move(1, { x: 610, y: 800 }, () => 40000);
    assert.equal(state.current(), 40000);
    assert.equal(state.shown.filter((timestamp) => timestamp === 40000).length, 1);
    inspection.up(1, { x: 610, y: 800 }, 40000, 1000);
    assert.equal(inspection.active(), false);
    assert.equal(inspection.owns(1), false);
    assert.equal(inspection.touchPress(), false);
    inspection.leave();
    inspection.hover(9000);
    assert.equal(state.current(), 40000);
  });

  test(`short tap dismisses a pinned card and a new hold can reenter: ${onHold}`, () => {
    const state = simulate(onHold);
    const { inspection } = state;
    inspection.down(touch(), 1000);
    state.advance(OHLC_HOLD_MS);
    inspection.up(1, point, 1000, 500);
    inspection.down(touch(2, 500), 2000);
    inspection.up(2, point, 2000, 550);
    state.advance(OHLC_HOLD_MS);
    assert.equal(state.current(), null);
    inspection.down(touch(3, 1000), 3000);
    state.advance(OHLC_HOLD_MS);
    inspection.up(3, point, 3000, 1500);
    assert.equal(state.current(), 3000);
    inspection.down(touch(4, 1500), 4000);
    state.advance(OHLC_HOLD_MS);
    assert.equal(inspection.owns(4), true);
    assert.equal(state.current(), 4000, "pinned dismiss flag must not skip the next hold");
    assert.deepEqual(state.activated, [1000, 3000, 4000]);
  });

  test(`pre-hold panning and leaving the initial candle never claim touch: ${onHold}`, () => {
    for (const [nextPoint, timestamp] of [
      [{ x: 29, y: 40 }, 1000],
      [{ x: 21, y: 40 }, 2000],
      [{ x: 20, y: 41 }, null]
    ]) {
      const state = simulate(onHold);
      const { inspection } = state;
      inspection.down(touch(), 1000);
      inspection.move(1, nextPoint, () => timestamp);
      assert.equal(inspection.hasPress(1), false);
      state.advance(OHLC_HOLD_MS);
      inspection.up(1, point, 1000, 500);
      assert.equal(state.current(), null);
      assert.deepEqual(state.activated, []);
    }
    const state = simulate(onHold);
    state.inspection.down(touch(), 1000);
    state.inspection.move(1, { x: 28, y: 40 }, () => 1000);
    state.advance(OHLC_HOLD_MS);
    assert.equal(state.inspection.owns(1), true, "exactly 8 px remains within tap slop");
  });

  test(`second finger, cancel and clear terminate touch without stale timer resurrection: ${onHold}`, () => {
    for (const active of [false, true]) {
      for (const end of [
        (inspection) => inspection.down(touch(2), 2000),
        (inspection) => inspection.cancel(1),
        (inspection) => inspection.clear()
      ]) {
        const state = simulate(onHold);
        const { inspection } = state;
        inspection.down(touch(), 1000);
        if (active) state.advance(OHLC_HOLD_MS);
        end(inspection);
        assert.equal(inspection.active(), false);
        assert.equal(inspection.owns(1), false);
        assert.equal(inspection.hasPress(1), false);
        assert.equal(state.current(), null);
        state.jobs[0].run();
        inspection.move(1, point, () => assert.fail("ended touch must not sample"));
        inspection.up(1, point, 1000, 900);
        inspection.up(2, point, 2000, 900);
        assert.equal(state.current(), null);
      }
    }
  });
}

test("release or leave in empty space clears selection without reviving the preceding candle", () => {
  for (const leave of [
    (inspection) => inspection.move(1, { x: 900, y: 900 }, () => null),
    (inspection) => inspection.leave(),
    () => {}
  ]) {
    const state = simulate(false);
    const { inspection } = state;
    inspection.down(touch(), 1000);
    state.advance(OHLC_HOLD_MS);
    leave(inspection);
    assert.equal(inspection.owns(1), true);
    inspection.up(1, { x: 900, y: 900 }, null, 900);
    assert.equal(state.current(), null);
    assert.equal(inspection.owns(1), false);
    inspection.leave();
    assert.equal(state.current(), null);
  }
});

test("short touches retain fast-mode behavior without triggering hold activation", () => {
  for (const onHold of [true, false]) {
    const state = simulate(onHold);
    state.inspection.down(touch(), 1000);
    state.inspection.up(1, point, 1000, 80);
    state.advance(OHLC_HOLD_MS);
    assert.equal(state.current(), onHold ? null : 1000);
    assert.deepEqual(state.activated, []);
    assert.equal(state.inspection.active(), false);
    assert.equal(state.inspection.owns(1), false);
  }
});

test("mouse hover and button hold retain their existing delay and release behavior", () => {
  const fast = simulate(false);
  fast.inspection.hover(1000);
  assert.equal(fast.current(), 1000);
  assert.equal(fast.jobs.length, 0);
  fast.inspection.down({ ...touch(), touch: false }, 2000);
  fast.advance(OHLC_HOLD_MS);
  assert.equal(fast.current(), null);
  assert.equal(fast.inspection.active(), false);
  assert.equal(fast.inspection.touchPress(), false);

  const hold = simulate(true);
  hold.inspection.hover(1000);
  hold.inspection.hover(1000);
  assert.equal(hold.jobs.length, 1);
  hold.inspection.hover(2000);
  hold.jobs[0].run();
  assert.equal(hold.current(), null, "superseded hover timer cannot publish");
  hold.advance(OHLC_HOLD_MS);
  assert.equal(hold.current(), 2000);
  hold.inspection.leave();
  assert.equal(hold.current(), null);
  hold.inspection.down({ ...touch(), touch: false }, 3000);
  hold.advance(OHLC_HOLD_MS);
  assert.equal(hold.current(), 3000);
  assert.equal(hold.inspection.active(), false);
  assert.equal(hold.inspection.owns(1), false);
  hold.inspection.up(1, point, 3000, 1000);
  assert.equal(hold.current(), null);
  assert.deepEqual(hold.activated, []);
});

test("activation callbacks can cancel synchronously without publishing a stale card", () => {
  const state = simulate(false, (inspection) => inspection.clear());
  state.inspection.down(touch(), 1000);
  state.advance(OHLC_HOLD_MS);
  assert.equal(state.current(), null);
  assert.deepEqual(state.shown, []);
  assert.equal(state.inspection.active(), false);
});

test("an earlier release timer cannot activate or overwrite a later touch", () => {
  const state = simulate(true);
  const { inspection } = state;
  inspection.down(touch(), 1000);
  inspection.up(1, point, 1000, 100);
  inspection.down(touch(2, 100), 2000);
  state.jobs[0].run();
  assert.equal(inspection.active(), false);
  assert.equal(inspection.hasPress(2), true);
  assert.equal(state.current(), null);
  state.advance(OHLC_HOLD_MS);
  assert.equal(inspection.owns(2), true);
  inspection.cancel(1);
  inspection.up(1, point, 1000, 1000);
  assert.equal(inspection.owns(2), true);
  assert.equal(state.current(), 2000);
  assert.deepEqual(state.activated, [2000]);
});
