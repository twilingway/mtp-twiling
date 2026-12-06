import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { installedMethod } from "./kline-async-fixture.mjs";

const globals = {
    Math,
    ActionType: { OnVisibleRangeChange: "range" },
    LoadDataType: { Forward: "forward", Backward: "backward" }
  },
  methods = Object.fromEntries(
    [
      "dataIndexToCoordinate",
      "getOffsetRightDistance",
      "adjustVisibleRange",
      "setTotalBarSpace"
    ].map((name) => [name, installedMethod("TimeScaleStore", name, globals)])
  ),
  code = ts.transpileModule(
    readFileSync(new URL("../src/charts/kline-responsive-resize.ts", import.meta.url), "utf8"),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }
  ).outputText;

function fixture({ gap = 300, spacing = 2.616438356, count = 1000 } = {}) {
  const callbacks = [],
    observers = [],
    writes = [],
    yRange = { from: 12.3, to: 45.6 },
    container = { clientWidth: 1440 };
  let muted = 0,
    userCameraChanges = 0,
    resizes = 0,
    retired = false,
    afterLayout = () => {},
    layoutCalls = 0;
  const data = Array.from({ length: count }, (_, index) => ({ timestamp: index * 60_000 }));
  const store = {
    _totalBarSpace: 1330,
    _barSpace: spacing,
    _lastBarRightSideDiffBarCount: gap / spacing,
    _scrollLimitRole: 0,
    _minVisibleBarCount: { left: 2, right: 2 },
    _chartStore: {
      getDataList: () => data,
      getActionStore: () => ({ execute() {} }),
      adjustVisibleDataList() {},
      executeLoadMoreCallback() {},
      executeLoadDataCallback() {},
      getTooltipStore: () => ({ recalculateCrosshair() {} })
    },
    ...methods
  };
  const chart = {
    getDataList: () => data,
    getSize: () => ({ width: store._totalBarSpace, height: 700 }),
    getBarSpace: () => store._barSpace,
    getOffsetRightDistance: () => store.getOffsetRightDistance(),
    convertToPixel(points) {
      const project = (point) => ({ x: store.dataIndexToCoordinate(point.dataIndex) });
      return Array.isArray(points) ? points.map(project) : project(points);
    },
    resize() {
      resizes++;
      store.setTotalBarSpace(container.clientWidth - 110);
    },
    scrollByDistance(distance, duration) {
      assert.equal(duration, 0);
      assert.ok(muted > 0, "automatic correction belongs to a programmatic epoch");
      writes.push(distance);
      store._lastBarRightSideDiffBarCount -= distance / store._barSpace;
      store.adjustVisibleRange();
      if (!muted) userCameraChanges++;
    }
  };
  const exports = {};
  class ResizeObserver {
    constructor(callback) {
      this.callback = callback;
      observers.push(this);
    }
    observe(target) {
      this.target = target;
    }
    disconnect() {
      this.target = null;
    }
  }
  vm.runInNewContext(code, {
    exports,
    require: () => ({ DomPosition: { Main: "main" } }),
    ResizeObserver
  });
  const observer = exports.attachKlineResponsiveResize(
    chart,
    container,
    {
      programmatic(action) {
        muted++;
        try {
          return action();
        } finally {
          muted--;
        }
      }
    },
    (resize) => {
      if (!resize(!retired)) return;
      layoutCalls++;
      afterLayout();
    }
  );
  const anchor = () =>
    (store._totalBarSpace - chart.getOffsetRightDistance() - spacing / 2) / store._totalBarSpace;
  return {
    chart,
    store,
    container,
    observer,
    writes,
    yRange,
    anchor,
    get resizes() {
      return resizes;
    },
    get layoutCalls() {
      return layoutCalls;
    },
    get userCameraChanges() {
      return userCameraChanges;
    },
    scheduleResize(width) {
      container.clientWidth = width;
      callbacks.push(() => observers[0].callback([]));
    },
    deliver() {
      while (callbacks.length) callbacks.shift()();
    },
    set retired(value) {
      retired = value;
    },
    set afterLayout(action) {
      afterLayout = action;
    },
    setOffset(bars) {
      store._lastBarRightSideDiffBarCount = bars;
    },
    pixel: () => chart.convertToPixel({ dataIndex: data.length - 1 }).x
  };
}

test("installed SDK resize clamp reproduces the narrow viewport defect and preserves normalized latest anchor", () => {
  const f = fixture(),
    before = f.anchor(),
    spacing = f.chart.getBarSpace(),
    manualY = { ...f.yRange };
  const rawPositions = [];
  f.afterLayout = () => rawPositions.push(f.pixel());
  f.scheduleResize(320);
  f.deliver();
  assert.ok(
    rawPositions[0] < 12,
    "the installed SDK's unchanged pixel gap first clamps the latest bar to the far left"
  );
  assert.ok(
    f.pixel() > 12 && f.pixel() < 210 - 12,
    "latest candle stays usable inside the phone plot"
  );
  assert.ok(Math.abs(f.anchor() - before) < 1e-10);
  f.scheduleResize(1440);
  f.deliver();
  assert.ok(Math.abs(f.anchor() - before) < 1e-10);
  for (let i = 0; i < 20; i++) {
    f.scheduleResize(320);
    f.deliver();
    f.scheduleResize(1440);
    f.deliver();
  }
  assert.ok(
    Math.abs(f.anchor() - before) < 1e-10,
    "fractional SDK pixels must not accumulate resize drift"
  );
  assert.equal(f.chart.getBarSpace(), spacing);
  assert.deepEqual(f.yRange, manualY);
  assert.equal(f.userCameraChanges, 0);
});

test("height-only layout, deliberately historical pan and offscreen future pan receive no automatic scroll", () => {
  const same = fixture();
  same.scheduleResize(1440);
  same.deliver();
  assert.equal(same.writes.length, 0);
  assert.equal(same.layoutCalls, 1);
  const history = fixture({ gap: -200 });
  const oldOffset = history.store._lastBarRightSideDiffBarCount;
  history.scheduleResize(320);
  history.deliver();
  assert.equal(history.writes.length, 0);
  assert.equal(history.store._lastBarRightSideDiffBarCount, oldOffset);
  assert.ok(history.pixel() > 210);
  const future = fixture({ gap: 1400 });
  future.scheduleResize(320);
  future.deliver();
  assert.equal(future.writes.length, 0);
});

test("a restored camera inside resize wins over automatic anchoring, including unchanged spacing", () => {
  const f = fixture();
  f.afterLayout = () => {
    f.observer.restoredView();
    f.setOffset(12.5);
  };
  f.scheduleResize(320);
  f.deliver();
  assert.equal(f.writes.length, 0);
  assert.equal(f.store._lastBarRightSideDiffBarCount, 12.5);
  f.afterLayout = () => {};
  f.scheduleResize(1440);
  f.deliver();
  assert.equal(
    f.writes.length,
    1,
    "later automatic resizes use the explicitly restored view as their new anchor"
  );
});

test("late observer callbacks, retired owners and empty charts cannot mutate another camera", () => {
  const stopped = fixture();
  stopped.scheduleResize(320);
  stopped.observer.disconnect();
  stopped.deliver();
  assert.equal(stopped.resizes, 0);
  assert.equal(stopped.writes.length, 0);
  const retired = fixture();
  retired.retired = true;
  retired.scheduleResize(320);
  retired.deliver();
  assert.equal(retired.resizes, 0);
  assert.equal(retired.writes.length, 0);
  const empty = fixture({ count: 0 });
  empty.scheduleResize(320);
  empty.deliver();
  assert.equal(empty.resizes, 1);
  assert.equal(empty.writes.length, 0);
});

test("layout-time data or zoom changes are kept instead of applying an obsolete resize anchor", () => {
  const f = fixture();
  f.afterLayout = () => {
    f.store._barSpace = 7;
  };
  f.scheduleResize(320);
  f.deliver();
  assert.equal(f.writes.length, 0);
  assert.equal(f.chart.getBarSpace(), 7);
});
