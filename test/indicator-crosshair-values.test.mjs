import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";
import { nativeFixture } from "./native-technical-fixture.mjs";
import { sourceModules } from "./helpers/watchlist-sections.mjs";

const load = sourceLoader();
const { TechnicalRenderData } = load("charts/technical-render-data.ts");
const { technicalCrosshairValues } = load("model/indicator-crosshair-values.ts");
const { createTechnicalIndicatorInstance: make } = load("model/technical-indicators/instances.ts");
const { legacyCrosshairValues } = load("charts/legacy-crosshair-values.ts");
const { MtpModel } = load("model/mtp.ts");
const {
  indicatorTooltipGroups,
  indicatorTooltipSize,
  placeIndicatorTooltip,
  separateIndicatorTooltips,
  indicatorTooltipCollisionRows
} = load("model/indicator-tooltip.ts");
const bars = Array.from({ length: 60 }, (_, index) => ({
  timestamp: Date.UTC(2026, 11, 1) + index * 60_000,
  open: 100 + index,
  high: 102 + index,
  low: 99 + index,
  close: 101 + index,
  volume: 1000 + index
}));

test("technical hover reads the exact cached bar for every output, preserving warmup, offsets and missing samples", () => {
  const instance = make("macd", "macd"),
    cache = new TechnicalRenderData();
  cache.setData(bars);
  const compiled = cache.compile([instance]);
  const timestamp = bars[17].timestamp;
  const values = cache.valuesAt(timestamp);
  assert.equal(values.length, compiled.outputs.length);
  for (const [index, output] of compiled.outputs.entries()) {
    assert.equal(values[index].value, output.values[17]);
    assert.notEqual(values[index].value, output.values.at(-1));
  }
  assert.ok(cache.valuesAt(timestamp + 1).every((item) => item.value === null));
  const result = technicalCrosshairValues(
    [
      {
        instanceId: "shifted",
        outputId: "span",
        timestamps: [10, 20, 30],
        values: [null, 7, 9],
        style: { visible: true, color: "red" }
      },
      {
        instanceId: "hidden",
        outputId: "line",
        timestamps: [10, 20],
        values: [1, 2],
        style: { visible: false, color: "blue" }
      }
    ],
    20
  );
  assert.deepEqual(
    result.map((item) => item.value),
    [7]
  );
  assert.equal(
    technicalCrosshairValues(
      [
        {
          instanceId: "warmup",
          outputId: "line",
          timestamps: [10, 20],
          values: [null, 7],
          style: { visible: true, color: "red" }
        }
      ],
      10
    )[0].value,
    null
  );
  cache.dispose();
  assert.deepEqual(cache.valuesAt(timestamp), []);
});

for (const engine of ["lightweight", "kline"]) {
  test(`${engine} adapter exposes cached technical values for price overlays and separate panes`, () => {
    const instances = [
      make("sma", "price", { params: { length: 3 } }),
      make("atr", "atr", { params: { length: 3 } }),
      make("rsi", "rsi", { params: { length: 3 } })
    ];
    const fixture = nativeFixture(engine, instances);
    fixture.adapter.setData(bars, false);
    const first = fixture.adapter.getTechnicalIndicatorValues(bars[0].timestamp);
    assert.ok(first.some((item) => item.instanceId === "atr" && item.value === null));
    const selected = fixture.adapter.getTechnicalIndicatorValues(bars[12].timestamp);
    assert.equal(selected.find((item) => item.instanceId === "price").value, 112);
    assert.equal(selected.find((item) => item.instanceId === "atr").value, 3);
    assert.ok(selected.some((item) => item.instanceId === "rsi" && item.value !== null));
    assert.ok(
      fixture.adapter
        .getTechnicalIndicatorValues(bars[12].timestamp + 1)
        .every((item) => item.value === null)
    );
    fixture.adapter.destroy();
    assert.deepEqual(fixture.adapter.getTechnicalIndicatorValues(bars[12].timestamp), []);
  });
}

test("legacy volume, native averages and every MTP period use the selected candle without scanning history", () => {
  const model = new MtpModel();
  model.reset(bars, [4, 6]);
  const calls = [];
  const flags = {
    ma: true,
    ema: true,
    volume: true,
    mtpAll: false,
    mtp160: true,
    mtp440: false,
    mtp640: false
  };
  const values = legacyCrosshairValues(
    bars,
    bars[5].timestamp,
    flags,
    { volumeAverage: { enabled: true, period: 3 } },
    model,
    (key, index) => {
      calls.push([key, index]);
      return key === "ma" ? 110 : key === "ema" ? 109 : 1004;
    }
  );
  assert.equal(values.find((item) => item.outputId === "VOL").value, 1005);
  assert.equal(
    values.find((item) => item.instanceId === "volume" && item.outputId === "SMA 3").value,
    1004
  );
  assert.equal(
    values.find((item) => item.instanceId === "mtp160" && item.outputId === "SMA 4").value,
    104.5
  );
  assert.equal(
    values.find((item) => item.instanceId === "mtp160" && item.outputId === "SMA 8").value,
    null
  );
  assert.deepEqual(calls, [
    ["ma", 5],
    ["ema", 5],
    ["volumeAverage", 5]
  ]);
  const missing = legacyCrosshairValues(bars, bars[5].timestamp + 1, flags, {}, model, () =>
    assert.fail("missing bar must not query a native series")
  );
  assert.ok(missing.every((item) => item.value === null));
});

test("crosshair value UI selects hovered history, respects precision and status visibility, and leaves controls out of hover snapshots", () => {
  const instance = make("atr", "atr", { params: { length: 3 } });
  let state = {
    owner: "owner",
    chartRevision: 1,
    candles: bars,
    crosshairBar: bars[12],
    rows: [],
    preferences: { symbol: "symbol", locale: "en", chartSettings: {}, indicators: { volume: true } }
  };
  const queries = [];
  const controller = {
    chart: {
      getTechnicalIndicatorValues(timestamp) {
        queries.push(timestamp);
        return [
          {
            instanceId: "atr",
            outputId: "value",
            value: timestamp === bars[12].timestamp ? 1.23456 : null,
            color: "#ff0000"
          }
        ];
      }
    }
  };
  const jsx = (type, props) => ({ type, props });
  const ui = sourceModules({
    react: { useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot() },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "screens/terminal/context.tsx": {
      useTerminal: (select) => ({ controller, state: select(state) })
    }
  })("screens/terminal/IndicatorCrosshairValues.tsx");
  let valueStrip = ui.TechnicalIndicatorCrosshairValues({
    instance: { ...instance, display: { precision: 4 } }
  });
  const rendered = valueStrip.type(valueStrip.props);
  assert.equal(rendered.props.children[0].props.children, "1.2346");
  assert.equal(queries.at(-1), bars[12].timestamp);
  state = { ...state, crosshairBar: bars[0] };
  valueStrip = ui.TechnicalIndicatorCrosshairValues({ instance });
  assert.equal(valueStrip.type(valueStrip.props).props.children[0].props.children, "—");
  assert.equal(
    ui.TechnicalIndicatorCrosshairValues({
      instance: { ...instance, display: { statusLineValues: false } }
    }),
    null
  );
  const snapshot = ui.selectIndicatorCrosshairState(state);
  assert.equal(snapshot.timestamp, bars[0].timestamp);
  assert.equal("dialog" in snapshot, false);
  for (const indicator of ["mtp160", "mtp440", "mtp640", "mtpAll"]) {
    state.preferences.indicators[indicator] = true;
    assert.equal(ui.LegacyIndicatorCrosshairValues({ indicator }), null);
  }
});

test("workspace linked hover updates each controller's candle without clearing the native source or echoing", () => {
  const syncLoad = sourceLoader({
    "screens/terminal/controller-camera-sync.ts": {
      cameraCurrent: () => true,
      subscribeCamera: () => () => {}
    },
    "services/providers/bybit/market.ts": { nativeInterval() {} },
    "services/providers/okx/market.ts": { okxNativeInterval() {} }
  });
  const { WorkspaceSync, DEFAULT_WORKSPACE_SYNC_FLAGS } = syncLoad(
      "screens/terminal/workspace-sync.ts"
    ),
    { registerWorkspaceSync, publishWorkspaceCrosshair } = syncLoad(
      "screens/terminal/workspace-sync-controller.ts"
    );
  const sync = new WorkspaceSync();
  const makeController = (candles = bars) => {
    let state = {
      owner: "owner",
      candles,
      rows: [],
      preferences: { symbol: "symbol", timeframe: "1m" },
      crosshairBar: null
    };
    return {
      chart: { setLinkedCrosshair() {} },
      getSnapshot: () => state,
      setCrosshair(bar) {
        state = { ...state, crosshairBar: bar };
      }
    };
  };
  const first = makeController(),
    second = makeController();
  const stopFirst = registerWorkspaceSync(sync, 1, first),
    stopSecond = registerWorkspaceSync(sync, 2, second);
  sync.configure({ ...DEFAULT_WORKSPACE_SYNC_FLAGS, crosshair: true }, 1);
  first.setCrosshair(bars[12]);
  publishWorkspaceCrosshair(first, bars[12].timestamp);
  assert.equal(first.getSnapshot().crosshairBar, bars[12]);
  assert.equal(second.getSnapshot().crosshairBar, bars[12]);
  second.setCrosshair(bars[14]);
  publishWorkspaceCrosshair(second, bars[14].timestamp);
  assert.equal(
    second.getSnapshot().crosshairBar,
    bars[14],
    "releasing linked ownership keeps the new source's native candle"
  );
  assert.equal(first.getSnapshot().crosshairBar, bars[14]);
  publishWorkspaceCrosshair(second, bars.at(-1).timestamp + 120_000);
  assert.equal(
    first.getSnapshot().crosshairBar,
    null,
    "a missing target bar cannot retain the preceding hover value"
  );
  publishWorkspaceCrosshair(second, null);
  assert.equal(first.getSnapshot().crosshairBar, null);
  stopFirst();
  stopSecond();
});

test("floating values are enabled by default and independent of status values, hidden plots and pane collapse", () => {
  const instance = {
      ...make("atr", "atr"),
      display: { statusLineValues: false, crosshairValues: true }
    },
    cache = new TechnicalRenderData();
  cache.setData(bars);
  cache.compile([instance], [{ paneId: "atr", heightRatio: 0.2, collapsed: true }]);
  const values = cache.valuesAt(bars[30].timestamp);
  assert.equal(
    values[0].value,
    3,
    "collapsed rendering and hidden status must retain source values"
  );
  const paneKey = instance.pane.kind === "pane" ? `pane:${instance.pane.id}` : "price",
    groups = indicatorTooltipGroups(paneKey, "tradingview", [instance], values, [], {}, {});
  assert.equal(groups.length, 1);
  assert.equal(groups[0].precision, undefined);
  assert.equal(groups[0].pricePrecision, true);
  assert.equal(
    indicatorTooltipGroups(
      paneKey,
      "tradingview",
      [{ ...instance, display: { crosshairValues: false } }],
      values,
      [],
      {},
      {}
    ).length,
    0
  );
  cache.compile([{ ...instance, styles: { value: { color: "red", width: 1, visible: false } } }]);
  assert.equal(cache.valuesAt(bars[30].timestamp).length, 0);
  const legacy = [{ instanceId: "ma", outputId: "SMA 20", value: 10, color: "red" }];
  assert.equal(
    indicatorTooltipGroups("price", "tradingview", [], [], legacy, { ma: true }, {}).length,
    1
  );
  assert.equal(
    indicatorTooltipGroups(
      "price",
      "tradingview",
      [],
      [],
      legacy,
      { ma: true },
      { indicatorOptions: { ma: { crosshairValues: false } } }
    ).length,
    0
  );
});

test("hovering the price candle shows compact ATR and SMI values while leaving the price pane to OHLC", () => {
  const instances = [
    make("sma", "price"),
    make("atr", "atr", { pane: { kind: "pane", id: "atr" }, display: { precision: 8 } }),
    make("smi", "smi", { pane: { kind: "pane", id: "smi" }, display: { precision: 8 } })
  ];
  const cache = new TechnicalRenderData();
  cache.setData(bars);
  cache.compile(instances);
  const metrics = [
    { key: "price", top: 0, height: 400, width: 900 },
    { key: "pane:atr", top: 401, height: 150, width: 900 },
    { key: "pane:smi", top: 552, height: 150, width: 900 }
  ];
  let state = {
    owner: "owner",
    chartRevision: 1,
    candles: bars,
    crosshairBar: bars[30],
    rows: [],
    preferences: {
      symbol: "symbol",
      locale: "en",
      engine: "tradingview",
      chartSettings: {},
      indicators: {},
      technicalIndicators: instances
    }
  };
  const queries = [],
    controller = {
      chart: {
        pointToPixel: () => ({ x: 300, y: 120 }),
        indicatorPointToPixel: (_timestamp, id) => ({ x: 30, y: id.startsWith("atr") ? 480 : 620 }),
        getTechnicalIndicatorValues(timestamp) {
          queries.push(timestamp);
          return cache.valuesAt(timestamp);
        },
        getLegacyIndicatorValues: () => []
      }
    },
    jsx = (type, props) => ({ type, props });
  const { IndicatorCrosshairTooltip } = sourceModules({
    react: {
      useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
      useRef: () => ({ current: null }),
      useState: (initial) => [initial, () => {}],
      useEffect() {}
    },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "screens/terminal/context.tsx": {
      useTerminal: (select) => ({ controller, state: select(state) })
    }
  })("screens/terminal/IndicatorCrosshairTooltip.tsx");
  for (const engine of ["tradingview", "kline"]) {
    state = { ...state, preferences: { ...state.preferences, engine } };
    const tree = IndicatorCrosshairTooltip({ metrics }),
      cards = tree.props.children;
    assert.deepEqual(
      cards.map((card) => card.props["data-indicator-tooltip-pane"]),
      ["pane:atr", "pane:smi"]
    );
    const smi = cards[1].props.children[0];
    assert.equal(smi.props.children.length, 2, "both SMI outputs share the same selected candle");
    assert.ok(queries.every((timestamp) => timestamp === bars[30].timestamp));
    assert.ok(cards.every((card, index) => card.props.style.top >= metrics[index + 1].top));
    assert.equal(cards[0].props.style.top + cards[0].props.style.maxHeight / 2, 480);
    assert.equal(cards[1].props.style.top + cards[1].props.style.maxHeight / 2, 620);
    for (const card of cards) {
      assert.ok(card.props.style.width < 250, "bubble width follows its values");
      assert.equal(card.props.style.maxHeight, 26);
      for (const group of card.props.children)
        for (const output of group.props.children) {
          assert.equal(output.type, "span");
          assert.match(
            output.props.children,
            /^[\d.,−—\-\s]+$/u,
            "only numerical output is visible"
          );
        }
    }
    const narrow = IndicatorCrosshairTooltip({
      metrics: [{ key: "pane:smi", top: 400, height: 30, width: 100 }]
    }).props.children[0];
    assert.equal(narrow.props["data-horizontal"], true);
    assert.equal(narrow.props.tabIndex, 0, "overflow values can be read with the keyboard");
    assert.equal(narrow.props.style.maxHeight, 20);
    assert.equal(
      narrow.props.children[0].props.children.length,
      2,
      "no output is dropped in a low pane"
    );
    const shared = [
      ...instances,
      make("atr", "atr-copy", {
        pane: { kind: "pane", id: "atr" },
        display: { precision: 8 },
        styles: {
          value: { visible: true, color: "#00ff88", width: 1, opacity: 1, lineStyle: "solid" }
        }
      })
    ];
    cache.compile(shared);
    state = { ...state, preferences: { ...state.preferences, technicalIndicators: shared } };
    const atrCards = IndicatorCrosshairTooltip({ metrics }).props.children.filter(
      (card) => card.props["data-indicator-tooltip-pane"] === "pane:atr"
    );
    assert.equal(atrCards.length, 2, "both coincident ATR instances have their own pill");
    const [a, b] = atrCards.map((card) => card.props.style);
    assert.equal(a.top, b.top);
    assert.ok(a.left + a.width <= b.left || b.left + b.width <= a.left);
    const merged = IndicatorCrosshairTooltip({
      metrics: [{ key: "pane:atr", top: 401, height: 150, width: 160 }]
    }).props.children;
    assert.equal(merged.length, 1, "an infeasible row becomes one readable strip");
    assert.equal(merged[0].props["data-merged"], true);
    assert.equal(merged[0].props["data-horizontal"], true);
    assert.equal(merged[0].props.tabIndex, 0);
    assert.equal(merged[0].props.children.length, 2, "both indicator groups remain available");
    assert.equal(merged[0].props.style.top + merged[0].props.style.maxHeight / 2, 480);
    assert.notEqual(
      merged[0].props.children[0].props.children[0].props.style.color,
      merged[0].props.children[1].props.children[0].props.style.color
    );
    cache.compile(instances);
    state = { ...state, preferences: { ...state.preferences, technicalIndicators: instances } };
  }
  state = { ...state, crosshairBar: null };
  assert.equal(
    IndicatorCrosshairTooltip({ metrics }).props.children.length,
    0,
    "no last-candle floating fallback after leaving crosshair"
  );
});

test("compact tooltip follows value width, wraps multiple outputs and stays in its own pane", () => {
  assert.deepEqual(indicatorTooltipSize(["3 929,3"], 320), { width: 63, height: 26 });
  assert.deepEqual(indicatorTooltipSize(["—"], 320), { width: 26, height: 26 });
  const multi = indicatorTooltipSize(["123456.78", "987654.32", "234567.89"], 180);
  assert.equal(multi.width, 172);
  assert.equal(multi.height, 44);
  const pane = { top: 400, width: 180, height: 90 },
    position = placeIndicatorTooltip({ x: 170, y: 480 }, pane, { width: 250, height: 4000 });
  assert.equal(position.left, 0);
  assert.equal(position.width, 180);
  assert.equal(position.top, 400);
  assert.equal(position.maxHeight, 90);
  assert.equal(
    placeIndicatorTooltip(
      { x: 100, y: 100 },
      { top: 0, width: 1000, height: 1000 },
      { width: 250, height: 4000 }
    ).maxHeight,
    1000
  );
});

test("two overlapping indicator curves keep separately readable pills at their native Y level", () => {
  const pane = { top: 400, width: 240, height: 100 },
    card = { width: 63, height: 26 };
  for (const x of [2, 100, 235]) {
    const first = placeIndicatorTooltip({ x, y: 450 }, pane, card),
      second = placeIndicatorTooltip({ x, y: 450 }, pane, card, [first]);
    assert.equal(first.top + first.maxHeight / 2, 450);
    assert.equal(second.top + second.maxHeight / 2, 450);
    assert.ok(first.left + first.width <= second.left || second.left + second.width <= first.left);
    assert.ok(second.left >= 0 && second.left + second.width <= pane.width);
  }
  const narrow = { top: 0, width: 240, height: 100 },
    wide = { width: 112, height: 26 },
    first = placeIndicatorTooltip({ x: 96, y: 40 }, narrow, wide),
    second = placeIndicatorTooltip({ x: 96, y: 40 }, narrow, wide, [first]),
    boxes = separateIndicatorTooltips(narrow.width, [first, second]);
  assert.ok(boxes[0].left + boxes[0].width + 6 <= boxes[1].left);
  assert.ok(boxes[0].left >= 0 && boxes[1].left + boxes[1].width <= narrow.width);
  assert.ok(boxes.every((box) => box.top + box.maxHeight / 2 === 40));
  assert.equal(first.left, 108, "batch layout does not mutate its input");
  const infeasible = separateIndicatorTooltips(174, [first, second]);
  assert.deepEqual(
    indicatorTooltipCollisionRows(infeasible),
    [[0, 1]],
    "both 112px values must be merged instead of obscured in a 174px pane"
  );
});

test("all MTP variants omit internal MA values despite previously enabled profile flags", () => {
  for (const engine of ["tradingview", "kline"])
    for (const key of ["mtp160", "mtp440", "mtp640", "mtpAll"])
      assert.deepEqual(
        indicatorTooltipGroups(
          "price",
          engine,
          [],
          [],
          [{ instanceId: key, outputId: "SMA 4", value: 100, color: "#0088ff" }],
          { [key]: true },
          { indicatorOptions: { [key]: { crosshairValues: true } } }
        ),
        []
      );
});

test("ATR Default inherits instrument decimals consistently in both renderers, legend and hover card", () => {
  let state;
  const jsx = (type, props) => ({ type, props }),
    controller = {
      chart: {
        pointToPixel: () => ({ x: 100, y: 100 }),
        indicatorPointToPixel: () => ({ x: 100, y: 100 }),
        getTechnicalIndicatorValues: () => [
          { instanceId: "atr", outputId: "value", value: 1.23456, color: "#ff0000" }
        ],
        getLegacyIndicatorValues: () => []
      }
    },
    uiLoad = sourceModules({
      react: {
        useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
        useRef: () => ({ current: null }),
        useState: (value) => [value, () => {}],
        useEffect() {}
      },
      "react/jsx-runtime": { jsx, jsxs: jsx },
      "screens/terminal/context.tsx": {
        useTerminal: (select) => ({ controller, state: select(state) })
      }
    }),
    { TechnicalIndicatorCrosshairValues } = uiLoad("screens/terminal/IndicatorCrosshairValues.tsx"),
    { IndicatorCrosshairTooltip } = uiLoad("screens/terminal/IndicatorCrosshairTooltip.tsx");
  const findTooltipValue = (node) => {
    if (Array.isArray(node)) return node.map(findTooltipValue).find((value) => value !== undefined);
    if (!node || typeof node !== "object") return undefined;
    return node.props?.["data-tooltip-value"] === "value"
      ? node.props.children
      : findTooltipValue(node.props?.children);
  };
  for (const step of [0.01, 0.001])
    for (const engine of ["lightweight", "kline"]) {
      const row = { symbol: "ONE", ticker: "ONE", uid: "uid-one", step, currency: "rub" },
        f = nativeFixture(engine, [], { row });
      f.adapter.setData(bars);
      try {
        for (const explicit of [undefined, 0, 4]) {
          const instance = {
              ...make("atr", "atr"),
              ...(explicit === undefined ? {} : { display: { precision: explicit } })
            },
            digits = explicit ?? (step === 0.01 ? 2 : 3),
            expected = new Intl.NumberFormat("en-US", {
              minimumFractionDigits: digits,
              maximumFractionDigits: digits
            }).format(1.23456);
          f.adapter.updateTechnicalIndicators([instance], []);
          f.ready();
          if (engine === "lightweight") {
            const series = f
              .activeSeries()
              .find(
                (series) =>
                  series.options().priceFormat?.precision === digits &&
                  series.data.length === bars.length
              );
            assert.ok(series, `${engine}/${step}/${explicit}`);
          } else {
            const indicator = f
              .activeIndicators()
              .find((item) => item.name.startsWith("PERSONAL_TA_") && !item.name.includes("FILL_"));
            assert.equal(indicator.precision, digits, `${engine}/${step}/${explicit}`);
          }
          state = {
            owner: "owner",
            chartRevision: 1,
            candles: bars,
            crosshairBar: bars[30],
            rows: [row],
            preferences: {
              symbol: "ONE",
              locale: "en",
              engine: engine === "lightweight" ? "tradingview" : "kline",
              chartSettings: {},
              indicators: {},
              technicalIndicators: [instance]
            }
          };
          const strip = TechnicalIndicatorCrosshairValues({ instance });
          assert.equal(strip.type(strip.props).props.children[0].props.children, expected);
          const tooltip = IndicatorCrosshairTooltip({
            metrics: [{ key: "pane:atr", top: 0, height: 200, width: 900 }]
          });
          assert.equal(findTooltipValue(tooltip), expected);
        }
      } finally {
        f.adapter.destroy();
      }
    }
  const fallback = new TechnicalRenderData();
  fallback.setData(bars);
  assert.equal(fallback.compile([make("atr", "atr")]).outputs[0].precision, 2);
});

for (const definitionId of ["williams-alligator", "ichimoku-cloud"]) {
  test(`${definitionId} preserves displaced crosshair values at observed and future timestamps when its pane collapses`, () => {
    const data = [
      ...bars,
      ...bars.map((bar) => ({
        ...bar,
        timestamp: bar.timestamp + 60 * 60_000,
        open: bar.open + 60,
        high: bar.high + 60,
        low: bar.low + 60,
        close: bar.close + 60
      }))
    ];
    const instance = make(definitionId, definitionId, { pane: { kind: "pane", id: "shifted" } }),
      cache = new TechnicalRenderData({
        chartInterval: "1m",
        historicalVolatilityPeriodsPerYear: 365
      });
    cache.setData(data);
    const compiled = cache.compile([instance]),
      observedTime = data[90].timestamp,
      projectedTime = compiled.outputs[0].timestamps.at(-1),
      observed = cache.valuesAt(observedTime),
      projected = cache.valuesAt(projectedTime);
    assert.ok(observed.some((value) => value.value !== null));
    assert.ok(projectedTime > data.at(-1).timestamp);
    assert.ok(projected.some((value) => value.value !== null));
    cache.compile([instance], [{ paneId: "shifted", heightRatio: 0.2, collapsed: true }]);
    assert.deepEqual(cache.valuesAt(observedTime), observed);
    assert.deepEqual(cache.valuesAt(projectedTime), projected);
    cache.compile([instance], [{ paneId: "shifted", heightRatio: 0.2, collapsed: false }]);
    assert.deepEqual(cache.valuesAt(observedTime), observed);
    assert.deepEqual(cache.valuesAt(projectedTime), projected);
  });
}

for (const engine of ["lightweight", "kline"]) {
  test(`${engine} global drawing and indicator locks preserve read-only native hover and every pane's values after readiness`, () => {
    let hovered = null;
    const instances = [
        make("sma", "price"),
        make("atr", "atr", { pane: { kind: "pane", id: "atr" } }),
        make("smi", "smi", { pane: { kind: "pane", id: "smi" } })
      ],
      settings = {
        drawingTools: { drawingsLocked: true, indicatorsLocked: true, cursor: "crosshair" }
      },
      fixture = nativeFixture(engine, instances, {
        settings,
        onCrosshair: (bar) => {
          hovered = bar;
        }
      });
    fixture.adapter.setData(bars, false);
    fixture.ready();
    fixture.emit("crosshair", {
      realDataIndex: 30,
      time: Math.floor(bars[30].timestamp / 1000),
      sourceEvent: { clientY: 100 },
      point: { x: 300, y: 100 },
      paneIndex: 0,
      paneId: "candle_pane",
      seriesData: new Map()
    });
    assert.equal(hovered, bars[30]);
    const values = fixture.adapter.getTechnicalIndicatorValues(hovered.timestamp);
    assert.ok(values.every((value) => value.value !== null));
    for (const [paneKey, id] of [
      ["price", "price"],
      ["pane:atr", "atr"],
      ["pane:smi", "smi"]
    ]) {
      const groups = indicatorTooltipGroups(
        paneKey,
        engine === "lightweight" ? "tradingview" : engine,
        instances,
        values,
        [],
        {},
        settings
      );
      assert.equal(groups.length, 1);
      assert.equal(groups[0].id, id);
      assert.equal(groups[0].values.length, id === "smi" ? 2 : 1);
    }
    fixture.adapter.destroy();
  });
}
