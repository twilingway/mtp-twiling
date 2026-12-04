import assert from "node:assert/strict";
import test from "node:test";
import { createSourceLoader } from "./technical-volume-registration-fixture.mjs";
import { nativeFixture } from "./native-technical-fixture.mjs";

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
const future = Object.freeze({ x: 180.25, y: 81.75 });

function fixture(engine, t, pixelApi = true) {
  const positions = [],
    published = [],
    frames = new Map();
  let onNative,
    nextFrame = 0;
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
  const series = { priceToCoordinate: (value) => 100 - value };
  const chart = {
    timeScale: () => ({
      timeToCoordinate: () => 20,
      width: () => 200,
      getVisibleLogicalRange: () => ({ from: 0, to: 2 }),
      scrollPosition: () => 0,
      scrollToPosition() {},
      setVisibleLogicalRange() {}
    }),
    subscribeCrosshairMove: (callback) => (onNative = callback),
    setCrosshairPosition: (value, time, target) => {
      assert.equal(target, series);
      positions.push({ kind: "real", time, y: 100 - value });
    },
    clearCrosshairPosition: () => positions.push(null),
    getSize: () => ({ width: 200, height: 200 }),
    getBarSpace: () => 8,
    setBarSpace() {},
    scrollByDistance() {},
    executeAction: (action, point) => {
      assert.equal(action, "crosshair");
      assert.deepEqual(
        Object.keys(point).sort(),
        point.paneId === false ? ["paneId"] : ["paneId", "x", "y"]
      );
      positions.push(point.paneId === false ? null : { ...point });
    }
  };
  if (pixelApi)
    chart.setCrosshairPositionByCoordinates = function (x, y, target) {
      assert.equal(this, chart);
      assert.equal(target, series);
      positions.push({ x, y, paneId: "candle_pane" });
    };
  const link =
    engine === "lightweight"
      ? lightweightLink(
          chart,
          series,
          "1m",
          () => 200,
          () => 0,
          (bar) => published.push(bar),
          () => data
        )
      : klineLink(chart, "1m", ({ value }) => ({ x: 20, y: 100 - value }));
  return {
    link,
    positions,
    published,
    refresh(queueOnly = false) {
      link.setTimeWindow(data, { kind: "time", to: data.at(-1).timestamp });
      if (!queueOnly)
        for (const [id, callback] of frames) {
          frames.delete(id);
          callback();
        }
    },
    synthetic() {
      onNative?.({ point: future, seriesData: new Map() });
    },
    native() {
      if (engine === "kline") link.acceptNativeCrosshair();
      else onNative({ sourceEvent: {}, time: start / 1000, seriesData: new Map() });
    }
  };
}

for (const engine of ["lightweight", "kline"]) {
  test(`${engine}: future pixels replace real crosshair without clamping or stale time refresh`, (t) => {
    const f = fixture(engine, t);
    f.link.setCrosshair(data, data.at(-1).timestamp, 19);
    const real = f.positions.at(-1);
    assert.equal(real.y, 81);
    f.refresh(true);
    f.link.setInspectionCrosshair(future);
    assert.deepEqual(f.positions.at(-1), { ...future, paneId: "candle_pane" });
    const futureCount = f.positions.length;
    f.refresh();
    assert.equal(f.positions.length, futureCount);
    f.synthetic();
    assert.deepEqual(f.published, []);
    f.link.setCrosshair(data, data.at(-1).timestamp, 19);
    assert.deepEqual(f.positions.at(-1), real);
    f.link.setInspectionCrosshair(future);
    // The legacy clear must also own a future pixel crosshair.
    f.link.setCrosshair(data, null);
    assert.equal(f.positions.at(-1), null);
    const clearedCount = f.positions.length;
    f.link.setInspectionCrosshair(null);
    f.link.setCrosshair(data, null);
    f.refresh();
    assert.equal(f.positions.length, clearedCount);
  });

  test(`${engine}: invalid pixels clear both native lines and labels idempotently`, (t) => {
    const f = fixture(engine, t);
    for (const point of [
      null,
      { x: -1, y: 10 },
      { x: 200, y: 10 },
      { x: 10, y: 200 },
      { x: NaN, y: 10 },
      { x: 10, y: Infinity },
      { x: -Infinity, y: 10 }
    ]) {
      f.link.setInspectionCrosshair(future);
      f.link.setInspectionCrosshair(point);
      assert.equal(f.positions.at(-1), null);
      const count = f.positions.length;
      f.link.setInspectionCrosshair(null);
      f.link.setCrosshair(data, null);
      assert.equal(f.positions.length, count);
    }
    f.link.setInspectionCrosshair({ x: 0, y: 0 });
    assert.deepEqual(f.positions.at(-1), { x: 0, y: 0, paneId: "candle_pane" });
  });

  test(`${engine}: native hover relinquishes future ownership before later clears`, (t) => {
    const f = fixture(engine, t);
    f.link.setInspectionCrosshair(future);
    f.native();
    f.link.setInspectionCrosshair(null);
    f.link.setCrosshair(data, null);
    f.refresh();
    assert.equal(f.positions.length, 1);
    if (engine === "lightweight") assert.deepEqual(f.published, [data[0]]);
  });

  test(`${engine}: public adapter exposes the pixel API and preserves raw candles`, () => {
    const f = nativeFixture(engine);
    const pixels = [];
    if (engine === "lightweight")
      f.native.setCrosshairPositionByCoordinates = (...args) => pixels.push(args);
    f.adapter.setData(data, false);
    const writes = f.primaryWrites(),
      camera = f.camera();
    const raw = engine === "lightweight" ? f.activeSeries()[0].data : f.native.getDataList();
    const before = structuredClone(raw);
    f.adapter.setInspectionCrosshair(future);
    if (engine === "lightweight") {
      assert.equal(pixels.length, 1);
      assert.equal(pixels[0][0], future.x);
      assert.equal(pixels[0][1], future.y);
      assert.equal(pixels[0][2], f.activeSeries()[0]);
    } else assert.deepEqual(f.calls.at(-1), ["crosshair", { ...future, paneId: "candle_pane" }]);
    f.adapter.setInspectionCrosshair(null);
    f.adapter.setLinkedCrosshair(null);
    assert.equal(f.primaryWrites(), writes);
    assert.deepEqual(f.camera(), camera);
    assert.deepEqual(raw, before);
    f.adapter.destroy();
  });
}

test("Lightweight: missing native build hook is explicit and legacy mocks remain valid", (t) => {
  const f = fixture("lightweight", t, false);
  f.link.setCrosshair(data, start);
  assert.equal(f.positions.at(-1).kind, "real");
  assert.throws(
    () => f.link.setInspectionCrosshair(future),
    /native pixel crosshair build hook is missing/
  );
  assert.equal(f.positions.length, 1);
  f.link.setInspectionCrosshair(null);
  assert.equal(f.positions.at(-1), null);
});
