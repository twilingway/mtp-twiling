import assert from "node:assert/strict";
import test from "node:test";
import { createSourceLoader } from "./technical-volume-registration-fixture.mjs";

const load = createSourceLoader(),
  { createTechnicalIndicatorInstance: create } = load("model/technical-indicators/instances.js"),
  { calculateTechnicalIndicator } = load("model/technical-indicators/runtime.js"),
  { TechnicalRenderData } = load("charts/technical-render-data.js");
const bars = Array.from({ length: 660 }, (_, index) => {
  const close = 100 + index * 0.1 + Math.sin(index / 4) * 2;
  return {
    timestamp: Date.UTC(2026, 0, 1) + index * 60_000,
    open: close - 1,
    high: close + 2 + (index % 5),
    low: close - 2,
    close,
    volume: 10
  };
});
const input = (instanceId, outputId = "value") => ({
  kind: "indicator-output",
  instanceId,
  outputId
});
const plot = (compiled, id, outputId = "value") =>
  compiled.outputs.find((output) => output.instanceId === id && output.outputId === outputId);

test("empty technical graph leaves price-only candles untouched without technical validation", () => {
  const priceOnly = Object.freeze(
      bars.slice(0, 2).map(({ timestamp, open, high, low, close }) =>
        Object.freeze({ timestamp, open, high, low, close })
      )
    ),
    before = structuredClone(priceOnly),
    render = new TechnicalRenderData();
  render.setData(priceOnly);
  assert.deepEqual(render.compile([]).outputs, []);
  assert.deepEqual(render.compile([{ definitionId: "missing" }]).outputs, []);
  assert.deepEqual(priceOnly, before);
  assert.ok(priceOnly.every((bar) => !Object.hasOwn(bar, "volume")));
  assert.throws(() => render.compile([create("sma", "source")]), RangeError);
  assert.deepEqual(priceOnly, before);
});

test("render data computes hidden ATR to a single 151-output MTP batch before presentation", () => {
  const atr = create("atr", "atr", { visible: false }),
    mtp = create("mtp", "mtp", {
      params: { preset: "mtpAll" },
      input: input("atr"),
      pane: { kind: "pane", id: "atr" }
    }),
    render = new TechnicalRenderData();
  render.setData(bars);
  const compiled = render.compile([mtp, atr]),
    four = plot(compiled, "mtp", "sma-4"),
    sixForty = plot(compiled, "mtp", "sma-640"),
    raw = calculateTechnicalIndicator(atr, bars).series.value;
  assert.equal(compiled.mtpBatches.length, 1);
  assert.equal(compiled.mtpBatches[0].outputs.length, 151);
  assert.equal(four.paneKey, "pane:atr");
  assert.equal(four.rasterBatchKey, "mtp");
  assert.equal(
    four.values.findIndex((value) => value !== null),
    16
  );
  assert.equal(
    sixForty.values.findIndex((value) => value !== null),
    652
  );
  assert.ok(Math.abs(four.values[16] - raw.slice(13, 17).reduce((a, b) => a + b) / 4) < 1e-10);
  assert.equal(render.sampleAt(bars[16].timestamp, "mtp", "sma-4").value, four.values[16]);
  assert.equal(plot(compiled, "atr").style.visible, false);
});

test("inactive MTP outputs retain stable IDs but stop being visible drawing owners until restored", () => {
  const render = new TechnicalRenderData();
  render.setData(bars);
  const mtp = create("mtp", "mtp", { params: { preset: "mtpAll" } });
  assert.equal(plot(render.compile([mtp]), "mtp", "sma-640").style.visible, true);
  const compact = { ...mtp, params: { ...mtp.params, preset: "mtp160" } };
  const compiled = render.compile([compact]);
  assert.equal(compiled.outputs.length, 151);
  assert.equal(compiled.outputs.filter((output) => output.style.visible).length, 60);
  assert.equal(plot(compiled, "mtp", "sma-640").style.visible, false);
  assert.ok(plot(compiled, "mtp", "sma-640").values.every((value) => value === null));
  assert.equal(plot(render.compile([mtp]), "mtp", "sma-640").style.visible, true);
});

test("transitive cache ignores display edits and invalidates source params, removal and restored links", () => {
  const source = create("atr", "source", { params: { length: 2 } }),
    middle = create("sma", "middle", { params: { length: 2 }, input: input("source") }),
    target = create("mtp", "target", { input: input("middle") }),
    render = new TechnicalRenderData();
  render.setData(bars);
  const initial = render.compile([source, middle, target]),
    initialValues = plot(initial, "target", "sma-4").values,
    styled = {
      ...source,
      visible: false,
      display: { precision: 1 },
      pane: { kind: "overlay" },
      styles: { value: { color: "#123456", width: 4, visible: false } }
    };
  assert.equal(
    plot(render.compile([target, middle, styled]), "target", "sma-4").values,
    initialValues
  );
  const changed = { ...styled, params: { ...styled.params, length: 5 } },
    changedValues = plot(render.compile([changed, middle, target]), "target", "sma-4").values;
  assert.notEqual(changedValues, initialValues);
  assert.notEqual(changedValues.at(-1), initialValues.at(-1));
  assert.ok(
    plot(render.compile([middle, target]), "target", "sma-4").values.every((v) => v === null)
  );
  assert.deepEqual(
    plot(render.compile([source, middle, target]), "target", "sma-4").values,
    initialValues
  );
  render.setData(
    bars.map((bar, index) =>
      index === bars.length - 1 ? { ...bar, high: bar.high + 12 } : bar
    )
  );
  assert.notEqual(
    plot(render.compile([source, middle, target]), "target", "sma-4").values.at(-1),
    initialValues.at(-1)
  );
});

test("downstream uses raw source before screen offsets and cache preserves unrelated calculations", () => {
  const runtime = load("model/technical-indicators/runtime.js"),
    calls = new Map(),
    instrumented = createSourceLoader({
      "model/technical-indicators/runtime.js": {
        ...runtime,
        calculateTechnicalIndicator(instance, data, context) {
          calls.set(instance.id, (calls.get(instance.id) ?? 0) + 1);
          const result = runtime.calculateTechnicalIndicator(instance, data, context);
          return instance.id === "source" ? { ...result, barOffsets: { value: 2 } } : result;
        }
      }
    }),
    Data = instrumented("charts/technical-render-data.js").TechnicalRenderData,
    render = new Data({ historicalVolatilityPeriodsPerYear: 365, chartInterval: "1m" }),
    source = create("sma", "source", { params: { length: 1 } }),
    target = create("sma", "target", { params: { length: 1 }, input: input("source") }),
    unrelated = create("ema", "unrelated", { params: { length: 2 } });
  render.setData(bars);
  const first = render.compile([source, target, unrelated]);
  assert.equal(plot(first, "source").values[0], null);
  assert.equal(plot(first, "source").values[2], bars[0].close);
  assert.equal(plot(first, "target").values[0], bars[0].close);
  render.compile([{ ...source, params: { ...source.params, length: 2 } }, target, unrelated]);
  assert.equal(calls.get("source"), 2);
  assert.equal(calls.get("unrelated"), 1);
});

test("visible-range source cache changes real values without exposing a noncausal downstream fallback", () => {
  const source = create("visible-average-price", "source"),
    target = create("sma", "target", { params: { length: 1 }, input: input("source") }),
    unrelated = create("sma", "unrelated", { params: { length: 1 } }),
    render = new TechnicalRenderData({
      historicalVolatilityPeriodsPerYear: 365,
      chartInterval: "1m"
    });
  render.setData(bars);
  render.setVisibleBars(0, 30);
  const first = render.compile([source, target, unrelated]);
  render.setVisibleBars(31, 60);
  const second = render.compile([source, target, unrelated]);
  assert.ok(plot(first, "source").values.some(Number.isFinite));
  assert.ok(plot(second, "source").values.some(Number.isFinite));
  assert.notDeepEqual(plot(second, "source").values, plot(first, "source").values);
  assert.ok(plot(first, "target").values.every((value) => value === null));
  assert.ok(plot(second, "target").values.every((value) => value === null));
  assert.equal(plot(second, "unrelated").values, plot(first, "unrelated").values);
});

test("scoped supplemental revisions invalidate descendants without disturbing independent results", () => {
  const source = create("open-interest", "source"),
    middle = create("sma", "middle", { params: { length: 1 }, input: input("source") }),
    target = create("sma", "target", { params: { length: 1 }, input: input("middle") }),
    unrelated = create("ema", "unrelated", { params: { length: 2 } }),
    render = new TechnicalRenderData({
      historicalVolatilityPeriodsPerYear: 365,
      chartInterval: "1m"
    });
  const observations = (offset) => ({
    instrumentKey: "instrument",
    unit: { kind: "contracts" },
    rows: bars.map(({ timestamp }, index) => ({ timestamp, value: index + offset }))
  });
  render.setData(bars);
  render.setSupplementalInputs({ openInterest: observations(1) }, "instrument");
  const first = render.compile([source, middle, target, unrelated]);
  assert.equal(plot(first, "source").values[0], 1);
  assert.equal(plot(first, "middle").values[0], 1);
  assert.equal(plot(first, "target").values[0], 1);
  render.setSupplementalInputs({ openInterest: observations(10) }, "instrument");
  const second = render.compile([source, middle, target, unrelated]);
  assert.equal(plot(second, "target").values[0], 10);
  assert.equal(plot(second, "unrelated").values, plot(first, "unrelated").values);
  render.setSupplementalInputs({ openInterest: observations(100) }, "another-instrument");
  assert.ok(
    plot(render.compile([source, middle, target]), "target").values.every((v) => v === null)
  );
});

test("deep supported chains retain bounded cache identities and raw values", () => {
  const instances = Array.from({ length: 64 }, (_, index) =>
    create("sma", `node-${index}`, {
      params: { length: 1 },
      ...(index ? { input: input(`node-${index - 1}`) } : {})
    })
  );
  const render = new TechnicalRenderData();
  render.setData(bars.slice(0, 4));
  const first = render.compile(instances),
    last = plot(first, "node-63").values;
  assert.deepEqual(
    last,
    bars.slice(0, 4).map(({ close }) => close)
  );
  assert.equal(plot(render.compile([...instances].reverse()), "node-63").values, last);
});

test("compiled legacy and presentation output styles retain a separate validated price line color", () => {
  const style = {
      color: "#123456",
      width: 2,
      visible: true,
      opacity: 0.4,
      priceLine: true,
      priceLineColor: "#abcdef"
    },
    render = new TechnicalRenderData();
  render.setData(bars);
  for (const id of ["atr", "sma"]) {
    const instance = create(id, id, {
        styles: { value: id === "sma" ? { ...style, plotStyle: "line-breaks" } : style }
      }),
      compiled = render.compile([instance]);
    assert.equal(plot(compiled, id).style.priceLineColor, "#abcdef");
    assert.equal(plot(compiled, id).style.color, "#123456");
    assert.equal(plot(compiled, id).style.opacity, 0.4);
    if (id === "sma") assert.ok(plot(compiled, id).presentation);
  }
});
