import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { validateBackup } = load("model/backup-format.ts");
const { drawingGeometry, hitDrawing } = load("model/drawing-model.ts");
const { selectDrawingsInBox } = load("model/drawing-selection.ts");
const { paintDrawingStudy, studyLabelBounds } = load("model/drawing-study-paint.ts");
const { drawingStyle } = load("model/drawing-model.ts");
const { createStudyGeometry } = load("model/drawing-study-geometry.ts");
const { isDrawingStudySettings } = load("model/drawing-study-validation.ts");
const { captureDrawingPattern } = load("model/drawing-history-pattern.ts");
const { editDrawingAnchors } = load("model/drawing-anchor-edit.ts");
const { CHART_PATTERN_TOOLS } = load("model/drawing-chart-pattern-types.ts");
const { drawingSupportsFill } = load("model/drawing-tool-policy.ts");
const { encodeDrawingClipboard, parseObjectClipboard, copyDrawing, DrawingUndoHistory } = load(
  "model/drawing-editing.ts"
);
const plain = (value) => JSON.parse(JSON.stringify(value));
const project = ({ timestamp, value }) => ({ x: timestamp / 10, y: value });
const bars = [60, 80, 100].map((close, index) => ({
  timestamp: (index + 1) * 1000,
  open: close - 1,
  high: close + 2,
  low: close - 2,
  close,
  volume: 100 + index,
  confirmed: true
}));
const pattern = {
  id: "history",
  name: "barsPattern",
  points: [
    { timestamp: 1000, value: 60 },
    { timestamp: 3000, value: 100 }
  ],
  settings: {
    study: {
      pattern: {
        version: 1,
        sourceIntervalMs: 1000,
        sourceTimeframe: "1s",
        sourceFrom: 1000,
        sourceTo: 3000,
        anchors: [
          { timestamp: 1000, value: 60 },
          { timestamp: 3000, value: 100 }
        ],
        bars
      },
      mirrored: true,
      patternMode: "candles"
    }
  }
};
const backup = (item) => ({
  application: "personal-terminal",
  schemaVersion: 1,
  layout: {},
  drawings: [{ symbol: "GAZP", items: [item] }],
  images: [],
  history: []
});

test("study snapshots round-trip backup and clipboard without losing original OHLCV", () => {
  assert.deepEqual(plain(validateBackup(backup(pattern))), backup(pattern));
  const clipboard = encodeDrawingClipboard(pattern, "local");
  assert.ok(clipboard);
  assert.deepEqual(plain(parseObjectClipboard(clipboard).drawing), pattern);
  const copied = copyDrawing(
    pattern,
    {
      pointToPixel: project,
      pixelToPoint: (x, y) => ({ timestamp: x * 10, value: y })
    },
    { x: 20, y: 10 }
  );
  assert.ok(copied);
  assert.equal(copied.points[0].timestamp, 1200);
  assert.deepEqual(plain(copied.settings.study.pattern), pattern.settings.study.pattern);
  copied.settings.study.pattern.bars[0].close = 999;
  assert.equal(pattern.settings.study.pattern.bars[0].close, 60);
});

test("malformed or secret-bearing nested study data is rejected before import", () => {
  for (const mutate of [
    (study) => {
      study.source = "future-source";
    },
    (study) => {
      study.profileRows = 0;
    },
    (study) => {
      study.valueAreaPercent = 101;
    },
    (study) => {
      study.secretToken = "private";
    },
    (study) => {
      study.pattern.bars[0].token = "private";
    },
    (study) => {
      study.pattern.bars[1].timestamp = 500;
    },
    (study) => {
      study.pattern.bars[0].high = 0;
    },
    (study) => {
      study.pattern.bars[0].volume = -1;
    },
    (study) => {
      study.pattern.version = 2;
    }
  ]) {
    const item = structuredClone(pattern);
    mutate(item.settings.study);
    assert.throws(() => validateBackup(backup(item)));
    assert.equal(encodeDrawingClipboard(item, "local"), null);
  }
});

test("study settings and snapshots survive undo/redo as independent values", () => {
  const history = new DrawingUndoHistory();
  const before = {
    owner: "alice",
    symbol: "GAZP",
    drawings: [pattern],
    images: [],
    selectedObject: pattern.id
  };
  const after = structuredClone(before);
  after.drawings[0].settings.study.flipped = true;
  assert.equal(history.record(before, after), true);
  after.drawings[0].settings.study.pattern.bars[0].close = 0;
  assert.deepEqual(plain(history.undo(before).drawings), [pattern]);
  const redone = history.redo(before).drawings[0];
  assert.equal(redone.settings.study.flipped, true);
  assert.equal(redone.settings.study.pattern.bars[0].close, 60);
  assert.equal(history.undo({ owner: "bob", symbol: "GAZP" }), null);
});

test("study validation rejects inherited and own accessors without invoking them", () => {
  let getterCalls = 0;
  const getter = {
    get() {
      getterCalls++;
      return "close";
    },
    enumerable: true
  };
  const prototype = Object.create(null);
  Object.defineProperty(prototype, "source", getter);
  assert.equal(isDrawingStudySettings(Object.create(prototype)), false);
  assert.equal(isDrawingStudySettings(Object.defineProperty({}, "source", getter)), false);
  assert.equal(getterCalls, 0);
  assert.equal(
    isDrawingStudySettings(Object.assign(Object.create(null), { source: "close" })),
    true
  );
});

test("a long scenario route keeps its bounded historical source", () => {
  const drawing = {
    name: "ghostFeed",
    id: "long-route",
    points: Array.from({ length: 513 }, (_, i) => ({
      timestamp: 3000 + i * 1000,
      value: 100 + (i % 2)
    }))
  };
  const captured = captureDrawingPattern(drawing, { candles: bars, intervalMs: 1000 });
  assert.equal(captured.settings.study.pattern.anchors.length, 513);
  assert.equal(captured.settings.study.pattern.bars.length, 3);
  assert.deepEqual(plain(validateBackup(backup(captured))), backup(captured));
});

test("real regression geometry, body picking and marquee use the same candle context", () => {
  const drawing = {
    id: "regression",
    name: "regressionTrend",
    points: [
      { timestamp: 1000, value: 10 },
      { timestamp: 3000, value: 20 }
    ],
    settings: { labels: false, fill: false }
  };
  const options = { market: { candles: bars, intervalMs: 1000, historyComplete: true } };
  const geometry = drawingGeometry(drawing, project, 400, 200, options);
  assert.ok(geometry.study);
  assert.ok(geometry.lines.some(([a, b]) => a.y === 60 && b.y === 100));
  assert.equal(
    hitDrawing([drawing], { x: 200, y: 80 }, project, 400, 200, 5, options)?.id,
    drawing.id
  );
  assert.deepEqual(
    plain(
      selectDrawingsInBox(
        [drawing],
        { left: 195, right: 205, top: 75, bottom: 85 },
        project,
        400,
        200,
        options
      )
    ),
    [drawing.id]
  );
  assert.equal(hitDrawing([drawing], { x: 200, y: 15 }, project, 400, 200, 5, options), null);
});

test("extended cross lines can be selected far from their sole anchor", () => {
  const drawing = {
    id: "cross",
    name: "crossLine",
    points: [{ timestamp: 500, value: 50 }],
    settings: { labels: false }
  };
  assert.equal(hitDrawing([drawing], { x: 350, y: 50 }, project, 400, 200)?.id, "cross");
  assert.deepEqual(
    plain(
      selectDrawingsInBox(
        [drawing],
        { left: 345, right: 355, top: 45, bottom: 55 },
        project,
        400,
        200
      )
    ),
    ["cross"]
  );
});

test("row opacity factors respect global transparency and multiline picking matches text blocks", () => {
  const geometry = createStudyGeometry(
    [],
    [
      {
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 }
        ],
        opacity: 0.75
      }
    ],
    [],
    [{ x: 0, y: 0 }]
  );
  const alphas = [];
  const ctx = new Proxy(
    {
      fill() {
        alphas.push(this.globalAlpha);
      }
    },
    {
      get: (target, key) => target[key] ?? (() => {})
    }
  );
  for (const opacity of [0, 0.5]) {
    const style = drawingStyle({
      name: "fixedRangeVolumeProfile",
      settings: { opacity, fill: true }
    });
    paintDrawingStudy(ctx, geometry, style, 400, 200);
  }
  assert.deepEqual(alphas, [0, 0.375]);
  const bounds = studyLabelBounds(
    { point: { x: 50, y: 100 }, text: "1234\n12", align: "center", vertical: "bottom" },
    drawingStyle({ name: "longPosition", settings: { fontSize: 20 } }),
    { measureText: (text) => text.length * 10 }
  );
  assert.deepEqual(plain(bounds), { left: 27, right: 73, top: 46, bottom: 102 });
});

test("time-cycle and sector handles follow their rendered constraints", () => {
  const points = [
    { timestamp: 100, value: 100 },
    { timestamp: 200, value: 150 }
  ];
  assert.deepEqual(plain(editDrawingAnchors("timeCycles", points, points, 2)), [
    { timestamp: 100, value: 100 },
    { timestamp: 200, value: 100 }
  ]);
  assert.deepEqual(plain(editDrawingAnchors("timeCycles", points, points, 1)), [
    { timestamp: 100, value: 150 },
    { timestamp: 200, value: 150 }
  ]);
  const sector = [
    { timestamp: 100, value: 100 },
    { timestamp: 200, value: 100 },
    { timestamp: 100, value: 140 }
  ];
  const fixed = editDrawingAnchors("projection", sector, sector, 2, {
    pointToPixel: project,
    pixelToPoint: (x, y) => ({ timestamp: x * 10, value: y })
  });
  assert.deepEqual(plain(fixed[2]), { timestamp: 100, value: 110 });
});

test("all chart pattern tools dispatch their study geometry through picking and marquee", () => {
  const prices = [100, 110, 95, 125, 90, 115, 100];
  const chartProject = ({ timestamp, value }) => ({ x: timestamp / 50, y: value });
  for (const [name, { count }] of Object.entries(CHART_PATTERN_TOOLS)) {
    const drawing = {
      id: name,
      name,
      points: prices.slice(0, count).map((value, i) => ({ timestamp: 1000 * (i + 1), value })),
      settings: { labels: false }
    };
    const geometry = drawingGeometry(drawing, chartProject, 400, 250);
    assert.ok(geometry.study, `${name}: routes to study geometry`);
    assert.ok(geometry.lines.length, `${name}: has an actual contour`);
    const [a, b] = geometry.lines[Math.floor(geometry.lines.length / 2)];
    const point = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    assert.equal(hitDrawing([drawing], point, chartProject, 400, 250)?.id, name);
    assert.deepEqual(
      plain(
        selectDrawingsInBox(
          [drawing],
          { left: point.x - 1, right: point.x + 1, top: point.y - 1, bottom: point.y + 1 },
          chartProject,
          400,
          250
        )
      ),
      [name]
    );
    assert.equal(
      drawingSupportsFill(name),
      [
        "xabcdPattern",
        "cypherPattern",
        "headAndShoulders",
        "trianglePattern",
        "timeCycles"
      ].includes(name),
      `${name}: fill capability matches renderer`
    );
  }
});
