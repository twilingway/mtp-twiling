import test from "node:test";
import assert from "node:assert/strict";
import { createSourceLoader } from "./technical-volume-registration-fixture.mjs";

const plain = (value) => JSON.parse(JSON.stringify(value));
const load = createSourceLoader(),
  order = load("model/indicator-order.js"),
  { indicatorLegendKeys } = load("model/indicator-legend.js"),
  { isChartSettings, validateBackup } = load("model/backup-format.js"),
  { sanitizeDriveBackup, prepareDriveBackup, restoreDriveBackup } = load(
    "services/drive/backup.js"
  );
const flags = { ma: true, ema: true, volume: true, mtp160: true, mtp440: true, mtp640: false };

test("legacy order is optional, unique, strict and preserves the previous default", () => {
  assert.deepEqual(plain(order.orderedLegacyIndicators({})), [
    "volume",
    "mtpAll",
    "mtp640",
    "mtp440",
    "mtp160",
    "ma",
    "ema"
  ]);
  for (const value of [[], ["ma"], ["ema", "ma", "mtp160"]]) {
    assert.equal(isChartSettings({ indicatorOrder: value }), true);
    assert.equal(new Set(order.orderedLegacyIndicators({ indicatorOrder: value })).size, 7);
  }
  for (const value of [
    null,
    "ma",
    ["ma", "ma"],
    ["unknown"],
    [1],
    [{ key: "ma" }],
    Array(8).fill("ma")
  ])
    assert.equal(isChartSettings({ indicatorOrder: value }), false);
});

test("moving a legacy layer changes legend sequence and leaves settings/flags intact", () => {
  const settings = {
      background: "#123456",
      indicatorOptions: { ma: { color: "#abcdef", width: 3 } }
    },
    next = order.reorderLegacyIndicators(settings, "ema", "mtp440", "before");
  assert.notEqual(next, settings);
  assert.equal(next.indicatorOptions, settings.indicatorOptions);
  assert.equal(next.background, settings.background);
  const keys = indicatorLegendKeys(next, flags);
  assert.ok(keys.indexOf("ema") < keys.indexOf("mtp440"));
  assert.equal(order.reorderLegacyIndicators(settings, "ma", "ma"), settings);
  assert.equal(order.reorderLegacyIndicators(settings, "ema", "ma", "after"), settings);
  assert.equal(Object.hasOwn(settings, "indicatorOrder"), false);
});

test("custom order survives production profile JSON and Drive prepare/restore", async () => {
  const settings = order.reorderLegacyIndicators({ grid: false }, "ma", "volume", "before"),
    input = {
      application: "personal-terminal",
      schemaVersion: 1,
      layout: { chartSettings: settings },
      drawings: [],
      images: []
    },
    json = plain(input);
  assert.deepEqual(plain(validateBackup(json).layout.chartSettings), plain(settings));
  assert.deepEqual(plain(sanitizeDriveBackup(json).layout.chartSettings), plain(settings));
  const prepared = await prepareDriveBackup(json),
    restored = await restoreDriveBackup(prepared.payload, []);
  assert.deepEqual(plain(restored.layout.chartSettings), plain(settings));
});

test("legacy render key invalidates only when the persisted native layer order changes", () => {
  const { chartRenderConfigKey } = load("charts/render-config.js"),
    settings = order.reorderLegacyIndicators({}, "ema", "volume", "before");
  assert.notEqual(chartRenderConfigKey({}, flags), chartRenderConfigKey(settings, flags));
  assert.equal(
    chartRenderConfigKey(settings, flags),
    chartRenderConfigKey({ ...settings, legendCollapsed: true }, flags)
  );
});

function controller() {
  let state = {
    owner: "one",
    chartRevision: 1,
    preferences: {
      symbol: "ONE",
      instrumentUid: "uid",
      timeframe: "1d",
      engine: "lightweight",
      chartSettings: {}
    }
  };
  const writes = [],
    listeners = new Set(),
    session = {};
  return {
    writes,
    gate: Promise.resolve(),
    getSnapshot: () => state,
    sessionKey: () => session,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    update(patch) {
      state = { ...state, ...patch };
      listeners.forEach((fn) => fn());
    },
    async setPreferences(patch, reload, valid) {
      assert.equal(reload, false);
      await this.gate;
      if (!valid()) return;
      this.update({ preferences: { ...state.preferences, ...patch } });
      writes.push(patch);
    }
  };
}
test("rapid layer moves serialize and retain the prior completed move", async () => {
  const { moveLegacyIndicator } = load("screens/terminal/legacy-indicator-actions.js"),
    c = controller();
  await Promise.all([
    moveLegacyIndicator(c, "ma", "volume", "before"),
    moveLegacyIndicator(c, "ema", "ma", "before")
  ]);
  assert.equal(c.writes.length, 2);
  assert.deepEqual(plain(c.getSnapshot().preferences.chartSettings.indicatorOrder.slice(0, 3)), [
    "ema",
    "ma",
    "volume"
  ]);
});
test("queued layer move is cancelled if the owner/import boundary changes", async () => {
  const { moveLegacyIndicator } = load("screens/terminal/legacy-indicator-actions.js"),
    c = controller();
  let release;
  c.gate = new Promise((resolve) => {
    release = resolve;
  });
  const operation = moveLegacyIndicator(c, "ma", "volume", "before");
  await new Promise((resolve) => setImmediate(resolve));
  c.update({ owner: "two" });
  release();
  await operation;
  assert.equal(c.writes.length, 0);
});

test("MTP layer view shares the existing prefix/history and selects only its own periods", () => {
  const { MtpModel, activeMtpPeriods } = load("model/mtp.js"),
    { MtpLayerModel } = load("model/mtp-layer.js"),
    model = new MtpModel(),
    bars = Array.from({ length: 180 }, (_, i) => ({
      timestamp: 1000 * (i + 1),
      close: i + 10,
      high: i + 11,
      low: i + 9,
      open: i + 10,
      volume: 1
    }));
  model.reset(bars, activeMtpPeriods(flags));
  const small = new MtpLayerModel(model, "mtp160"),
    large = new MtpLayerModel(model, "mtp440");
  assert.equal(small.prefix, model.prefix);
  assert.equal(large.data, model.data);
  assert.ok(small.periods.every((period) => period <= 160));
  assert.ok(large.periods.every((period) => period > 160 && period <= 440));
  const next = [...bars, { ...bars.at(-1), timestamp: 181000, close: 200 }];
  model.update(next);
  small.sync();
  assert.equal(small.revision, model.revision);
  assert.equal(small.sma(180, 4), model.sma(180, 4));
});

function lightweightOrderFixture(customOrder) {
  const carriers = [],
    ordered = [],
    strokes = [];
  const series = (label) => ({
    label,
    order: -1,
    primitives: [],
    setSeriesOrder(index) {
      this.order = index;
    },
    priceToCoordinate: (price) => 500 - price,
    priceScale: () => ({ options: () => ({ mode: 0 }) }),
    attachPrimitive(primitive) {
      this.primitives.push(primitive);
      primitive.attached({ requestUpdate() {} });
    },
    detachPrimitive(primitive) {
      this.primitives.splice(this.primitives.indexOf(primitive), 1);
    },
    setData(data) {
      this.data = data;
    }
  });
  const primary = series("candles"),
    ma = series("ma"),
    ema = series("ema"),
    volume = series("volume"),
    chart = {
      timeScale: () => ({
        getVisibleLogicalRange: () => ({ from: 0, to: 169 }),
        logicalToCoordinate: (index) => index * 6
      }),
      addSeries() {
        const carrier = series("mtp160");
        carriers.push(carrier);
        return carrier;
      },
      removeSeries(carrier) {
        carriers.splice(carriers.indexOf(carrier), 1);
      }
    },
    local = createSourceLoader({ "lightweight-charts": { LineSeries: {} } }),
    { MtpModel } = local("model/mtp.js"),
    model = new MtpModel();
  model.styles = { mtp160: { color: "#ff0000", width: 1 } };
  model.reset(
    Array.from({ length: 170 }, (_, i) => ({
      timestamp: (i + 1) * 1000,
      close: i + 10,
      high: i + 11,
      low: i + 9,
      open: i + 10,
      volume: 1
    })),
    [4, 6]
  );
  const owner = local("charts/lightweight-legacy-order.js").lightweightLegacyOrder(
    chart,
    primary,
    model,
    { ownerDocument: { defaultView: null } },
    { indicatorOrder: customOrder },
    { ma: true, ema: true, volume: true, mtp160: true },
    [
      { key: "ma", series: ma },
      { key: "ema", series: ema },
      { key: "volume", series: volume }
    ]
  );
  owner.update();
  const ctx = {
      save() {},
      restore() {},
      scale() {},
      setLineDash() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      stroke() {
        strokes.push(this.strokeStyle);
      }
    },
    target = {
      useBitmapCoordinateSpace(action) {
        action({ context: ctx, horizontalPixelRatio: 1, verticalPixelRatio: 1 });
      }
    };
  for (const entry of [ma, ema, volume, ...carriers].sort((a, b) => a.order - b.order)) {
    ordered.push(entry.label);
    if (entry.primitives.length) entry.primitives[0].paneViews()[0].renderer().draw(target);
  }
  return { owner, carriers, primary, ordered, strokes };
}
test("Lightweight physically interleaves MTP foreground carriers with native averages", () => {
  const first = lightweightOrderFixture(["volume", "ema", "mtp160", "ma"]);
  assert.deepEqual(first.ordered, ["volume", "ema", "mtp160", "ma"]);
  assert.ok(first.strokes.length > 0);
  assert.ok(first.strokes.every((color) => color === "#ff0000"));
  const second = lightweightOrderFixture(["ma", "mtp160", "ema", "volume"]);
  assert.deepEqual(second.ordered, ["ma", "mtp160", "ema", "volume"]);
  assert.equal(first.primary.order, 4);
  first.owner.destroy();
  second.owner.destroy();
  assert.equal(first.carriers.length, 0);
});

test("KLine assigns actual native MTP/MA/EMA z levels from the saved order", () => {
  const created = [],
    local = createSourceLoader({
      klinecharts: { LineType: { Solid: "solid" }, registerIndicator() {} },
      "charts/kline-hollow-candles.ts": { initializeKlineHollowCandles() {} }
    }),
    settings = { indicatorOrder: ["ema", "mtp440", "ma", "mtp160", "volume"] };
  local("charts/kline-indicators.js").initializeKlineIndicators(
    {
      createIndicator(spec, _stack, pane) {
        created.push({ spec, pane });
      }
    },
    { settings, indicators: flags },
    100
  );
  const layers = created
    .filter(
      ({ pane, spec }) =>
        pane.id === "candle_pane" && typeof spec === "object" && spec.name !== "DRAWINGS_PERSONAL"
    )
    .sort((a, b) => a.spec.zLevel - b.spec.zLevel);
  assert.deepEqual(
    layers.map(({ spec }) => spec.name),
    ["EMA", "MTP_PERSONAL_mtp440", "MA", "MTP_PERSONAL_mtp160"]
  );
  assert.ok(layers.every(({ spec }) => spec.zLevel < 0));
  assert.ok(
    created.find(({ spec }) => spec.name === "DRAWINGS_PERSONAL").spec.zLevel <
      layers[0].spec.zLevel
  );
});
