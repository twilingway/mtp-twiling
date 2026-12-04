import assert from "node:assert/strict";
import test from "node:test";
import { nativeFixture } from "./native-technical-fixture.mjs";

const plain = (value) => JSON.parse(JSON.stringify(value));
const candles = (count, start = 0) =>
  Array.from({ length: count }, (_, index) => ({
    timestamp: Date.UTC(2026, 0, 1) + (index + start) * 900_000,
    open: 100,
    high: 110,
    low: 90,
    close: 101,
    volume: 1
  }));

function fixture() {
  let resize;
  let near = 0;
  const windows = [];
  const f = nativeFixture(
    "lightweight",
    [],
    { timeframe: "15m", onNearStart: () => near++ },
    ({ native, allSeries, queueFrame }) => {
      const scale = native.timeScale();
      const apply = scale.applyOptions.bind(scale);
      const visible = new Set();
      const sizes = new Set();
      let minimum = 0.1;
      let writes = [];
      let queued = false;
      const queue = (action) => {
        writes.push(action);
        if (queued) return;
        queued = true;
        queueFrame(() => {
          queued = false;
          const batch = writes;
          writes = [];
          for (const write of batch) write();
          for (const callback of visible) callback(scale.getVisibleLogicalRange());
        });
      };
      const options = scale.options;
      scale.options = () => ({ ...options(), minBarSpacing: minimum });
      scale.applyOptions = (value) => {
        if (value.minBarSpacing !== undefined) minimum = value.minBarSpacing;
        if (value.barSpacing !== undefined || value.rightOffset !== undefined)
          queue(() => apply(value));
      };
      scale.setVisibleLogicalRange = (range) => {
        windows.push(plain(range));
        queue(() =>
          apply({
            barSpacing: Math.max(minimum, scale.width() / (range.to - range.from + 1)),
            rightOffset: range.to - (allSeries[0].data.length - 1)
          })
        );
      };
      scale.subscribeVisibleLogicalRangeChange = (callback) => visible.add(callback);
      scale.subscribeSizeChange = (callback) => sizes.add(callback);
      resize = () => {
        for (const callback of sizes) callback(scale.width(), scale.height());
      };
    }
  );
  f.adapter.setData(candles(10_594), false);
  f.ready();
  return { ...f, resize, windows, near: () => near };
}

for (const restoreQueued of [false, true])
  test(`explicit Fit supersedes an old camera ${restoreQueued ? "already queued in the SDK" : "waiting for RAF"}`, () => {
    const f = fixture();
    const old = f.adapter.getView();
    f.adapter.setData(candles(10_594), false);
    f.adapter.setView(old);
    if (restoreQueued) f.frame();
    f.adapter.fit();
    assert.equal(f.adapter.getView(), null, "queued Fit must not expose the old camera to history");
    f.ready();
    assert.equal(f.camera().spacing, f.adapter.plotSize().width / 10_594);
    assert.deepEqual(f.windows.at(-1), { from: 0, to: 10_593 });
    assert.equal(f.adapter.getManualPriceRange(), null);
    f.adapter.destroy();
  });

for (const commitFirst of [false, true])
  test(`pending Fit uses current data/size ${commitFirst ? "after" : "before"} its first SDK commit`, () => {
    const f = fixture();
    f.adapter.fit();
    if (commitFirst) f.frame();
    const captured = f.adapter.getView();
    f.adapter.setData(candles(20_000, -9406), false);
    if (captured) f.adapter.setView(captured); // The actual history effect's capture/update/restore.
    f.container.clientWidth = 390;
    f.resize();
    f.frame();
    f.adapter.updateBar(candles(1, 10_594)[0]);
    f.container.clientWidth = 320;
    f.resize();
    f.ready();
    assert.equal(captured, null);
    assert.deepEqual(f.windows.at(-1), { from: 0, to: 20_000 });
    assert.equal(f.camera().spacing, f.adapter.plotSize().width / 20_001);
    assert.equal(f.near(), 0, "Fit must not request progressively more history");
    assert.ok(f.adapter.getView());
    f.adapter.destroy();
  });

test("a later explicit camera, including tiny valid spacing and future offset, wins over Fit", () => {
  const f = fixture();
  f.adapter.fit();
  f.adapter.setView({ camera: { barSpace: 0.012, rightOffsetBars: 1200 } });
  f.ready();
  f.container.clientWidth = 320;
  f.resize();
  f.ready();
  assert.deepEqual(f.camera(), { spacing: 0.012, offset: 1200 });
  assert.equal(f.adapter.getView().camera.rightOffsetBars, 1200);
  f.adapter.destroy();
});

test("native navigation after Fit cancels its resize reapplication and restores history callbacks", () => {
  const f = fixture();
  f.adapter.fit();
  f.frame();
  f.adapter.beginViewInteraction(true);
  f.native.timeScale().applyOptions({ barSpacing: 4, rightOffset: -300 });
  f.container.clientWidth = 390;
  f.resize();
  f.ready();
  assert.deepEqual(f.camera(), { spacing: 4, offset: -300 });
  f.native.timeScale().setVisibleLogicalRange({ from: 0, to: 100 });
  f.ready();
  assert.ok(f.near() > 0);
  f.adapter.destroy();
});

for (const action of ["resetView", "zoom", "focusPoints"])
  test(`later ${action} takes priority over pending Fit reflow`, () => {
    const f = fixture();
    f.adapter.fit();
    f.frame();
    if (action === "focusPoints")
      f.adapter.focusPoints([{ timestamp: candles(1, 12_000)[0].timestamp, value: 100 }]);
    else if (action === "zoom") f.adapter.zoom(1);
    else f.adapter.resetView();
    f.ready();
    const camera = f.camera();
    f.container.clientWidth = 390;
    f.resize();
    f.ready();
    assert.deepEqual(f.camera(), camera);
    assert.ok(f.adapter.getView(), "Fit must stop blocking later navigation captures");
    f.adapter.destroy();
  });

test("quote updates and same-size notifications every frame cannot keep Fit pending", () => {
  const f = fixture();
  const last = candles(1, 10_593)[0];
  f.adapter.fit();
  assert.equal(f.adapter.renderPending(), true, "Fit progress includes the queued camera commit");
  for (let frame = 0; frame < 120; frame++) {
    f.adapter.updateBar({ ...last, close: 100 + (frame % 3) });
    f.resize();
    f.frame();
    if (frame >= 1) {
      assert.ok(f.adapter.getView(), "unchanged geometry must settle in two RAF");
      assert.equal(f.adapter.renderPending(), false, "ordinary ticks cannot keep progress busy");
    }
  }
  assert.equal(f.windows.length, 1, "120 ordinary ticks must not enqueue 120 new Fit ranges");
  assert.equal(f.near(), 0);
  assert.deepEqual(f.windows[0], { from: 0, to: 10_593 });
  assert.equal(f.camera().spacing, f.adapter.plotSize().width / 10_594);
  f.adapter.beginViewInteraction(true);
  f.native.timeScale().applyOptions({ barSpacing: 4, rightOffset: -300 });
  for (let frame = 0; frame < 8; frame++) {
    f.adapter.updateBar({ ...last, close: 103 + (frame % 2) });
    f.resize();
    f.frame();
  }
  assert.equal(f.windows.length, 1);
  assert.deepEqual(f.camera(), { spacing: 4, offset: -300 });
  f.adapter.destroy();
});

test("only real loaded-count or width changes extend the pending all-loaded Fit", () => {
  const f = fixture();
  f.adapter.fit();
  f.resize();
  f.frame();
  assert.equal(f.windows.length, 1);
  f.adapter.updateBar(candles(1, 10_594)[0]);
  f.resize();
  assert.equal(f.windows.length, 2);
  assert.deepEqual(f.windows.at(-1), { from: 0, to: 10_594 });
  f.frame();
  f.adapter.setData(candles(12_000, -1405), false);
  f.resize();
  assert.equal(f.windows.length, 3);
  assert.deepEqual(f.windows.at(-1), { from: 0, to: 11_999 });
  f.frame();
  f.container.clientWidth = 390;
  f.resize();
  f.resize();
  assert.equal(f.windows.length, 4);
  for (let frame = 0; frame < 4; frame++) {
    f.adapter.updateBar({ ...candles(1, 10_594)[0], close: 102 + frame });
    f.resize();
    f.frame();
  }
  assert.equal(f.windows.length, 4);
  assert.equal(f.camera().spacing, f.adapter.plotSize().width / 12_000);
  assert.ok(f.adapter.getView());
  f.adapter.destroy();
});

test("cancel after the SDK commit prevents ticks, append and real resize from reviving Fit", () => {
  const f = fixture();
  f.adapter.fit();
  f.frame();
  f.adapter.beginViewInteraction(true);
  f.native.timeScale().applyOptions({ barSpacing: 0.012, rightOffset: 1200 });
  f.adapter.updateBar(candles(1, 10_594)[0]);
  f.container.clientWidth = 390;
  f.resize();
  f.ready();
  assert.equal(f.windows.length, 1);
  assert.deepEqual(f.camera(), { spacing: 0.012, offset: 1200 });
  assert.ok(f.adapter.getView());
  f.adapter.fit();
  f.ready();
  assert.equal(f.windows.length, 2, "a later explicit Fit always starts a fresh request");
  assert.deepEqual(f.windows.at(-1), { from: 0, to: 10_594 });
  assert.equal(f.camera().spacing, f.adapter.plotSize().width / 10_595);
  f.adapter.destroy();
});
