import test from "node:test";
import assert from "node:assert/strict";
import { core, load, backup } from "./technical-state-oscillator-fixture.mjs";
import { settings, walk, text } from "./technical-state-oscillator-settings-fixture.mjs";

const { TECHNICAL_PLOT_STYLES, technicalIndicatorVisibleOnInterval } = load(
  "model/technical-indicators/display.js"
);
const make = core.createTechnicalIndicatorInstance;
const bars = [
  [11, 9, 10],
  [16, 14, 15],
  [17, 14, 16],
  [23, 20, 22],
  [25, 21, 23]
].map(([high, low, close], i) => ({
  timestamp: 1000 + i * 60000,
  open: close,
  high,
  low,
  close,
  volume: 1
}));
function close(actual, expected) {
  assert.equal(actual.length, expected.length);
  expected.forEach((value, i) =>
    value === null
      ? assert.equal(actual[i], null)
      : assert.ok(Math.abs(value - actual[i]) < 1e-10, `${i}: ${actual[i]} != ${value}`)
  );
}

test("ATR reviewed default and four smoothing methods follow independent true-range ledgers", () => {
  const instance = make("atr", "atr");
  assert.deepEqual(instance.params, {
    length: 14,
    smoothing: "RMA",
    timeframe: "chart",
    waitForTimeframeCloses: true
  });
  assert.deepEqual(instance.display, {
    priceScaleLabels: true,
    statusLineValues: true,
    statusLineInputs: true
  });
  assert.deepEqual(
    core.getTechnicalIndicatorDefinition("atr").parameters.map((p) => p.key),
    ["length", "smoothing", "timeframe", "waitForTimeframeCloses"]
  );
  close(core.trueRange(bars), [2, 6, 3, 7, 4]);
  for (const [smoothing, expected] of Object.entries({
    RMA: [null, null, 11 / 3, 43 / 9, 122 / 27],
    SMA: [null, null, 11 / 3, 16 / 3, 14 / 3],
    EMA: [2, 4, 3.5, 5.25, 4.625],
    WMA: [null, null, 23 / 6, 33 / 6, 29 / 6]
  })) {
    const study = make("atr", smoothing, { params: { length: 3, smoothing } });
    close(core.calculateTechnicalIndicator(study, bars).series.value, expected);
    const history = core.technicalIndicatorHistoryRequirement(study);
    assert.equal(history.kind, smoothing === "SMA" || smoothing === "WMA" ? "finite" : "recursive");
    if (history.kind === "finite") assert.equal(history.lookbackBars, 4); // preceding close + 3 ranges
    assert.equal(core.technicalIndicatorWarmup(study), smoothing === "EMA" ? 1 : 3);
  }
});

test("ATR legacy length-only profiles retain Wilder, gaps stay missing, plot styles never change arithmetic", () => {
  const legacy = {
    schemaVersion: 1,
    id: "legacy",
    definitionId: "atr",
    params: { length: 3 },
    pane: { kind: "pane", id: "legacy" },
    visible: true,
    order: 0
  };
  assert.equal(core.isTechnicalIndicatorInstance(legacy), true);
  const expected = core.calculateTechnicalIndicator(legacy, bars).series.value;
  for (const plotStyle of TECHNICAL_PLOT_STYLES) {
    const styled = {
      ...legacy,
      styles: {
        value: {
          color: "#ff0000",
          visible: true,
          width: 3,
          opacity: 0.4,
          plotStyle,
          priceLine: true
        }
      }
    };
    assert.equal(core.isTechnicalIndicatorInstance(styled), true);
    assert.deepEqual(core.calculateTechnicalIndicator(styled, bars).series.value, expected);
  }
  const gaps = bars.map((bar, i) =>
    i === 3 ? { ...bar, high: null, low: null, close: null, open: null } : bar
  );
  for (const smoothing of ["RMA", "SMA", "EMA", "WMA"])
    assert.equal(
      core.calculateTechnicalIndicator(
        make("atr", smoothing, { params: { length: 2, smoothing } }),
        gaps
      ).series.value[3],
      null
    );
});

test("ATR output/display/visibility ranges survive actual strict backup and Drive transport", async () => {
  const { validateBackup } = load("model/backup-format.js");
  const { sanitizeDriveBackup, prepareDriveBackup, restoreDriveBackup } = load(
    "services/drive/backup.js"
  );
  const { assertReadableDrivePayload, sanitizeLocalDriveBackup } = load(
    "services/drive/reader-guard.js"
  );
  const instance = make("atr", "persist", {
    params: { length: 3, smoothing: "WMA", timeframe: "5m", waitForTimeframeCloses: false },
    styles: {
      value: {
        color: "#f12345",
        width: 4,
        visible: true,
        opacity: 0.3,
        lineStyle: "dotted",
        plotStyle: "horizontal-segments",
        priceLine: true
      }
    },
    display: {
      precision: 8,
      priceScaleLabels: true,
      statusLineValues: false,
      statusLineInputs: false,
      crosshairValues: false
    },
    visibility: { hours: false, months: true },
    visibilityRanges: { minutes: { min: 5, max: 30 }, months: { min: 3, max: 12 } }
  });
  const source = JSON.parse(JSON.stringify(backup([instance])));
  assert.deepEqual(validateBackup(source).layout.technicalIndicators, [instance]);
  assert.deepEqual(sanitizeDriveBackup(source).layout.technicalIndicators, [instance]);
  assert.deepEqual(assertReadableDrivePayload(source).layout.technicalIndicators, [instance]);
  assert.deepEqual(
    sanitizeLocalDriveBackup({ ...source, owner: "local", history: [] }).layout.technicalIndicators,
    [instance]
  );
  const prepared = await prepareDriveBackup(source);
  assert.deepEqual((await restoreDriveBackup(prepared.payload, [])).layout.technicalIndicators, [
    instance
  ]);
  for (const [timeframe, expected] of [
    ["1m", false],
    ["5m", true],
    ["30m", true],
    ["45m", false],
    ["1h", false],
    ["1d", true],
    ["1M", false],
    ["3M", true],
    ["12M", true]
  ])
    assert.equal(technicalIndicatorVisibleOnInterval(instance, timeframe), expected, timeframe);
  for (const patch of [
    { display: { precision: 9 } },
    { display: { precision: 1.5 } },
    { display: { statusLineValues: "yes" } },
    { visibility: { hours: "yes" } },
    { visibility: { unknown: true } },
    { visibilityRanges: { minutes: { min: 30, max: 5 } } },
    { visibilityRanges: { minutes: { min: 0, max: 5 } } },
    { visibilityRanges: { minutes: { min: 1, max: 5, extra: 1 } } },
    { visibilityRanges: { unknown: { min: 1, max: 5 } } },
    { params: { length: 3, smoothing: "wrong" } },
    { styles: { value: { color: "#123456", width: 1, visible: true, plotStyle: "wrong" } } }
  ]) {
    assert.equal(
      core.isTechnicalIndicatorInstance({ ...instance, ...patch }),
      false,
      JSON.stringify(patch)
    );
    assert.throws(() => validateBackup(backup([{ ...instance, ...patch }])));
    assert.throws(() => assertReadableDrivePayload(backup([{ ...instance, ...patch }])));
  }
});

test("ATR runtime maps confirmed higher-timeframe outputs without future history or lower-timeframe substitutes", () => {
  const source = Array.from({ length: 10 }, (_, i) => ({
    timestamp: i * 60000,
    open: i + 1,
    high: i + 2,
    low: i,
    close: i + 1,
    volume: 1
  }));
  const context = {
    historicalVolatilityPeriodsPerYear: 365,
    chartInterval: "1m",
    continuousSession: true,
    exchangeTimeZone: "UTC",
    lastBarClosed: true
  };
  const instance = make("atr", "mtf", {
    params: { length: 1, timeframe: "5m", waitForTimeframeCloses: true }
  });
  close(core.calculateTechnicalIndicator(instance, source, context).series.value, [
    null,
    null,
    null,
    null,
    6,
    null,
    null,
    null,
    null,
    6
  ]);
  close(
    core.calculateTechnicalIndicator(instance, source, { ...context, lastBarClosed: false }).series
      .value,
    [null, null, null, null, 6, null, null, null, null, null]
  );
  const developing = { ...instance, params: { ...instance.params, waitForTimeframeCloses: false } };
  close(
    core.calculateTechnicalIndicator(developing, source.slice(0, 6), {
      ...context,
      lastBarClosed: false
    }).series.value,
    [null, null, null, null, 6, 2]
  );
  const unavailable = core.calculateTechnicalIndicator(
    make("atr", "lower", { params: { timeframe: "1m" } }),
    source,
    { ...context, chartInterval: "5m" }
  );
  assert.equal(unavailable.unavailableReason, "timeframe-unavailable");
  assert.deepEqual(unavailable.series.value, Array(10).fill(null));
});

test("actual ATR form has three tabs, all twelve styles and independent output/visibility controls", async () => {
  const f = settings("atr", "ru");
  let tree = f.render();
  const tabs = walk(tree, (n) => n.props?.role === "tab");
  assert.deepEqual(tabs.map(text), ["Аргументы", "Стиль", "Видимость"]);
  f.control(tree, "Сглаживание").props.onChange({ target: { value: "SMA" } });
  tabs[1].props.onClick();
  tree = f.render();
  const style = walk(tree, (n) => n.props?.label === "Отображение")[0];
  assert.ok(style, "custom glyph selector is present");
  assert.equal(style.props.value, "line");
  assert.equal(walk(tree, (n) => n.type === "select" && n.props.value === "line").length, 0);
  style.props.onChange("horizontal-segments");
  f.control(f.render(), "Точность").props.onChange({ target: { value: "4" } });
  f.control(f.render(), "Значения в строке состояния").props.onChange({
    target: { checked: false }
  });
  f.control(f.render(), "Линия цены").props.onChange({ target: { checked: true } });
  f.control(f.render(), "Часы").props.onChange({ target: { checked: false } });
  walk(f.render(), (n) => n.props?.["aria-label"] === "Минуты: от")[0].props.onChange({
    target: { value: "5" }
  });
  await f.submit(f.render());
  assert.equal(f.writes.length, 1);
  const saved = f.controller.getSnapshot().preferences.technicalIndicators[0];
  assert.equal(saved.params.smoothing, "SMA");
  assert.equal(saved.styles.value.plotStyle, "horizontal-segments");
  assert.equal(saved.styles.value.priceLine, true);
  assert.equal(saved.display.precision, 4);
  assert.equal(saved.display.statusLineValues, false);
  assert.equal(saved.visibility.hours, false);
  assert.deepEqual(saved.visibilityRanges.minutes, { min: 5, max: 59 });
});

test("ATR settings keep tabs and actions outside the scrolling body; Cancel discards input, color and plot drafts", () => {
  const f = settings("atr", "ru");
  const before = JSON.stringify(f.controller.getSnapshot().preferences.technicalIndicators);
  let tree = f.render();
  const form = walk(tree, (n) => n.type === "form")[0];
  const body = walk(form, (n) => n.props?.className === "technical-settings-body")[0];
  assert.ok(body);
  assert.equal(walk(body, (n) => n.type === "footer" || n.props?.role === "tablist").length, 0);
  assert.equal(walk(form, (n) => n.type === "footer").length, 1);
  f.control(tree, "Период").props.onChange({ target: { value: "21" } });
  walk(tree, (n) => n.type === "input" && n.props.type === "color")[0].props.onChange({
    target: { value: "#123456" }
  });
  walk(tree, (n) => n.props?.label === "Отображение")[0].props.onChange("circles");
  tree = f.render();
  const footer = walk(tree, (n) => n.type === "footer")[0];
  walk(footer, (n) => n.type === "button" && text(n) === "Отмена")[0].props.onClick();
  assert.equal(f.controller.getSnapshot().dialog, null);
  assert.equal(f.writes.length, 0);
  assert.equal(JSON.stringify(f.controller.getSnapshot().preferences.technicalIndicators), before);
});
