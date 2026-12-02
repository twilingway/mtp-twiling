import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader({ "i18n/messages.ts": { t: (value) => value } });
const { isDrawingStudySettings } = load("model/drawing-study-validation.ts");
const { isDrawing } = load("model/backup-format.ts");
const { stripDrawingPattern, retainDrawingPattern } = load("model/drawing-study-template.ts");
const { createDrawingInput } = load("screens/terminal/chart-drawing-touch.ts");
const { channelConstruction } = load("model/drawing-channel-construction.ts");
const { sanitizeDriveBackup } = load("services/drive/backup.ts");
const { assertReadableDrivePayload } = load("services/drive/reader-guard.ts");
const point = (timestamp, value) => ({ timestamp, value });
const project = ({ timestamp, value }) => ({ x: timestamp, y: 400 - value });

test("Drive sanitizer and future reader retain opposed marker and unmarked legacy without conversion", () => {
  for (const study of [undefined, { disjointGeometry: "opposed" }]) {
    const drawing = {
      id: "channel",
      name: "disjointChannel",
      points: [point(50, 100), point(150, 140), point(80, 180)],
      ...(study && { settings: { study } })
    };
    const payload = {
      application: "personal-terminal",
      schemaVersion: 2,
      layout: {
        symbol: "SBER",
        timeframe: "1d",
        engine: "kline",
        chartSettings: { theme: "dark" }
      },
      watchlist: [],
      drawings: [{ symbol: "SBER", items: [drawing] }],
      images: [],
      views: []
    };
    const before = structuredClone(payload);
    for (const result of [sanitizeDriveBackup(payload), assertReadableDrivePayload(payload)]) {
      assert.equal(result.schemaVersion, 2);
      assert.deepEqual(result.drawings[0].items[0], drawing);
    }
    assert.deepEqual(payload, before);
  }
});

test("Disjoint optional geometry marker validates strictly and JSON/template round-trips", () => {
  assert.equal(isDrawingStudySettings({}), true);
  assert.equal(isDrawingStudySettings({ disjointGeometry: "opposed" }), true);
  for (const value of ["parallel", "legacy", "OPPOSED", null, undefined, {}, true])
    assert.equal(isDrawingStudySettings({ disjointGeometry: value }), false);
  const drawing = {
    id: "legacy",
    name: "disjointChannel",
    points: [point(50, 100), point(150, 140), point(80, 180)],
    settings: { study: { showMedian: true } }
  };
  assert.equal(isDrawing(drawing), true);
  assert.deepEqual(JSON.parse(JSON.stringify(drawing)), drawing);
  const opposed = {
    ...drawing,
    settings: { study: { showMedian: false, disjointGeometry: "opposed" } }
  };
  assert.equal(isDrawing(opposed), true);
  const settings = stripDrawingPattern(opposed.settings);
  assert.deepEqual(settings, { study: { showMedian: false } });
  assert.deepEqual(retainDrawingPattern(settings, opposed.settings), opposed.settings);
  assert.deepEqual(JSON.parse(JSON.stringify(opposed)), opposed);
  assert.notDeepEqual(
    channelConstruction(opposed, project).pixels,
    channelConstruction(drawing, project).pixels
  );
});

test("style template apply/reset preserves each object's geometry and cannot import opposed into legacy", () => {
  const original = {
    id: "disjoint",
    name: "disjointChannel",
    points: [point(50, 100), point(150, 140), point(80, 180)],
    settings: { color: "#123456", study: { disjointGeometry: "opposed" } }
  };
  const before = structuredClone(original);
  const opposedPixels = channelConstruction(original, project).pixels;
  for (const style of [{ color: "#abcdef" }, { study: { showMedian: false } }, original.settings]) {
    const next = { ...original, settings: retainDrawingPattern(style, original.settings) };
    assert.equal(next.settings.study.disjointGeometry, "opposed");
    assert.deepEqual(channelConstruction(next, project).pixels, opposedPixels);
  }
  const legacy = { ...original, settings: { color: "#123456" } };
  const next = { ...legacy, settings: retainDrawingPattern(original.settings, legacy.settings) };
  assert.equal(next.settings.study?.disjointGeometry, undefined);
  assert.deepEqual(
    channelConstruction(next, project).pixels,
    channelConstruction(legacy, project).pixels
  );
  assert.deepEqual(original, before);
});

test("new Disjoint preview and completed three-placement object force opposed after legacy template", () => {
  const template = { settings: { color: "#123456", study: { showMedian: false } } };
  const state = {
    activeTool: "disjointChannel",
    preferences: { chartSettings: { drawingTemplates: { "default:disjointChannel": template } } }
  };
  const created = [],
    previews = [];
  const input = createDrawingInput(
    {
      getSnapshot: () => state,
      setPreview: (value) => previews.push(value),
      addDrawing: (value) => created.push(value),
      notify: assert.fail
    },
    ({ x, y }) => point(x, y)
  );
  const event = { pointerId: 1, pointerType: "mouse", preventDefault() {}, stopPropagation() {} };
  input.down(event, { x: 50, y: 100 });
  assert.equal(previews.at(-1).settings.study.disjointGeometry, "opposed");
  assert.equal(created.length, 0);
  input.down(event, { x: 150, y: 140 });
  assert.equal(created.length, 0);
  input.down(event, { x: 80, y: 180 });
  assert.equal(created.length, 1);
  assert.equal(created[0].points.length, 3);
  assert.deepEqual(created[0].settings.study, { showMedian: false, disjointGeometry: "opposed" });
  assert.equal(created[0].settings.color, "#123456");
  assert.deepEqual(template, { settings: { color: "#123456", study: { showMedian: false } } });
});
