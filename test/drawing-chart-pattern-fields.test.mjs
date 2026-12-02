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
const waves = [
  "elliottImpulse",
  "elliottCorrection",
  "elliottTriangle",
  "elliottDoubleCombo",
  "elliottTripleCombo"
];
const patternSnapshot = {
  version: 1,
  sourceIntervalMs: 60_000,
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
};

test("all five Elliott tools expose the 15 verified degrees, Intermediate default and Show Wave", () => {
  const { DrawingChartPatternFields } = load(
    "screens/terminal/drawings/DrawingChartPatternFields.tsx"
  );
  const { setDisplayPreferences } = load("i18n/preferences.ts");
  setDisplayPreferences({ locale: "en" });
  try {
    for (const name of waves) {
      const tree = DrawingChartPatternFields({ name, color: "#123456", study: {}, onChange() {} });
      const degree = find(tree, (node) => node.props.name === "study-waveDegree")[0];
      assert.equal(degree.props.value, 7);
      const options = find(degree, (node) => node.type === "option");
      assert.deepEqual(
        options.map((option) => option.props.value),
        Array.from({ length: 15 }, (_, index) => index)
      );
      assert.deepEqual(
        options.map((option) => option.props.children),
        [
          "Supermillennium",
          "Millennium",
          "Submillennium",
          "GrandSupercycle",
          "Supercycle",
          "Cycle",
          "Primary",
          "Intermediate",
          "Minor",
          "Minute",
          "Minuette",
          "Subminuette",
          "Micro",
          "Submicro",
          "Minuscule"
        ]
      );
      assert.equal(
        find(tree, (node) => node.props.name === "study-showWave")[0].props.checked,
        true
      );
      assert.equal(
        find(
          tree,
          (node) => node.props.name === "study-labelBold" || node.props.name === "study-fillColor"
        ).length,
        0
      );
    }
  } finally {
    setDisplayPreferences({ locale: "ru" });
  }
});

test("degree and wave visibility updates survive settings save/reload and preserve object study data", () => {
  const { DrawingChartPatternFields } = load(
    "screens/terminal/drawings/DrawingChartPatternFields.tsx"
  );
  const { initialSettings, settingsCandidate } = load(
    "screens/terminal/drawings/drawing-settings-model.ts"
  );
  const { CHART_PATTERN_TOOLS } = load("model/drawing-chart-pattern-types.ts");
  for (const name of waves) {
    const item = {
      id: name,
      name,
      points: Array.from({ length: CHART_PATTERN_TOOLS[name].count }, (_, index) => ({
        timestamp: 60_000 + index * 60_000,
        value: 100 + index
      })),
      settings: { study: { pattern: structuredClone(patternSnapshot), labelItalic: true } }
    };
    const draft = initialSettings(item);
    let study = draft.study;
    const render = () =>
      DrawingChartPatternFields({
        name,
        color: "#123456",
        study,
        onChange: (value) => {
          study = value;
        }
      });
    find(render(), (node) => node.props.name === "study-waveDegree")[0].props.onChange({
      currentTarget: { value: "14" }
    });
    find(render(), (node) => node.props.name === "study-showWave")[0].props.onChange({
      currentTarget: { checked: false }
    });
    assert.equal(study.waveDegree, 14);
    assert.equal(study.showWave, false);
    assert.equal(study.labelItalic, true);
    assert.deepEqual(study.pattern, patternSnapshot);
    assert.equal(item.settings.study.waveDegree, undefined);
    const candidate = settingsCandidate({ ...item, settings: { ...draft, study } });
    assert.ok(candidate);
    const restored = initialSettings(JSON.parse(JSON.stringify(candidate)));
    assert.equal(restored.study.waveDegree, 14);
    assert.equal(restored.study.showWave, false);
    assert.deepEqual(restored.study.pattern, patternSnapshot);
  }
});

test("only supported patterns show label formatting and separate fill color", () => {
  const { DrawingChartPatternFields } = load(
    "screens/terminal/drawings/DrawingChartPatternFields.tsx"
  );
  const labels = new Set([
    "xabcdPattern",
    "cypherPattern",
    "headAndShoulders",
    "abcdPattern",
    "trianglePattern",
    "threeDrivesPattern"
  ]);
  const fills = new Set([
    "xabcdPattern",
    "cypherPattern",
    "headAndShoulders",
    "trianglePattern",
    "timeCycles"
  ]);
  for (const name of [...labels, "timeCycles", "cyclicLines", "sineLine"]) {
    const tree = DrawingChartPatternFields({ name, color: "#123456", study: {}, onChange() {} });
    assert.equal(
      find(tree, (node) => node.props.name === "study-labelBold").length,
      Number(labels.has(name)),
      name
    );
    assert.equal(
      find(tree, (node) => node.props.name === "study-labelItalic").length,
      Number(labels.has(name)),
      name
    );
    const color = find(tree, (node) => node.props.name === "study-fillColor");
    assert.equal(color.length, Number(fills.has(name)), name);
    if (color.length) assert.equal(color[0].props.value, "#123456");
  }
});

test("pattern label and fill changes preserve other study settings and existing history", () => {
  const { DrawingChartPatternFields } = load(
    "screens/terminal/drawings/DrawingChartPatternFields.tsx"
  );
  let study = { upperDeviation: 3, pattern: structuredClone(patternSnapshot) };
  const render = () =>
    DrawingChartPatternFields({
      name: "xabcdPattern",
      color: "#123456",
      study,
      onChange: (value) => {
        study = value;
      }
    });
  for (const key of ["labelBold", "labelItalic"])
    find(render(), (node) => node.props.name === `study-${key}`)[0].props.onChange({
      currentTarget: { checked: true }
    });
  find(render(), (node) => node.props.name === "study-fillColor")[0].props.onChange({
    currentTarget: { value: "#abcdef" }
  });
  assert.equal(study.labelBold, true);
  assert.equal(study.labelItalic, true);
  assert.equal(study.fillColor, "#abcdef");
  assert.equal(study.upperDeviation, 3);
  assert.deepEqual(study.pattern, patternSnapshot);
});
