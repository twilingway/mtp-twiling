import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { nativeFixture } from "./native-technical-fixture.mjs";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { logicalForTime, timeForLogical } = load("model/intervals/projected-time.ts");
const { continuousTimeForLogical } = load("model/intervals/continuous-time.ts");
const { createDrawingInverse } = load("charts/drawing-inverse-projection.ts");
const day = 86_400_000;
const timestamps = [0, day, 4 * day, 5 * day].map((delta) => Date.UTC(2026, 10, 20) + delta);
const bars = timestamps.map((timestamp) => ({
  timestamp,
  open: 100,
  close: 100,
  low: 90,
  high: 110,
  volume: 5
}));
const near = (actual, expected, tolerance = 0.000001) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} should equal ${expected}`);

function installedScale(engine, width) {
  const file =
    engine === "lightweight"
      ? "../node_modules/lightweight-charts/dist/lightweight-charts.development.mjs"
      : "../node_modules/klinecharts/dist/index.esm.js";
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  if (engine === "lightweight") {
    const state = {
      _internal_isEmpty: () => false,
      _internal_baseIndex: () => bars.length - 1,
      _private__rightOffset: 0,
      _private__barSpacing: 80,
      _private__width: width,
      _private__options: { ignoreWhitespaceIndices: false }
    };
    for (const name of [
      "_internal_indexToCoordinate",
      "_internal_coordinateToIndex",
      "_private__coordinateToFloatIndex",
      "_private__rightOffsetForCoordinate"
    ]) {
      const method = source.match(
        new RegExp(`\\n    ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n    \\}`)
      )?.[0];
      assert.ok(method, `installed Lightweight ${name}`);
      state[name] = vm.runInNewContext(`({ ${method} }).${name}`, { isInteger: Number.isInteger });
    }
    return {
      index: (x) => state._internal_coordinateToIndex(x),
      coordinate: (index) => state._internal_indexToCoordinate(index),
      pan(value) {
        state._private__rightOffset = value;
      },
      zoom(value) {
        state._private__barSpacing = value;
      }
    };
  }
  const state = {
    _chartStore: { getDataList: () => bars },
    _lastBarRightSideDiffBarCount: 0,
    _barSpace: 80,
    _totalBarSpace: width
  };
  for (const name of ["coordinateToFloatIndex", "coordinateToDataIndex", "dataIndexToCoordinate"]) {
    const method = source.match(
      new RegExp(
        `TimeScaleStore\\.prototype\\.${name} = (function \\([^)]*\\) \\{[\\s\\S]*?\\n    \\});`
      )
    )?.[1];
    assert.ok(method, `installed KLine ${name}`);
    state[name] = vm.runInNewContext(`(${method})`);
  }
  return {
    index: (x) => state.coordinateToDataIndex(x),
    coordinate: (index) => state.dataIndexToCoordinate(index),
    pan(value) {
      state._lastBarRightSideDiffBarCount = value;
    },
    zoom(value) {
      state._barSpace = value;
    }
  };
}

for (const engine of ["lightweight", "kline"]) {
  test(`${engine} adapter preserves sub-bar demonstration X with installed SDK rounding at 80px spacing`, () => {
    const fixture = nativeFixture(engine);
    fixture.adapter.setData(bars, false);
    const scale = installedScale(engine, fixture.adapter.plotSize().width);
    if (engine === "lightweight") {
      const nativeScale = fixture.native.timeScale();
      nativeScale.coordinateToLogical = scale.index;
      nativeScale.logicalToCoordinate = scale.coordinate;
    } else {
      const from = fixture.native.convertFromPixel;
      const to = fixture.native.convertToPixel;
      fixture.native.convertFromPixel = (points) =>
        from(points).map((point, i) => ({
          ...point,
          dataIndex: scale.index(points[i].x)
        }));
      fixture.native.convertToPixel = (points) =>
        to(points).map((point, i) => ({
          ...point,
          x: scale.coordinate(points[i].dataIndex)
        }));
    }
    const x = scale.coordinate(1) + 25;
    const ordinary = fixture.adapter.pixelToPoint(x, 100);
    const demonstration = fixture.adapter.pixelToPoint(x, 100, { continuousTime: true });
    assert.ok(ordinary && demonstration);
    assert.notEqual(
      ordinary.timestamp,
      demonstration.timestamp,
      "ordinary drawings keep snapped bar timestamps"
    );
    near(demonstration.timestamp, timestamps[1] + ((timestamps[2] - timestamps[1]) * 25) / 80);
    near(fixture.adapter.pointToPixel(demonstration).x, x);
    scale.pan(0.5);
    near(fixture.adapter.pointToPixel(demonstration).x, x - 40);
    scale.zoom(120);
    const expected = scale.coordinate(1) + (25 / 80) * 120;
    near(
      fixture.adapter.pointToPixel(demonstration).x,
      expected,
      engine === "kline" ? 1 : 0.000001
    );
    assert.equal(fixture.adapter.pixelToPoint(-1, 100, { continuousTime: true }), null);
    assert.equal(fixture.adapter.pixelToPoint(100, NaN, { continuousTime: true }), null);
    fixture.adapter.destroy();
  });
}

test("continuous time round-trips real gaps, unloaded sides and varying month lengths", () => {
  for (const { data, interval } of [
    { data: bars, interval: day },
    {
      data: [Date.UTC(2026, 0, 31), Date.UTC(2026, 2, 1)].map((timestamp) => ({ timestamp })),
      interval: null
    }
  ]) {
    for (const index of [-2.4, -0.5, 0, 0.1, 0.49, 0.75, 1, data.length - 1, data.length + 0.25]) {
      const timestamp = continuousTimeForLogical(data, index, interval);
      assert.ok(timestamp !== null);
      near(logicalForTime(data, timestamp, interval), index);
    }
  }
  assert.equal(continuousTimeForLogical([], 0.5, day), null);
  assert.equal(continuousTimeForLogical(bars, NaN, day), null);
  assert.equal(continuousTimeForLogical(bars, Infinity, day), null);
  assert.equal(
    timeForLogical(bars, 1.3125, day),
    timestamps[1],
    "existing snapped helper is unchanged"
  );
});

test("continuous inverse refuses unavailable native centers while ordinary input still works", () => {
  const inverse = createDrawingInverse(
    () => bars,
    day,
    () => ({ width: 800, height: 600 }),
    () => [1, 100],
    () => null
  );
  assert.equal(inverse(100, 100, { continuousTime: true }), null);
  assert.deepEqual(inverse(100, 100), { timestamp: timestamps[1], value: 100 });
});
