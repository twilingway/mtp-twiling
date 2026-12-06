import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../src/model/technical-indicators/", import.meta.url));
const modules = new Map();
function load(name) {
  const file = path.resolve(root, name).replace(/\.js$/, ".ts");
  if (modules.has(file)) return modules.get(file).exports;
  const module = { exports: {} };
  modules.set(file, module);
  const output = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText;
  new vm.Script(`(function(require,module,exports){${output}\n})`, {
    filename: file
  }).runInThisContext()(
    (specifier) => load(path.relative(root, path.resolve(path.dirname(file), specifier))),
    module,
    module.exports
  );
  return module.exports;
}
const core = load("index.js");
const make = core.createTechnicalIndicatorInstance;
const input = (instanceId, outputId = "value") => ({
  kind: "indicator-output",
  instanceId,
  outputId
});
const link = (instance, sourceId, outputId = "value") => ({
  ...instance,
  input: input(sourceId, outputId)
});
const bars = (values) =>
  values.map((close, index) => ({
    timestamp: 1000 + index * 60000,
    open: close,
    close,
    high: close === null ? null : close + 2,
    low: close === null ? null : close - 2,
    volume: close === null ? null : 100
  }));
const values = (count) =>
  Array.from({ length: count }, (_, index) => 100 + index / 10 + Math.sin(index));
function approximate(actual, expected) {
  assert.equal(actual.length, expected.length);
  actual.forEach((value, index) => {
    const target = expected[index];
    if (target === null) assert.equal(value, null, `index${index}`);
    else
      assert.ok(
        value !== null && Math.abs(value - target) < 1e-8 * Math.max(1, Math.abs(target)),
        `index${index}: ${value} != ${target}`
      );
  });
}

test("ATR14 RMA to SMA4/MTP640 starts on bars17/653 and hidden sources calculate once", () => {
  const atr = make("atr", "atr", { visible: false });
  const average = link(make("sma", "average", { params: { length: 4 } }), "atr");
  const mtp = link(make("mtp", "mtp", { params: { preset: "mtpAll" } }), "atr");
  const history = bars(values(680));
  const calls = new Map();
  const results = core.calculateIndicatorGraph(
    [average, mtp, atr],
    history,
    undefined,
    (instance, calculate) => {
      calls.set(instance.id, (calls.get(instance.id) ?? 0) + 1);
      return calculate();
    }
  );
  assert.deepEqual([...calls.values()], [1, 1, 1]);
  assert.equal(
    results.get("average").series.value.findIndex((value) => value !== null),
    16
  );
  assert.equal(
    results.get("mtp").series["sma-640"].findIndex((value) => value !== null),
    652
  );
  assert.equal(results.get("average").warmupBars, 17);
  assert.equal(results.get("mtp").historyRequirement.kind, "indicator-chain");
  assert.equal(results.get("mtp").historyRequirement.source.seedBars, 14);
  assert.equal(results.get("mtp").historyRequirement.transform.lookbackBars, 640);
  const oracle = results.get("atr").series.value;
  for (const period of [4, 160, 440, 640])
    approximate(
      results.get("mtp").series[`sma-${period}`],
      oracle.map((_, index) => {
        const window = oracle.slice(index + 1 - period, index + 1);
        return index < period - 1 || window.some((value) => value === null)
          ? null
          : window.reduce((sum, value) => sum + value, 0) / period;
      })
    );
});

test("explicit IDs and outputs, independent pane placement, raw precision and multi-hop DAG", () => {
  const first = make("atr", "first", { params: { length: 2 } });
  const second = make("atr", "second", { params: { length: 5 } });
  const macd = link(
    make("macd", "macd", { params: { fastLength: 2, slowLength: 4, signalLength: 3 } }),
    "first"
  );
  const target = link(
    make("sma", "target", { params: { length: 2 }, pane: { kind: "pane", id: "second" } }),
    "macd",
    "signal"
  );
  const history = bars(values(35));
  const results = core.calculateIndicatorGraph([target, second, macd, first], history);
  const rawMacd = core.calculateScalarIndicator(macd, results.get("first").series.value);
  approximate(
    results.get("target").series.value,
    core.calculateScalarIndicator(target, rawMacd.signal).value
  );
  const moved = {
    ...first,
    visible: false,
    pane: { kind: "overlay" },
    display: { precision: 0 },
    styles: { value: { color: "#123456", visible: false, width: 3 } }
  };
  assert.deepEqual(
    core.calculateIndicatorGraph([moved, second, macd, target], history).get("target"),
    results.get("target")
  );
  const selectedMtp = link(make("sma", "from-mtp", { params: { length: 1 } }), "mtp", "sma-640");
  const longMtp = link(make("mtp", "mtp", { params: { preset: "mtpAll" } }), "first");
  assert.equal(
    core.calculateIndicatorGraph([first, longMtp, selectedMtp], []).get("from-mtp").warmupBars,
    641
  );
});

test("graph validation rejects self/cycle/corrupt output/incompatible target but retains absent and inactive sources", () => {
  const a = make("sma", "a");
  const b = make("sma", "b");
  assert.equal(core.validateIndicatorGraph([link(a, "a")]), false);
  assert.equal(core.validateIndicatorGraph([link(a, "b"), link(b, "a")]), false);
  assert.equal(core.validateIndicatorGraph([a, link(b, "a", "evil")]), false);
  assert.equal(core.validateIndicatorGraph([link(make("atr", "atr"), "a"), a]), false);
  assert.equal(core.validateIndicatorGraph([link(make("vwma", "vwma"), "missing")]), false);
  assert.equal(core.validateIndicatorGraph([link(a, "missing")]), true);
  assert.equal(core.validateIndicatorGraph([a, a]), false);
  const mtp = make("mtp", "mtp", { params: { preset: "mtp160" } });
  assert.equal(core.validateIndicatorGraph([mtp, link(a, "mtp", "sma-640")]), true);
  assert.equal(core.isIndicatorOutputAvailable(mtp, "sma-640"), false);
  const history = bars(values(40));
  const missing = core.calculateIndicatorGraph([link(a, "missing")], history).get("a");
  assert.equal(missing.unavailableReason, "indicator-source-unavailable");
  assert.ok(missing.series.value.every((value) => value === null));
  const restored = core
    .calculateIndicatorGraph([link(a, "missing"), make("ema", "missing")], history)
    .get("a");
  assert.equal(restored.unavailableReason, undefined);
  assert.ok(restored.series.value.some((value) => value !== null));
  assert.equal(
    core.calculateTechnicalIndicator(link(a, "missing"), history).unavailableReason,
    "indicator-source-unavailable"
  );
  assert.equal(
    core.calculateTechnicalIndicator(link(make("atr", "atr"), "a"), history).unavailableReason,
    "indicator-input-incompatible"
  );
  assert.throws(
    () => core.calculateIndicatorGraph([link(a, "b"), link(b, "a")], history),
    /Invalid indicator input graph/
  );
});

test("deleted, inactive, and upstream unavailable source reasons propagate without close fallback", () => {
  const unavailable = make("advance-decline-line", "breadth");
  const a = link(make("sma", "a", { params: { length: 1 } }), "breadth");
  const b = link(make("ema", "b"), "a");
  const results = core.calculateIndicatorGraph([b, a, unavailable], bars(values(40)));
  assert.equal(results.get("a").unavailableReason, "indicator-source-unavailable");
  assert.equal(results.get("b").unavailableReason, "indicator-source-unavailable");
  assert.ok(results.get("b").series.value.every((value) => value === null));
  const mtp = make("mtp", "mtp");
  const fromMtp = link(a, "mtp", "sma-640");
  assert.equal(
    core.calculateIndicatorGraph([mtp, fromMtp], bars(values(650))).get("a").unavailableReason,
    "indicator-source-unavailable"
  );
});

test("gaps retain exact timestamps, missing MTP windows rewarm, and all kernels are causal", () => {
  const source = make("ema", "source", { params: { length: 1 } });
  const history = bars([...values(25), null, ...values(35)]);
  history[26] = { ...history[26], timestamp: history[26].timestamp + 1000 };
  for (const id of core.SCALAR_INPUT_INDICATOR_IDS) {
    const target = link(make(id, `target-${id}`), "source");
    const result = core.calculateIndicatorGraph([target, source], history).get(target.id);
    assert.deepEqual(
      result.timestamps,
      history.map(({ timestamp }) => timestamp)
    );
    assert.ok(Object.values(result.series).every((series) => series[25] === null));
    const prefix = core
      .calculateIndicatorGraph([target, source], history.slice(0, 40))
      .get(target.id);
    for (const outputId of Object.keys(result.series))
      assert.deepEqual(
        result.series[outputId].slice(0, 40),
        prefix.series[outputId],
        `${id}/${outputId} future leakage`
      );
  }
  const mtp = link(make("mtp", "mtp"), "source");
  const result = core.calculateIndicatorGraph([source, mtp], history).get("mtp");
  assert.ok(result.series["sma-4"].slice(25, 29).every((value) => value === null));
  assert.notEqual(result.series["sma-4"][29], null);
});

test("scalar whitelist reuses price kernels and excludes OHLC/volume-only formulas", () => {
  const history = bars(values(90));
  const source = make("ema", "source", { params: { length: 1 } });
  for (const id of core.SCALAR_INPUT_INDICATOR_IDS) {
    const direct = make(id, `direct-${id}`);
    assert.equal(core.acceptsIndicatorInput(direct), true);
    const chained = core
      .calculateIndicatorGraph([link(direct, "source"), source], history)
      .get(direct.id).series;
    const original = core.calculateTechnicalIndicator(direct, history).series;
    assert.deepEqual(Object.keys(chained), Object.keys(original));
    for (const outputId of Object.keys(original))
      approximate(chained[outputId], original[outputId]);
  }
  for (const id of [
    "atr",
    "stochastic",
    "williams-r",
    "adx",
    "vwma",
    "vwap",
    "stochastic-rsi",
    "median"
  ])
    assert.equal(core.acceptsIndicatorInput(make(id, id)), false, id);
});

test("calculation keys track transitive source params and identity while ignoring presentation", () => {
  const source = make("atr", "source");
  const parent = link(make("ema", "parent"), "source");
  const target = link(make("sma", "target"), "parent");
  const list = [source, parent, target];
  const key = core.indicatorCalculationKey(target, list);
  assert.notEqual(
    core.indicatorCalculationKey(target, [
      { ...source, params: { ...source.params, length: 21 } },
      parent,
      target
    ]),
    key
  );
  assert.notEqual(core.indicatorCalculationKey(target, [parent, target]), key);
  const moved = {
    ...source,
    visible: false,
    order: 4,
    pane: { kind: "pane", id: "new" },
    display: { precision: 0 }
  };
  assert.equal(core.indicatorCalculationKey(target, [moved, parent, target]), key);
  assert.throws(
    () => core.indicatorCalculationKey(link(source, "source"), [link(source, "source")]),
    /Cyclic/
  );
});

test("frozen input is not mutated and replacing latest/historical bars recomputes dependencies", () => {
  const source = Object.freeze(make("atr", "source"));
  const target = Object.freeze(link(make("mtp", "target"), "source"));
  const history = Object.freeze(bars(values(50)).map(Object.freeze));
  const before = JSON.stringify(history);
  const original = core.calculateIndicatorGraph([source, target], history).get("target");
  const changed = [...history.slice(0, -1), { ...history.at(-1), high: 1000 }];
  const after = core.calculateIndicatorGraph([source, target], changed).get("target");
  assert.equal(JSON.stringify(history), before);
  assert.deepEqual(after.series["sma-4"].slice(0, -1), original.series["sma-4"].slice(0, -1));
  assert.notEqual(after.series["sma-4"].at(-1), original.series["sma-4"].at(-1));
  const oldChanged = history.map((bar, index) => (index === 4 ? { ...bar, high: 1000 } : bar));
  assert.notEqual(
    core.calculateIndicatorGraph([source, target], oldChanged).get("target").series["sma-4"].at(-1),
    original.series["sma-4"].at(-1)
  );
});

test("MTP period groups and blue styles preserve the original Pine registration without legacy imports", () => {
  const legacy = readFileSync(new URL("../src/model/mtp.ts", import.meta.url), "utf8");
  const declaration = legacy.slice(0, legacy.indexOf("const originalKeys"));
  const groups = [...declaration.matchAll(/periods:\s*\[([^\]]+)\]/g)].map((match) =>
    match[1]
      .split(",")
      .map((number) => Number(number.trim()))
      .filter(Number.isFinite)
  );
  assert.deepEqual(Object.values(core.SCALAR_MTP_GROUPS), groups);
  assert.equal(core.SCALAR_MTP_PERIODS.length, 151);
  const definition = core.getTechnicalIndicatorDefinition("mtp");
  assert.ok(definition.outputs.every(({ color }) => color === "#1e90ff"));
  assert.equal(Object.keys(core.scalarMtp([1, 2, null, 4, 5, 6, 7], "mtp160")).length, 151);
  assert.deepEqual(core.scalarMtp([1, 2, null, 4, 5, 6, 7], "mtp160")["sma-4"], [
    null,
    null,
    null,
    null,
    null,
    null,
    5.5
  ]);
});

test("only reviewed causal outputs can supply a chain; retrospective modes preserve unavailable references", () => {
  const history = bars(values(100));
  const target = make("sma", "target", { params: { length: 1 } });
  for (const [id, params, outputId] of [
    ["dpo", { centered: true }, "value"],
    ["linear-regression-channel", { length: 10 }, "center"],
    ["zigzag", undefined, "value"]
  ]) {
    const source = make(id, "source", { params });
    const actualOutput =
      outputId === "value" ? core.getTechnicalIndicatorDefinition(id).outputs[0].id : outputId;
    const dependent = link(target, "source", actualOutput);
    assert.equal(core.validateIndicatorGraph([source, dependent]), true);
    assert.equal(core.isIndicatorOutputAvailable(source, actualOutput), false);
    const result = core.calculateIndicatorGraph([source, dependent], history).get("target");
    assert.equal(result.unavailableReason, "indicator-source-unavailable");
    assert.ok(result.series.value.every((value) => value === null));
  }
  const dpo = make("dpo", "source", { params: { length: 10, centered: false } });
  assert.equal(core.isIndicatorOutputAvailable(dpo, "value"), true);
  assert.equal(
    core.calculateIndicatorGraph([dpo, link(target, "source")], history).get("target")
      .unavailableReason,
    undefined
  );
  const context = { historicalVolatilityPeriodsPerYear: 365 };
  for (const id of core.CAUSAL_INDICATOR_SOURCE_IDS) {
    const source = make(id, "source", id === "dpo" ? { params: { centered: false } } : {});
    const outputId = core.getTechnicalIndicatorDefinition(id).outputs[0].id;
    assert.equal(core.isIndicatorOutputAvailable(source, outputId), true, id);
    const dependent = link(target, "source", outputId);
    const complete = core
      .calculateIndicatorGraph([source, dependent], history, context)
      .get("target");
    const prefix = core
      .calculateIndicatorGraph([source, dependent], history.slice(0, 60), context)
      .get("target");
    assert.deepEqual(
      complete.series.value.slice(0, 60),
      prefix.series.value,
      `${id} must not leak future values`
    );
  }
});

test("composed history retains nullable recursive seeds and exact source timestamp alignment", () => {
  const source = make("fisher-transform", "source", { params: { length: 1 } });
  const outputId = core.getTechnicalIndicatorDefinition("fisher-transform").outputs[0].id;
  const target = link(make("sma", "target", { params: { length: 1 } }), "source", outputId);
  const result = core.calculateIndicatorGraph([source, target], bars(values(20))).get("target");
  assert.equal(result.warmupBars, null);
  assert.equal(result.historyRequirement.kind, "indicator-chain");
  assert.equal(result.historyRequirement.source.seedBars, null);
  assert.equal(result.historyRequirement.transform.lookbackBars, 1);
  const history = bars(values(4));
  const average = make("ema", "source", { params: { length: 1 } });
  const dependent = link(make("sma", "target", { params: { length: 1 } }), "source");
  const aligned = core
    .calculateIndicatorGraph([average, dependent], history, undefined, (instance, calculate) => {
      const calculated = calculate();
      return instance.id === "source"
        ? {
            ...calculated,
            timestamps: [history[0].timestamp, history[2].timestamp],
            series: { value: [1, 3] }
          }
        : calculated;
    })
    .get("target");
  assert.deepEqual(aligned.series.value, [1, null, 3, null]);
});

test("open-interest source aligns exact observations without future values or carrying missing samples", () => {
  const history = bars(values(4));
  const source = make("open-interest", "oi");
  const target = link(make("sma", "average", { params: { length: 1 } }), "oi");
  const context = {
    historicalVolatilityPeriodsPerYear: 365,
    openInterest: {
      instrumentKey: "fixture",
      unit: { kind: "contracts" },
      rows: [
        { timestamp: history[0].timestamp, value: 10 },
        { timestamp: history[2].timestamp, value: 30 },
        { timestamp: history[3].timestamp + 1, value: 999 }
      ]
    }
  };
  assert.equal(core.isIndicatorOutputAvailable(source, "value"), true);
  const result = core.calculateIndicatorGraph([target, source], history, context).get("average");
  assert.deepEqual(result.series.value, [10, null, 30, null]);
  const prefix = core
    .calculateIndicatorGraph([target, source], history.slice(0, 2), context)
    .get("average");
  assert.deepEqual(prefix.series.value, [10, null]);
});

test("MTP accepts negative/zero domains and finite windows recover after prefix overflow", () => {
  assert.deepEqual(core.scalarMtp([0, -4, 4, 0, -8, 8], "mtp160")["sma-4"], [
    null,
    null,
    null,
    0,
    -2,
    1
  ]);
  const extreme = core.scalarMtp([1e308, -1e308, 1e308, -1e308, 2, 4, 6, 8], "mtp160")["sma-4"];
  assert.equal(extreme[3], 0);
  assert.equal(extreme[7], 5);
  assert.ok(extreme.every((value) => value === null || Number.isFinite(value)));
});
