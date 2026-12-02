import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";
const load = sourceLoader({ "i18n/messages.ts": { t: (value) => value } });
const { drawingPointCount, validDrawingPointCount } = load("model/drawing-tool-policy.ts");
const { isDrawing, validateBackup } = load("model/backup-format.ts");
const { encodeDrawingClipboard, parseObjectClipboard, DrawingUndoHistory } = load(
  "model/drawing-editing.ts"
);
const { prepareDriveBackup, restoreDriveBackup } = load("services/drive/backup.ts");
const { assertReadableDrivePayload } = load("services/drive/reader-guard.ts");
const point = (timestamp, value) => ({ timestamp, value });
const item = (count) => ({
  id: "ellipse-compat",
  name: "ellipse",
  points: [point(50, 50), point(150, 100), point(100, 150)].slice(0, count)
});
const backup = (drawing) => ({
  application: "personal-terminal",
  schemaVersion: 1,
  drawings: [{ symbol: "SBER", items: [drawing] }],
  images: [],
  history: []
});

test("ellipse accepts bbox2 and oriented3 but still creates from exactly two clicks", () => {
  assert.equal(drawingPointCount("ellipse"), 2);
  for (let count = 0; count <= 5; count++)
    assert.equal(validDrawingPointCount("ellipse", count), count === 2 || count === 3);
  assert.equal(validDrawingPointCount("circle", 3), false);
});

test("both ellipse representations roundtrip through backup, Drive reader and clipboard", async () => {
  for (const count of [2, 3]) {
    const drawing = item(count);
    assert.equal(isDrawing(drawing), true);
    assert.deepEqual(validateBackup(backup(drawing)).drawings[0].items[0], drawing);
    const { payload } = await prepareDriveBackup(backup(drawing));
    const remote = assertReadableDrivePayload(JSON.parse(await payload.text()));
    assert.deepEqual(remote.drawings[0].items[0], drawing);
    assert.deepEqual((await restoreDriveBackup(payload, [])).drawings[0].items[0], drawing);
    assert.deepEqual(
      parseObjectClipboard(encodeDrawingClipboard(drawing, "fixture")).drawing.points,
      drawing.points
    );
  }
});

test("one undo restores the exact original legacy two-anchor ellipse after oriented editing", () => {
  const history = new DrawingUndoHistory(),
    scope = { owner: "owner", symbol: "SBER" };
  const before = { ...scope, drawings: [item(2)], images: [], selectedObject: "ellipse-compat" };
  assert.equal(history.record(before, { ...before, drawings: [item(3)] }), true);
  assert.deepEqual(history.undo(scope).drawings, before.drawings);
  assert.deepEqual(history.redo(scope).drawings, [item(3)]);
});
