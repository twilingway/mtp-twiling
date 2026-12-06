import assert from "node:assert/strict";
import test from "node:test";
import { sourceModules, row } from "./helpers/watchlist-sections.mjs";
import { nativeFixture } from "./native-technical-fixture.mjs";

const load = sourceModules(),
  {
    dataWindowSelection,
    dataWindowDailyChange,
    dataWindowIndicatorGroups,
    formatDataWindowNumber
  } = load("model/data-window.ts"),
  { createTechnicalIndicatorInstance: make } = load("model/technical-indicators/instances.ts"),
  { MTP_COMBINED_PERIODS, MTP_DEFINITIONS, MtpModel } = load("model/mtp.ts"),
  { legacyCrosshairValues } = load("charts/legacy-crosshair-values.ts");
const bars = Array.from({ length: 60 }, (_, index) => ({
  timestamp: Date.UTC(2026, 11, 1) + index * 60_000,
  open: 100 + index,
  high: 102 + index,
  low: 99 + index,
  close: 101 + index,
  volume: 1000 + index
}));
const options = (patch = {}) => ({
  settings: {},
  flags: { volume: false },
  instances: [],
  timeframe: "1m",
  priceDigits: 1,
  ...patch
});

function all(node, predicate) {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap((item) => all(item, predicate));
  return [...(predicate(node) ? [node] : []), ...all(node.props?.children, predicate)];
}
const find = (node, predicate) => all(node, predicate)[0];

test("data selection uses latest only without crosshair and never substitutes a missing selected timestamp", () => {
  assert.deepEqual(dataWindowSelection(bars, null), {
    timestamp: bars.at(-1).timestamp,
    index: 59
  });
  assert.deepEqual(dataWindowSelection(bars, bars[5].timestamp), {
    timestamp: bars[5].timestamp,
    index: 5
  });
  assert.deepEqual(dataWindowSelection(bars, bars[5].timestamp + 1), {
    timestamp: bars[5].timestamp + 1,
    index: -1
  });
  assert.deepEqual(dataWindowSelection([], null), { timestamp: null, index: -1 });
});

test("daily quote fields require reported data and never guess a comparison from arbitrary prices", () => {
  assert.deepEqual(dataWindowDailyChange(row("BTC")), { change: null, percent: null });
  assert.deepEqual(dataWindowDailyChange({ ...row("BTC"), change: 5, changePercent: 6 }), {
    change: 5,
    percent: 6
  });
  assert.deepEqual(dataWindowDailyChange({ ...row("BTC"), change: Infinity, changePercent: NaN }), {
    change: null,
    percent: null
  });
  assert.deepEqual(
    dataWindowDailyChange({
      ...row("BTC"),
      availability: "unavailable",
      change: 5,
      changePercent: 6
    }),
    { change: null, percent: null }
  );
  assert.equal(formatDataWindowNumber(null, 1, "en-US"), "—");
  assert.equal(formatDataWindowNumber(3929.277, 1, "en-US"), "3,929.3");
  assert.equal(formatDataWindowNumber(3929.277, 4, "en-US"), "3,929.2770");
});

test("every MTP variant exposes every native MA in data window despite chart tooltip settings", () => {
  const model = new MtpModel();
  model.reset(bars, MTP_COMBINED_PERIODS);
  for (const key of ["mtp160", "mtp440", "mtp640", "mtpAll"]) {
    const flags = { [key]: true },
      settings = {
        indicatorOptions: { [key]: { crosshairValues: false, color: "#123456", width: 1 } }
      },
      values = legacyCrosshairValues(bars, bars[5].timestamp, flags, settings, model, () =>
        assert.fail("MTP must use prefix cache")
      ),
      group = dataWindowIndicatorGroups(options({ flags, settings }), [], values).find(
        (item) => item.id === key
      ),
      periods = key === "mtpAll" ? MTP_COMBINED_PERIODS : MTP_DEFINITIONS[key].periods;
    assert.equal(group.outputs.length, periods.length);
    assert.deepEqual(
      group.outputs.map((item) => item.label),
      periods.map((period) => `SMA ${period}`)
    );
    assert.ok(group.outputs.every((item) => item.color === "#123456"));
    assert.equal(group.digits, 1);
    assert.equal(group.outputs.at(-1).value, null, "warmup is not replaced with latest MA");
    if (key === "mtp160" || key === "mtpAll") assert.equal(group.outputs[0].value, 104.5);
  }
});

test("groups respect existing pane and legacy order, output precision, hidden headers and volume average", () => {
  const instances = [
    make("atr", "atr", { order: 0, pane: { kind: "pane", id: "atr" } }),
    make("smi", "smi", {
      order: 1,
      pane: { kind: "pane", id: "smi" },
      display: { precision: 4, crosshairValues: false, statusLineValues: false }
    }),
    make("sma", "price", { order: 2, pane: { kind: "overlay" }, visible: false })
  ];
  const groups = dataWindowIndicatorGroups(
    options({
      flags: { ma: true, volume: true },
      settings: { indicatorOrder: ["ma", "volume"], volumeAverage: { enabled: true, period: 3 } },
      instances,
      layout: [
        { paneId: "smi", heightRatio: 0.2, collapsed: true },
        { paneId: "atr", heightRatio: 0.2, collapsed: false }
      ]
    }),
    [{ instanceId: "smi", outputId: "signal", value: -50.12345, color: "#abcdef" }],
    []
  );
  assert.deepEqual(
    groups.map((group) => group.id),
    ["ma", "volume", "price", "smi", "atr"]
  );
  assert.deepEqual(
    groups[1].outputs.map((output) => output.id),
    ["VOL", "SMA 3"]
  );
  assert.equal(groups[2].hidden, true);
  assert.equal(groups[2].outputs.length, 0);
  assert.equal(groups[3].digits, 4);
  assert.equal(groups[3].outputs.length, 2);
  assert.equal(groups[3].outputs.find((output) => output.id === "signal").value, -50.12345);
  assert.equal(groups[3].outputs.find((output) => output.id === "signal").color, "#abcdef");
  assert.equal(groups[4].digits, 1, "ATR Default inherits instrument precision");
  const globallyHidden = dataWindowIndicatorGroups(
    options({ instances, settings: { drawingTools: { indicatorsHidden: true } } }),
    [],
    []
  );
  assert.ok(globallyHidden.every((group) => group.hidden && group.outputs.length === 0));
});

test("chained indicator title names the selected output instead of the dormant market source", () => {
  const atr = make("atr", "atr-a", { params: { length: 14 } });
  const mtp = make("mtp", "mtp-a", {
    input: { kind: "indicator-output", instanceId: atr.id, outputId: "value" },
    pane: atr.pane
  });
  const group = dataWindowIndicatorGroups(options({ instances: [atr, mtp] }), [], []).find(
    (item) => item.id === mtp.id
  );
  assert.match(group.title, /ATR \[atr-a\].*value/);
  assert.doesNotMatch(group.title, /close/);
  assert.equal(group.outputs.length, 60, "MTP160 exposes only its selected period group");
  const orphan = dataWindowIndicatorGroups(options({ instances: [mtp] }), [], []).find(
    (item) => item.id === mtp.id
  );
  assert.match(orphan.title, /\? \[atr-a\].*value/);
  assert.doesNotMatch(orphan.title, /close/);
});

function uiFixture(engine, adapter) {
  let unsubscribe,
    latestView,
    notifications = 0;
  let state = {
    owner: "owner",
    chartRevision: 1,
    annotationReady: true,
    rows: [{ ...row("BTC"), step: 0.1 }],
    candles: bars,
    crosshairBar: bars[30],
    preferences: {
      symbol: "BTC",
      locale: "en",
      timeframe: "1m",
      engine,
      chartSettings: {},
      indicators: {},
      technicalIndicators: [make("atr", "atr", { params: { length: 3 } })]
    }
  };
  const queries = [],
    actions = [],
    controller = {
      getSnapshot: () => state,
      chart: {
        getTechnicalIndicatorValues() {
          assert.fail("data window must not fall back to the filtered legend API");
        },
        getTechnicalDataWindowValues(timestamp) {
          queries.push(timestamp);
          return adapter.getTechnicalDataWindowValues(timestamp);
        },
        getLegacyIndicatorValues(timestamp) {
          queries.push(timestamp);
          return adapter.getLegacyIndicatorValues(timestamp);
        }
      },
      toggleIndicator: async (key) => {
        actions.push(key);
      }
    },
    jsx = (type, props) => ({ type, props });
  let collapsed;
  const uiLoad = sourceModules({
    react: {
      useState(initial) {
        collapsed ??= initial;
        return [collapsed, (update) => (collapsed = update(collapsed))];
      },
      useSyncExternalStore(subscribe, getSnapshot) {
        unsubscribe ??= subscribe(() => {
          notifications++;
          latestView = ui.DataWindow();
        });
        return getSnapshot();
      }
    },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "screens/terminal/context.tsx": {
      useTerminal: (select) => ({ controller, state: select(state) })
    },
    "screens/terminal/useIndicatorMenuAction.ts": {
      useIndicatorMenuAction: () => ({ pending: false, run: (action) => action() })
    },
    "screens/terminal/technical-indicator-actions.ts": {
      updateTechnicalIndicator: async (_controller, id, transform) => {
        actions.push(id);
        state.preferences.technicalIndicators = state.preferences.technicalIndicators.map((item) =>
          item.id === id ? transform(item) : item
        );
      }
    }
  });
  const ui = uiLoad("screens/terminal/DataWindow.tsx"),
    observer = uiLoad("screens/terminal/chart-values-observer.ts");
  return {
    ui,
    actions,
    queries,
    notifyValues: () => observer.notifyChartValues(controller),
    dispose: () => unsubscribe?.(),
    get notifications() {
      return notifications;
    },
    get latestView() {
      return latestView;
    },
    get state() {
      return state;
    },
    set state(value) {
      state = value;
    },
    render() {
      latestView = ui.DataWindow();
      return latestView;
    }
  };
}

for (const engine of ["tradingview", "kline"]) {
  test(`${engine} data window refreshes after delayed cache readiness and after state renders before a live bar compile`, () => {
    const instance = make("atr", "atr", { params: { length: 3 } });
    let valuesChanged = () => {};
    const fixture = nativeFixture(engine === "tradingview" ? "lightweight" : "kline", [instance], {
      onIndicatorValuesChanged: () => valuesChanged()
    });
    fixture.load("model/mtp.ts").MTP_DEFINITIONS = MTP_DEFINITIONS;
    const adapter = fixture.adapter,
      f = uiFixture(engine, adapter),
      value = (view) =>
        find(
          find(view, (node) => node.props?.["data-data-window-group"] === "atr"),
          (node) => node.props?.["data-data-window-output"] === "value"
        ).props.children;
    valuesChanged = f.notifyValues;
    assert.equal(
      value(f.render()),
      "—",
      "state is ready while the native indicator cache is still empty"
    );
    const initialState = f.state;
    adapter.setData(bars, false);
    assert.equal(
      f.state,
      initialState,
      "cache readiness does not require another quote or crosshair state"
    );
    assert.ok(f.notifications > 0);
    assert.equal(
      value(f.latestView),
      "3.0",
      "the completed native compile invalidates the already mounted consumer"
    );
    const updatedBar = { ...bars.at(-1), high: 166, close: 165 },
      updated = [...bars.slice(0, -1), updatedBar];
    f.state = { ...f.state, candles: updated, crosshairBar: null };
    assert.equal(
      value(f.render()),
      "3.0",
      "the state render intentionally precedes the adapter effect"
    );
    const stateBeforeCompile = f.state,
      priorNotifications = f.notifications;
    adapter.updateBar(updatedBar);
    assert.equal(f.state, stateBeforeCompile);
    assert.ok(f.notifications > priorNotifications);
    const native = adapter
      .getTechnicalDataWindowValues(updatedBar.timestamp)
      .find((item) => item.instanceId === "atr");
    assert.equal(value(f.latestView), formatDataWindowNumber(native.value, 1, "en-US"));
    assert.notEqual(
      value(f.latestView),
      "3.0",
      "the final displayed number does not remain one quote behind"
    );
    f.dispose();
    adapter.destroy();
  });

  test(`${engine} data window includes a computed MACD signal whose individual plot is hidden`, () => {
    const instance = make("macd", "macd", {
      params: { fastLength: 3, slowLength: 5, signalLength: 2, source: "close" },
      display: { precision: 4, crosshairValues: false, statusLineValues: false },
      styles: { signal: { color: "#123456", width: 1, visible: false } }
    });
    const fixture = nativeFixture(engine === "tradingview" ? "lightweight" : "kline", [instance]);
    fixture.load("model/mtp.ts").MTP_DEFINITIONS = MTP_DEFINITIONS;
    const adapter = fixture.adapter;
    adapter.setData(bars, false);
    const timestamp = bars[30].timestamp,
      f = uiFixture(engine, adapter);
    f.state.preferences.technicalIndicators = [instance];
    assert.equal(
      adapter.getTechnicalIndicatorValues(timestamp).some((item) => item.outputId === "signal"),
      false
    );
    const nativeSignal = adapter
      .getTechnicalDataWindowValues(timestamp)
      .find((item) => item.outputId === "signal");
    assert.notEqual(nativeSignal.value, null);
    const group = find(f.render(), (node) => node.props?.["data-data-window-group"] === "macd"),
      outputs = all(group, (node) => node.props?.["data-data-window-output"] !== undefined),
      signal = outputs.find((node) => node.props["data-data-window-output"] === "signal");
    assert.equal(outputs.length, 3);
    assert.equal(signal.props.children, formatDataWindowNumber(nativeSignal.value, 4, "en-US"));
    assert.notEqual(signal.props.children, "—");
    f.state.preferences.technicalIndicators = [{ ...instance, visible: false }];
    assert.equal(
      all(
        find(f.render(), (node) => node.props?.["data-data-window-group"] === "macd"),
        (node) => node.props?.["data-data-window-output"] !== undefined
      ).length,
      0,
      "hiding the whole indicator still leaves only its header"
    );
    adapter.destroy();
  });

  test(`${engine} data window reads exact native values, updates latest, preserves missing bars, and guards visibility commands`, async () => {
    const fixture = nativeFixture(engine === "tradingview" ? "lightweight" : "kline", [
      make("atr", "atr", { params: { length: 3 } })
    ]);
    // The existing narrow native fixture stubs MTP painting; expose its immutable read metadata too.
    fixture.load("model/mtp.ts").MTP_DEFINITIONS = MTP_DEFINITIONS;
    const adapter = fixture.adapter;
    adapter.setData(bars, false);
    const f = uiFixture(engine, adapter);
    let view = f.render();
    assert.equal(view.props["data-data-window-timestamp"], bars[30].timestamp);
    assert.equal(
      find(view, (node) => node.props?.["data-data-window-field"] === "close").props.children,
      "131.0"
    );
    const atrGroup = find(view, (node) => node.props?.["data-data-window-group"] === "atr");
    assert.equal(
      find(atrGroup, (node) => node.props?.["data-data-window-output"] === "value").props.children,
      "3.0"
    );
    assert.ok(f.queries.every((timestamp) => timestamp === bars[30].timestamp));
    const eye = find(atrGroup, (node) => node.props?.["aria-pressed"] !== undefined);
    await eye.props.onClick();
    assert.deepEqual(f.actions, ["atr"]);
    view = f.render();
    assert.equal(
      find(view, (node) => node.props?.["data-data-window-group"] === "atr").props["data-hidden"],
      true
    );
    f.state = { ...f.state, crosshairBar: null };
    assert.equal(
      find(f.render(), (node) => node.props?.["data-data-window-field"] === "close").props.children,
      "160.0"
    );
    const updated = [...bars.slice(0, -1), { ...bars.at(-1), high: 166, close: 165 }];
    adapter.setData(updated, false);
    f.state = { ...f.state, candles: updated };
    assert.equal(
      find(f.render(), (node) => node.props?.["data-data-window-field"] === "close").props.children,
      "165.0",
      "latest candle updates without pointer movement"
    );
    f.state = { ...f.state, crosshairBar: { ...bars[5], timestamp: bars[5].timestamp + 1 } };
    assert.equal(
      find(f.render(), (node) => node.props?.["data-data-window-field"] === "close").props.children,
      "—"
    );
    for (const patch of [
      { profileTransition: true },
      { importingBackup: true },
      { importRecoveryRequired: true },
      { backupBusy: true }
    ]) {
      const before = f.state;
      f.state = { ...before, ...patch };
      const button = find(
        find(f.render(), (node) => node.props?.["data-data-window-group"] === "atr"),
        (node) => node.props?.["aria-pressed"] !== undefined
      );
      assert.equal(button.props.disabled, true);
      assert.ok(button.props.title);
      await button.props.onClick();
      assert.deepEqual(f.actions, ["atr"]);
      f.state = before;
    }
    for (const drawingTools of [{ indicatorsLocked: true }, { indicatorsHidden: true }]) {
      f.state.preferences = { ...f.state.preferences, chartSettings: { drawingTools } };
      const button = find(
        find(f.render(), (node) => node.props?.["data-data-window-group"] === "atr"),
        (node) => node.props?.["aria-pressed"] !== undefined
      );
      assert.equal(button.props.disabled, true);
      await button.props.onClick();
      assert.deepEqual(f.actions, ["atr"]);
    }
    f.state.preferences = { ...f.state.preferences, chartSettings: {} };
    view = f.render();
    const staleEye = find(
      find(view, (node) => node.props?.["data-data-window-group"] === "atr"),
      (node) => node.props?.["aria-pressed"] !== undefined
    );
    f.state = { ...f.state, owner: "different-owner" };
    await staleEye.props.onClick();
    assert.deepEqual(f.actions, ["atr"], "stale button cannot mutate another owner");
    const volumeEye = find(
      find(f.render(), (node) => node.props?.["data-data-window-group"] === "volume"),
      (node) => node.props?.["aria-pressed"] !== undefined
    );
    await volumeEye.props.onClick();
    assert.deepEqual(f.actions, ["atr", "volume"], "legacy visibility uses its existing command");
    adapter.destroy();
  });
}

test("panel tabs keep tree intact, mount values only when open, navigate by keyboard and preserve mobile close", () => {
  const state = {
      owner: "owner",
      objectPanel: true,
      mobilePanelOpen: true,
      preferences: { locale: "en" }
    },
    calls = [],
    controller = { panel: { closeMobile: () => calls.push("close") }, toggleObjects() {} },
    jsx = (type, props) => ({ type, props });
  let selected = "objects";
  const { RightPanel } = sourceModules({
    react: {
      useState: () => [
        selected,
        (value) => {
          selected = value;
        }
      ]
    },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "screens/terminal/context.tsx": {
      TerminalContext: "context",
      useTerminal: (select) => ({ controller, state: select(state) })
    },
    "screens/terminal/Watchlist.tsx": { Watchlist: "watchlist" },
    "screens/terminal/drawings/ObjectTree.tsx": { ObjectTree: "tree" },
    "screens/terminal/PanelDivider.tsx": { PanelDivider: "divider" },
    "screens/terminal/DataWindow.tsx": { DataWindow: "data" },
    "screens/terminal/use-mobile-layout.ts": { useMobileLayout: () => true }
  })("screens/terminal/RightPanel.tsx");
  let view = RightPanel();
  assert.ok(find(view, (node) => node.type === "tree"));
  assert.equal(
    find(view, (node) => node.type === "data"),
    undefined
  );
  find(view, (node) => node.props?.id === "inspection-data-tab").props.onClick();
  view = RightPanel();
  assert.ok(find(view, (node) => node.type === "data"));
  assert.equal(find(view, (node) => node.props?.id === "inspection-data-tab").props.tabIndex, 0);
  find(view, (node) => node.props?.id === "inspection-data-tab").props.onKeyDown({
    key: "Home",
    preventDefault() {},
    currentTarget: {
      parentElement: { querySelector: () => ({ focus: () => calls.push("focus") }) }
    }
  });
  assert.equal(selected, "objects");
  find(view, (node) => node.props?.className === "inspection-panel-close").props.onClick();
  assert.deepEqual(calls, ["focus", "close"]);
  state.mobilePanelOpen = false;
  selected = "data";
  assert.equal(
    find(RightPanel(), (node) => node.type === "data"),
    undefined
  );
});
