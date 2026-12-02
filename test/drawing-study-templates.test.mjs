import test from "node:test";
import assert from "node:assert/strict";
import { sourceModules } from "./helpers/watchlist-sections.mjs";

const jsx = (type, props) => ({ type, props });
const find = (node, check) =>
  Array.isArray(node)
    ? node.flatMap((child) => find(child, check))
    : !node?.props
      ? []
      : [...(check(node) ? [node] : []), ...find(node.props.children, check)];
const bars = (offset = 0) =>
  [60_000, 120_000].map((timestamp) => ({
    timestamp,
    open: 10 + offset,
    high: 12 + offset,
    low: 9 + offset,
    close: 11 + offset,
    volume: 100
  }));
const snapshot = (offset = 0) => ({
  version: 1,
  sourceIntervalMs: 60_000,
  sourceFrom: 60_000,
  sourceTo: 120_000,
  anchors: [
    { timestamp: 60_000, value: 10 + offset },
    { timestamp: 120_000, value: 11 + offset }
  ],
  bars: bars(offset)
});
const drawing = () => ({
  id: "history",
  name: "barsPattern",
  points: snapshot().anchors,
  settings: {
    color: "#123456",
    study: { pattern: snapshot(), patternMode: "candles", mirrored: true }
  }
});

function fixture(item, { templateName = "" } = {}) {
  let latestDraft, save;
  const state = {
    dialog: "drawing-settings",
    selectedObject: item.id,
    drawings: [item],
    preferences: { chartSettings: {} }
  };
  const controller = {
    chart: {},
    setChartSettings: async (value) => {
      save = value;
    },
    notify: assert.fail
  };
  const load = sourceModules({
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-dom": { createPortal: (value) => value },
    react: {
      useEffect() {},
      useLayoutEffect() {},
      useRef: (value) => ({ current: value }),
      useState: (initial) => {
        let value = typeof initial === "function" ? initial() : initial;
        const draft = typeof value === "object" && value?.points;
        if (draft) latestDraft = value;
        else if (initial === "") value = templateName;
        return [
          value,
          (next) => {
            value = typeof next === "function" ? next(value) : next;
            if (draft) latestDraft = value;
          }
        ];
      }
    },
    "i18n/messages.ts": { t: (value) => value, systemText: (value) => value },
    "screens/terminal/context.tsx": { useTerminal: () => ({ state, controller }) },
    "screens/terminal/chart-drawing-drag.ts": { annotationScreenSettings: () => ({}) }
  });
  return {
    load,
    get draft() {
      return latestDraft;
    },
    get save() {
      return save;
    }
  };
}

test("reset and template apply retain the object's source snapshot, ignoring template-owned bars", () => {
  const original = drawing(),
    f = fixture(original);
  const { DrawingSettingsDialog } = f.load("screens/terminal/drawings/DrawingSettingsDialog.tsx");
  const { DrawingTemplateMenu } = f.load("screens/terminal/drawings/DrawingTemplateMenu.tsx");
  const wrapper = DrawingSettingsDialog();
  const tree = wrapper.type(wrapper.props);
  const menu = find(tree, (node) => node.type === DrawingTemplateMenu)[0];
  assert.ok(menu);
  menu.props.onReset();
  assert.notEqual(f.draft.settings.color, original.settings.color);
  assert.deepEqual(f.draft.settings.study.pattern, original.settings.study.pattern);
  assert.equal(f.draft.settings.study.mirrored, undefined);
  const foreign = {
    settings: { color: "#abcdef", study: { pattern: snapshot(100), flipped: true } }
  };
  menu.props.onApply(foreign);
  assert.equal(f.draft.settings.color, "#abcdef");
  assert.equal(f.draft.settings.study.flipped, true);
  assert.deepEqual(f.draft.settings.study.pattern, original.settings.study.pattern);
  f.draft.settings.study.pattern.bars[0].high = 999;
  assert.equal(original.settings.study.pattern.bars[0].high, 12);
  assert.equal(foreign.settings.study.pattern.bars[0].high, 112);
});

test("named and default style templates omit historical bars but preserve study appearance", async () => {
  for (const [label, key] of [
    ["Сохранить как…", "my style"],
    ["Применить по умолчанию", "default:barsPattern"]
  ]) {
    const item = drawing(),
      f = fixture(item, { templateName: "my style" });
    const { DrawingTemplateMenu } = f.load("screens/terminal/drawings/DrawingTemplateMenu.tsx");
    const tree = DrawingTemplateMenu({ getDrawing: () => item, onApply() {}, onReset() {} });
    find(
      tree,
      (node) => node.type === "button" && node.props.children === label
    )[0].props.onClick();
    await Promise.resolve();
    const saved = f.save.drawingTemplates[key];
    assert.equal(Object.hasOwn(saved.settings.study, "pattern"), false);
    assert.equal(saved.settings.color, item.settings.color);
    assert.equal(saved.settings.study.patternMode, "candles");
    assert.equal(saved.settings.study.mirrored, true);
    assert.equal(item.settings.study.pattern.bars[0].high, 12);
  }
});

test("applying a legacy template to an object without a snapshot cannot import foreign history", () => {
  const load = sourceModules(),
    { retainDrawingPattern, stripDrawingPattern } = load("model/drawing-study-template.ts");
  const foreign = drawing().settings;
  const applied = retainDrawingPattern(foreign, { color: "#abcdef" });
  assert.equal(Object.hasOwn(applied.study, "pattern"), false);
  assert.equal(applied.study.mirrored, true);
  assert.deepEqual(stripDrawingPattern({ study: { pattern: snapshot() } }), {});
});

test("placement strips legacy default snapshots in preview and captures fresh source for each new pattern", () => {
  const load = sourceModules({ "i18n/messages.ts": { t: (value) => value } });
  const { captureDrawingPattern } = load("model/drawing-history-pattern.ts");
  const { createDrawingInput } = load("screens/terminal/chart-drawing-touch.ts");
  const legacy = drawing();
  for (const name of ["barsPattern", "ghostFeed"]) {
    const state = {
      activeTool: name,
      candles: bars(200),
      preferences: {
        symbol: "REAL",
        timeframe: "1m",
        chartSettings: { drawingTemplates: { [`default:${name}`]: { settings: legacy.settings } } }
      }
    };
    let fresh;
    const previews = [];
    const input = createDrawingInput(
      {
        getSnapshot: () => state,
        chart: {},
        notify: assert.fail,
        setPreview: (value) => {
          if (value) previews.push(value);
        },
        addDrawing: (value) => {
          fresh = captureDrawingPattern(value, { candles: state.candles, intervalMs: 60_000 });
        }
      },
      ({ x, y }) => ({ timestamp: x, value: y })
    );
    const event = { pointerId: 1, pointerType: "mouse", preventDefault() {}, stopPropagation() {} };
    input.down(event, { x: name === "ghostFeed" ? 120_000 : 60_000, y: 210 });
    input.down(event, { x: name === "ghostFeed" ? 180_000 : 120_000, y: 211 });
    if (name === "ghostFeed") assert.equal(input.finish(), true);
    assert.ok(previews.length);
    assert.equal(previews[0].settings.study.pattern, undefined);
    assert.equal(fresh.settings.study.pattern.bars[0].high, 212);
    assert.equal(fresh.settings.study.patternMode, "candles");
  }
  assert.equal(legacy.settings.study.pattern.bars[0].high, 12);
});
