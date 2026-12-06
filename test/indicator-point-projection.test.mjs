import assert from "node:assert/strict";
import test from "node:test";
import { nativeFixture } from "./native-technical-fixture.mjs";

const bars = Array.from({ length: 60 }, (_, index) => ({
  timestamp: Date.UTC(2026, 11, 1) + index * 60_000,
  open: 100 + index,
  high: 102 + index,
  low: 99 + index,
  close: 101 + index,
  volume: 1000 + index
}));

for (const engine of ["lightweight", "kline"]) {
  test(`${engine}: value-change callbacks observe the newly compiled cache on data and style updates`, () => {
    let f;
    const snapshots = [];
    f = nativeFixture(engine, [], {
      onIndicatorValuesChanged() {
        if (f)
          snapshots.push({
            header: f.adapter.getTechnicalIndicatorValues(bars.at(-1).timestamp),
            data: f.adapter.getTechnicalDataWindowValues(bars.at(-1).timestamp)
          });
      }
    });
    const { createTechnicalIndicatorInstance: make } = f.load(
        "model/technical-indicators/instances.ts"
      ),
      sma = make("sma", "sma", { params: { length: 3 } });
    f.adapter.setData(bars);
    f.adapter.updateTechnicalIndicators([sma], []);
    f.ready();
    assert.equal(snapshots.at(-1).data[0].value, 159);
    f.adapter.updateBar({ ...bars.at(-1), close: 190, high: 192 });
    f.ready();
    assert.equal(
      snapshots.at(-1).data[0].value,
      169,
      "post-update listeners must never read the preceding candle calculation"
    );
    f.adapter.updateTechnicalIndicators(
      [{ ...sma, styles: { value: { color: "#abcdef", width: 1, visible: false } } }],
      []
    );
    f.ready();
    assert.equal(snapshots.at(-1).header.length, 0);
    assert.equal(snapshots.at(-1).data[0].value, 169);
    const beforeDestroy = snapshots.length;
    f.adapter.destroy();
    f.ready();
    assert.equal(snapshots.length, beforeDestroy);
  });
  test(`${engine}: exact cached indicator sample uses native pane coordinates after resize, scale and scroll`, () => {
    let scale = 2;
    const calls = [];
    const f = nativeFixture(engine, [], { timeframe: "1m" }, ({ native }) => {
      if (engine === "kline") {
        const original = native.convertToPixel;
        native.convertToPixel = (points, finder) => {
          const nativePoints = original(points, finder);
          if (!finder?.paneId?.startsWith("technical:")) return nativePoints;
          const project = (point, pixel) => {
            calls.push({ point, finder });
            return {
              ...pixel,
              y: point.value ** 2 * scale + native.getSize(finder.paneId).height / 7
            };
          };
          return Array.isArray(points)
            ? points.map((point, index) => project(point, nativePoints[index]))
            : project(points, nativePoints);
        };
      }
    });
    const { createTechnicalIndicatorInstance: make } = f.load(
        "model/technical-indicators/instances.ts"
      ),
      atr = make("atr", "atr", { params: { length: 3 } }),
      rsi = make("rsi", "rsi", { params: { length: 3 } });
    f.adapter.setData(bars);
    f.adapter.updateTechnicalIndicators([atr, rsi], []);
    f.ready();
    const series = engine === "lightweight" ? f.panes[1].series[0] : null;
    if (series) series.priceToCoordinate = (value) => value ** 2 * scale + series.pane.height / 7;
    const timestamp = bars[40].timestamp,
      value = f.adapter
        .getTechnicalIndicatorValues(timestamp)
        .find((item) => item.instanceId === "atr").value,
      check = () => {
        const metric = f.adapter.technicalPaneMetrics().find((pane) => pane.key === "pane:atr"),
          point = f.adapter.indicatorPointToPixel(timestamp, "atr", "value");
        assert.ok(point);
        assert.ok(metric.top > 0);
        assert.ok(Math.abs(point.y - (metric.top + value ** 2 * scale + metric.height / 7)) < 1e-9);
        if (engine === "lightweight")
          assert.equal(point.x, f.native.timeScale().timeToCoordinate(timestamp / 1000));
        else {
          assert.equal(calls.at(-1).finder.absolute, false);
          assert.equal(calls.at(-1).finder.paneId, "technical:atr");
          assert.equal(calls.at(-1).point.value, value);
          assert.equal(calls.at(-1).point.dataIndex, 40);
        }
        return point;
      };
    const first = check();
    scale = 5;
    assert.notEqual(check().y, first.y);
    f.container.clientHeight += 250;
    f.resize();
    assert.notEqual(check().y, first.y);
    const beforeScroll = check().x;
    if (engine === "lightweight") f.native.timeScale().scrollToPosition(2);
    else f.native.scrollByDistance(50);
    assert.notEqual(check().x, beforeScroll);
    for (const [time, id, output] of [
      [bars[0].timestamp, "atr", "value"],
      [timestamp + 1, "atr", "value"],
      [timestamp, "missing", "value"],
      [timestamp, "atr", "missing"]
    ])
      assert.equal(f.adapter.indicatorPointToPixel(time, id, output), null);
    f.adapter.updateTechnicalIndicators(
      [{ ...atr, styles: { value: { color: "#ff0000", width: 1, visible: false } } }, rsi],
      []
    );
    f.ready();
    assert.equal(f.adapter.indicatorPointToPixel(timestamp, "atr", "value"), null);
    f.adapter.updateTechnicalIndicators(
      [atr, rsi],
      [{ paneId: "atr", heightRatio: 0.2, collapsed: true }]
    );
    f.ready();
    assert.ok(
      f.adapter.indicatorPointToPixel(timestamp, "atr", "value"),
      "collapsed strips may project only through the still available native scale"
    );
    f.adapter.updateTechnicalIndicators([{ ...atr, visible: false }, rsi], []);
    f.ready();
    assert.equal(f.adapter.indicatorPointToPixel(timestamp, "atr", "value"), null);
    f.adapter.updateTechnicalIndicators([atr, rsi], []);
    f.ready();
    f.adapter.retired = true;
    assert.equal(f.adapter.indicatorPointToPixel(timestamp, "atr", "value"), null);
    assert.deepEqual(f.adapter.getTechnicalDataWindowValues(timestamp), []);
    f.adapter.destroy();
    assert.equal(f.adapter.indicatorPointToPixel(timestamp, "atr", "value"), null);
  });

  test(`${engine}: DataWindow retains individually hidden cached outputs and uses exact plot colors`, () => {
    const f = nativeFixture(engine),
      { createTechnicalIndicatorInstance: make } = f.load(
        "model/technical-indicators/instances.ts"
      ),
      macd = make("macd", "macd", {
        styles: { signal: { color: "#ff0000", width: 1, visible: false } }
      }),
      bbp = make("bull-bear-power", "bbp"),
      falling = bars.map((bar, index) => ({
        ...bar,
        open: 200 - index,
        high: 202 - index,
        low: 199 - index,
        close: 201 - index
      }));
    f.adapter.setData(falling);
    f.adapter.updateTechnicalIndicators([macd, bbp], []);
    f.ready();
    const timestamp = falling[40].timestamp,
      header = f.adapter.getTechnicalIndicatorValues(timestamp),
      data = f.adapter.getTechnicalDataWindowValues(timestamp),
      negative = data.find((item) => item.instanceId === "bbp");
    assert.equal(
      header.some((item) => item.instanceId === "macd" && item.outputId === "signal"),
      false
    );
    assert.ok(
      Number.isFinite(
        data.find((item) => item.instanceId === "macd" && item.outputId === "signal").value
      )
    );
    assert.ok(negative.value < 0);
    assert.equal(negative.color, "#F23645");
    assert.equal(header.find((item) => item.instanceId === "bbp").color, "#F23645");
    assert.ok(
      f.adapter.getTechnicalDataWindowValues(timestamp + 1).every((item) => item.value === null)
    );
    f.adapter.updateTechnicalIndicators(
      [macd, { ...bbp, styles: { value: { color: "#abcdef", width: 1, visible: true } } }],
      []
    );
    f.ready();
    assert.equal(
      f.adapter.getTechnicalIndicatorValues(timestamp).find((item) => item.instanceId === "bbp")
        .color,
      "#abcdef"
    );
    assert.equal(
      f.adapter.getTechnicalDataWindowValues(timestamp).find((item) => item.instanceId === "bbp")
        .color,
      "#abcdef"
    );
    f.adapter.destroy();
    assert.deepEqual(f.adapter.getTechnicalDataWindowValues(timestamp), []);
  });
}

test("KLine legacy VOL and its native cached average project inside their own volume pane", () => {
  let f,
    scale = 1;
  f = nativeFixture(
    "kline",
    [],
    { indicators: { volume: true }, settings: { volumeAverage: { enabled: true, period: 3 } } },
    ({ native }) => {
      native.getIndicatorByPaneId = (paneId, name) =>
        f?.activeIndicators().find((item) => item.paneId === paneId && item.name === name) ?? null;
      const original = native.convertToPixel;
      native.convertToPixel = (point, finder) =>
        finder?.paneId === "volume_pane"
          ? {
              x: point.dataIndex * 7,
              y: (point.value / 20) * scale + native.getSize("volume_pane").height / 10
            }
          : original(point, finder);
    }
  );
  f.adapter.setData(bars);
  f.ready();
  const timestamp = bars[40].timestamp,
    metric = () => f.adapter.technicalPaneMetrics().find((pane) => pane.key === "legacy:volume");
  for (const [output, value] of [
    ["VOL", 1040],
    ["SMA 3", 1039]
  ]) {
    const p = f.adapter.indicatorPointToPixel(timestamp, "volume", output);
    assert.deepEqual(p, { x: 280, y: metric().top + value / 20 + metric().height / 10 });
  }
  scale = 2;
  assert.equal(
    f.adapter.indicatorPointToPixel(timestamp, "volume", "VOL").y,
    metric().top + 104 + metric().height / 10
  );
  assert.equal(f.adapter.indicatorPointToPixel(bars[0].timestamp, "volume", "SMA 3"), null);
  assert.equal(f.adapter.indicatorPointToPixel(timestamp + 1, "volume", "VOL"), null);
  assert.equal(f.adapter.indicatorPointToPixel(timestamp, "volume", "SMA 4"), null);
  f.activeIndicators().find((item) => item.name === "VOL").visible = false;
  assert.equal(f.adapter.indicatorPointToPixel(timestamp, "volume", "VOL"), null);
  f.adapter.destroy();
});
