import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { sanitizeDriveBackup, prepareDriveBackup, restoreDriveBackup } = load(
  "services/drive/backup.ts"
);
const { isDrawingStudySettings } = load("model/drawing-study-validation.ts");
const { validateBackup } = load("model/backup-format.ts");
const anchors = [
  { timestamp: 1000, value: 10 },
  { timestamp: 2000, value: 11 }
];
const snapshot = () => ({
  version: 1,
  sourceIntervalMs: 1000,
  sourceTimeframe: "1s",
  sourceFrom: 1000,
  sourceTo: 2000,
  anchors: structuredClone(anchors),
  bars: [1000, 2000].map((timestamp) => ({
    timestamp,
    open: 10,
    high: 12,
    low: 9,
    close: 11,
    volume: 100,
    confirmed: false,
    closesAt: timestamp + 1000
  }))
});
const study = () => ({
  disjointGeometry: "opposed",
  source: "hlc3",
  upperDeviation: 2,
  lowerDeviation: 3,
  showMedian: false,
  quantity: 7,
  riskAmount: 125,
  pointValue: 10,
  lotSize: 5,
  profileRows: 48,
  valueAreaPercent: 70,
  profilePlacement: "right",
  profileWidthPercent: 35,
  profileExtendRight: true,
  profileMode: "delta",
  pattern: snapshot(),
  mirrored: true,
  flipped: false,
  patternMode: "candles",
  ghostAverageTicks: 1.5,
  ghostVarianceTicks: 0.75,
  waveDegree: 4,
  showWave: true,
  labelBold: true,
  labelItalic: false,
  fillColor: "#123456"
});
const drawing = (name, points, settings) => ({
  id: name,
  name,
  points,
  settings: { study: settings }
});
const backup = () => ({
  application: "personal-terminal",
  schemaVersion: 2,
  layout: {
    chartSettings: { drawingTemplates: { barsPattern: { settings: { study: study() } } } }
  },
  drawings: [
    {
      symbol: "GAZP",
      items: [
        drawing("barsPattern", structuredClone(anchors), study()),
        drawing("disjointChannel", [...structuredClone(anchors), { timestamp: 2000, value: 13 }], {
          disjointGeometry: "opposed"
        }),
        drawing(
          "elliottImpulse",
          Array.from({ length: 6 }, (_, index) => ({
            timestamp: 1000 + index * 1000,
            value: 10 + index
          })),
          {
            waveDegree: 10,
            showWave: false,
            labelBold: true,
            labelItalic: true,
            fillColor: "#654321"
          }
        )
      ]
    }
  ],
  images: []
});
const invalid = (error) => error.code === "remote-invalid";

test("Drive preserves every known study setting, historical OHLCV provenance, chart-pattern styles and opposed marker", async () => {
  const original = backup(),
    before = structuredClone(original);
  assert.equal(isDrawingStudySettings(study()), true);
  assert.deepEqual(validateBackup(original), original);
  const sanitized = sanitizeDriveBackup(original);
  assert.deepEqual(sanitized, original);
  assert.deepEqual(original, before);
  assert.notStrictEqual(
    sanitized.drawings[0].items[0].settings.study.pattern.bars,
    original.drawings[0].items[0].settings.study.pattern.bars
  );
  const prepared = await prepareDriveBackup(original);
  const payload = JSON.parse(await prepared.payload.text());
  assert.deepEqual(payload, original);
  assert.deepEqual(await restoreDriveBackup(prepared.payload, []), original);
});

test("Drive retains legacy missing marker, null interval and omitted optional snapshot fields", () => {
  const original = backup(),
    saved = original.drawings[0].items[0].settings.study;
  delete saved.disjointGeometry;
  delete saved.pattern.sourceTimeframe;
  saved.pattern.sourceIntervalMs = null;
  delete saved.pattern.bars[0].confirmed;
  delete saved.pattern.bars[0].closesAt;
  assert.deepEqual(sanitizeDriveBackup(original), original);
  assert.equal(
    sanitizeDriveBackup(original).drawings[0].items[0].settings.study.disjointGeometry,
    undefined
  );
});

test("model rejects unknown study metadata and Drive removes it at every nested snapshot boundary", () => {
  const original = backup(),
    saved = original.drawings[0].items[0].settings.study;
  saved.unknown = { token: "study-secret" };
  saved.token = "study-token";
  saved.pattern.authorization = "pattern-secret";
  saved.pattern.anchors[0].credential = "anchor-secret";
  saved.pattern.bars[0].apiToken = "bar-secret";
  saved.pattern.bars[0].unknown = { nested: true };
  assert.equal(isDrawingStudySettings(saved), false);
  const sanitized = sanitizeDriveBackup(original);
  assert.deepEqual(sanitized, backup());
  assert.doesNotMatch(
    JSON.stringify(sanitized),
    /secret|study-token|credential|authorization|apiToken|unknown/
  );
});

test("known malformed study and historical snapshot fields fail after strict Drive projection", () => {
  for (const patch of [
    (saved) => (saved.disjointGeometry = "unknown"),
    (saved) => (saved.source = "token"),
    (saved) => (saved.profileRows = 1),
    (saved) => (saved.quantity = -1),
    (saved) => (saved.waveDegree = 15),
    (saved) => (saved.pattern.version = 2),
    (saved) => (saved.pattern.sourceFrom = 0),
    (saved) => (saved.pattern.bars[0].volume = -1),
    (saved) => (saved.pattern.bars[0].high = 1),
    (saved) => (saved.pattern.bars[0].closesAt = 0)
  ]) {
    const original = backup();
    patch(original.drawings[0].items[0].settings.study);
    assert.throws(() => sanitizeDriveBackup(original), invalid);
  }
});
