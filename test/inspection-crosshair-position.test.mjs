import assert from "node:assert/strict";
import test from "node:test";
import { createSourceLoader } from "./technical-volume-registration-fixture.mjs";

const load = createSourceLoader({
  klinecharts: { ActionType: { OnCrosshairChange: "crosshair" }, DomPosition: { Main: "main" } }
});
const { lightweightLink } = load("charts/lightweight-link.js");
const { klineLink } = load("charts/kline-link.js");
const start = Date.UTC(2026, 11, 4, 9);
const data = Object.freeze(
  [42, 48, 54].map((close, i) =>
    Object.freeze({ timestamp: start + i * 60_000, open: close, high: close, low: close, close })
  )
);

function fixture(engine, t) {
  const positions = [],
    published = [],
    frames = new Map();
  let onNative,
    x = 20,
    nextFrame = 0;
  if (engine === "lightweight") {
    const request = globalThis.requestAnimationFrame,
      cancel = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = (callback) => {
      frames.set(++nextFrame, callback);
      return nextFrame;
    };
    globalThis.cancelAnimationFrame = (id) => frames.delete(id);
    t.after(() => {
      globalThis.requestAnimationFrame = request;
      globalThis.cancelAnimationFrame = cancel;
    });
  }
  const series = { priceToCoordinate: (value) => 100 - value };
  const link =
    engine === "lightweight"
      ? lightweightLink(
          {
            timeScale: () => ({
              timeToCoordinate: () => x,
              width: () => 200,
              getVisibleLogicalRange: () => ({ from: 0, to: 2 }),
              scrollPosition: () => 0,
              scrollToPosition() {},
              setVisibleLogicalRange() {}
            }),
            subscribeCrosshairMove: (callback) => (onNative = callback),
            setCrosshairPosition: (value, time, target) => {
              assert.equal(time, start / 1000);
              assert.equal(target, series);
              positions.push(100 - value);
            },
            clearCrosshairPosition: () => positions.push(null)
          },
          series,
          "1m",
          () => 200,
          () => 0,
          (bar) => published.push(bar),
          () => data
        )
      : klineLink(
          {
            getSize: () => ({ width: 200, height: 200 }),
            getBarSpace: () => 8,
            setBarSpace() {},
            scrollByDistance() {},
            executeAction: (action, position) => {
              assert.equal(action, "crosshair");
              positions.push(position.paneId === false ? null : position.y);
            }
          },
          "1m",
          ({ value }) => ({ x, y: 100 - value })
        );
  return {
    link,
    positions,
    published,
    setX: (value) => (x = value),
    refresh() {
      link.setTimeWindow(data, { kind: "time", to: data.at(-1).timestamp });
      for (const [id, callback] of frames) {
        frames.delete(id);
        callback();
      }
    },
    native() {
      if (engine === "kline") link.acceptNativeCrosshair();
      else onNative({ sourceEvent: {}, time: start / 1000, seriesData: new Map() });
    },
    synthetic() {
      if (onNative) onNative({ point: { x, y: 81 }, seriesData: new Map() });
    }
  };
}

for (const engine of ["lightweight", "kline"]) {
  test(`${engine}: inspection follows the supplied value and legacy links still follow close`, (t) => {
    const f = fixture(engine, t);
    f.link.setCrosshair(data, start + 10_000, 19);
    assert.equal(f.positions.at(-1), 81);
    f.synthetic();
    assert.deepEqual(f.published, []);
    f.link.setCrosshair(data, start, 0);
    assert.equal(f.positions.at(-1), 100);
    f.link.setCrosshair(data, start);
    assert.equal(f.positions.at(-1), 58);
    for (const value of [NaN, Infinity, -Infinity]) {
      f.link.setCrosshair(data, start, value);
      assert.equal(f.positions.at(-1), 58);
    }
    f.link.setCrosshair(data, null, 19);
    assert.equal(f.positions.at(-1), null);
    const clearedCount = f.positions.length;
    f.refresh();
    assert.equal(f.positions.length, clearedCount);
    f.link.setCrosshair(data, start);
    assert.equal(f.positions.at(-1), 58);
  });

  test(`${engine}: camera refresh preserves inspection value, while native hover relinquishes it`, (t) => {
    const f = fixture(engine, t);
    f.link.setCrosshair(data, start, 19);
    f.refresh();
    assert.deepEqual(f.positions, [81, 81]);
    f.setX(201);
    f.link.setCrosshair(data, start, 19);
    assert.equal(f.positions.at(-1), null);
    f.setX(20);
    f.refresh();
    assert.equal(f.positions.at(-1), 81);
    f.native();
    const nativeCount = f.positions.length;
    f.refresh();
    f.link.setCrosshair(data, null);
    assert.equal(f.positions.length, nativeCount);
    if (engine === "lightweight") assert.deepEqual(f.published, [data[0]]);
    f.link.setCrosshair(data, start);
    assert.equal(f.positions.at(-1), 58);
    f.link.dispose?.();
  });
}

test("Lightweight: clearing or disposing before the queued camera frame prevents stale inspection", (t) => {
  const f = fixture("lightweight", t);
  f.link.setCrosshair(data, start, 19);
  f.link.setTimeWindow(data, { kind: "time", to: data.at(-1).timestamp });
  f.link.setCrosshair(data, null);
  f.refresh();
  assert.deepEqual(f.positions, [81, null]);
  f.link.setCrosshair(data, start, 19);
  f.link.setTimeWindow(data, { kind: "time", to: data.at(-1).timestamp });
  f.link.dispose();
  f.refresh();
  assert.deepEqual(f.positions, [81, null, 81]);
});
