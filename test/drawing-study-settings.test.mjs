import test from "node:test";
import assert from "node:assert/strict";
import { sourceModules } from "./helpers/watchlist-sections.mjs";

const jsx = (type, props) => ({ type, props });
const load = sourceModules({
  "react/jsx-runtime": { jsx, jsxs: jsx },
  "i18n/messages.ts": { t: (value) => value }
});
const find = (node, check) =>
  Array.isArray(node)
    ? node.flatMap((child) => find(child, check))
    : !node?.props
      ? []
      : [...(check(node) ? [node] : []), ...find(node.props.children, check)];
const snapshot = () => ({
  version: 1,
  sourceIntervalMs: 60_000,
  sourceTimeframe: "1m",
  sourceFrom: 60_000,
  sourceTo: 120_000,
  anchors: [
    { timestamp: 60_000, value: 10 },
    { timestamp: 120_000, value: 11 }
  ],
  bars: [60_000, 120_000].map((timestamp) => ({
    timestamp,
    open: 10,
    high: 12,
    low: 9,
    close: 11,
    volume: 100
  }))
});

test("editing a study preserves the historical snapshot without mutating its saved source", () => {
  const { initialSettings, settingsCandidate } = load(
    "screens/terminal/drawings/drawing-settings-model.ts"
  );
  const { DrawingStudyFields } = load("screens/terminal/drawings/DrawingStudyFields.tsx");
  const saved = {
    id: "history",
    name: "barsPattern",
    points: snapshot().anchors,
    settings: { study: { pattern: snapshot(), patternMode: "bars" } }
  };
  const draft = initialSettings(saved);
  assert.notEqual(draft.study.pattern, saved.settings.study.pattern);
  assert.notEqual(draft.study.pattern.bars, saved.settings.study.pattern.bars);
  let edited;
  const tree = DrawingStudyFields({
    name: saved.name,
    study: draft.study,
    onChange: (study) => {
      edited = study;
    }
  });
  const mode = find(tree, (node) => node.props.name === "study-patternMode")[0];
  mode.props.onChange({ currentTarget: { value: "candles" } });
  assert.equal(edited.patternMode, "candles");
  assert.deepEqual(edited.pattern, saved.settings.study.pattern);
  assert.equal(saved.settings.study.patternMode, "bars");
  const candidate = settingsCandidate({ ...saved, settings: { ...draft, study: edited } });
  assert.ok(candidate);
  assert.deepEqual(candidate.settings.study.pattern, saved.settings.study.pattern);
  edited.pattern.bars[0].high = 100;
  assert.equal(saved.settings.study.pattern.bars[0].high, 12);
});

test("position settings keep contract values empty until explicitly supplied", () => {
  const { initialSettings } = load("screens/terminal/drawings/drawing-settings-model.ts");
  const { DrawingStudyFields } = load("screens/terminal/drawings/DrawingStudyFields.tsx");
  const draft = initialSettings({ name: "longPosition" });
  assert.equal(draft.study.quantity, undefined);
  assert.equal(draft.study.pointValue, undefined);
  assert.equal(draft.study.lotSize, 1);
  const tree = DrawingStudyFields({ name: "longPosition", study: draft.study, onChange() {} });
  assert.equal(find(tree, (node) => node.props.name === "study-pointValue")[0].props.value, "");
  assert.equal(find(tree, (node) => node.props.name === "study-quantity")[0].props.value, "");
});

test("clearing optional profile scenario values removes the override and keeps snapshot data", () => {
  const { DrawingStudyFields } = load("screens/terminal/drawings/DrawingStudyFields.tsx");
  const study = { ghostAverageTicks: 10, ghostVarianceTicks: 0, pattern: snapshot() };
  let edited;
  const tree = DrawingStudyFields({
    name: "ghostFeed",
    study,
    onChange: (value) => {
      edited = value;
    }
  });
  find(tree, (node) => node.props.name === "study-ghostAverageTicks")[0].props.onChange({
    currentTarget: { value: "" }
  });
  assert.equal(Object.hasOwn(edited, "ghostAverageTicks"), false);
  assert.equal(edited.ghostVarianceTicks, 0);
  assert.deepEqual(edited.pattern, study.pattern);
  assert.equal(
    find(tree, (node) => node.props.name === "study-patternMode")[0].props.value,
    "candles"
  );
});

test("study settings labels switch locale and candle direction modes explain their provenance", () => {
  const { setDisplayPreferences } = load("i18n/preferences.ts");
  const { DrawingStudyFields } = load("screens/terminal/drawings/DrawingStudyFields.tsx");
  try {
    setDisplayPreferences({ locale: "en" });
    const tree = DrawingStudyFields({ name: "fixedRangeVolumeProfile", onChange() {} });
    const mode = find(tree, (node) => node.props.name === "study-profileMode")[0];
    assert.equal(
      find(mode, (node) => node.props.value === "upDown")[0].props.children,
      "Up/down by candle direction"
    );
    assert.ok(
      find(tree, (node) => node.type === "p").some((node) =>
        node.props.children.includes("does not represent buys or sells")
      )
    );
  } finally {
    setDisplayPreferences({ locale: "ru" });
  }
});
