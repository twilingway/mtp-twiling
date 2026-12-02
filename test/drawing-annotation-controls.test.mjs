import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { annotationDrawingEditControls: controls, editAnnotationDrawingControl: edit } = load(
  "model/drawing-annotation-controls.ts"
);
const { annotationDefaults, isDrawingAnnotationSettings } = load("model/drawing-annotation.ts");
const { drawingGeometry } = load("model/drawing-model.ts");
const { isDrawing, validateBackup } = load("model/backup-format.ts");
const { encodeDrawingClipboard, parseObjectClipboard, DrawingUndoHistory } = load(
  "model/drawing-editing.ts"
);
const { sanitizeDriveBackup } = load("services/drive/backup.ts");
const { paintAnnotation } = load("model/drawing-annotation-paint.ts");
const project = ({ timestamp: x, value: y }) => ({ x, y });
const inverse = (timestamp, value) => ({ timestamp, value });
const projection = { pointToPixel: project, pixelToPoint: inverse };
const item = (name, annotation = {}, settings = {}) => ({
  id: name,
  name,
  points: [
    { timestamp: 200, value: 250 },
    ...(["note", "priceNote", "callout"].includes(name) ? [{ timestamp: 420, value: 150 }] : [])
  ],
  settings: {
    ...annotationDefaults(name),
    ...settings,
    annotation: { ...annotationDefaults(name).annotation, ...annotation }
  }
});
const layout = (drawing, options = {}) =>
  drawingGeometry(drawing, project, 1000, 700, options).annotation;
const handles = (drawing, options = {}) =>
  controls({ drawing, project, width: 1000, height: 700, ...options });
const visible = (drawing) => handles(drawing).filter((control) => control.visible !== false);
const move = (original, control, dx, dy, extra = {}) =>
  edit({
    original,
    target: control.target,
    startPixel: control.pixel,
    currentPixel: { x: control.pixel.x + dx, y: control.pixel.y + dy },
    width: 1000,
    height: 700,
    snappedPoint: null,
    projection,
    ...extra
  });
const close = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);

test("annotation normal and conditional source counts use semantic targets without stored phantom points", () => {
  const expected = {
    emoji: 4,
    table: 4,
    signpost: 1,
    text: 0,
    note: 2,
    priceNote: 2,
    callout: 1,
    comment: 1,
    pin: 1,
    priceLabel: 1,
    flag: 1
  };
  for (const [name, count] of Object.entries(expected)) {
    const original = item(name),
      snapshot = structuredClone(original);
    assert.equal(visible(original).length, count, name);
    assert.deepEqual(original, snapshot);
    assert.equal(
      drawingGeometry(original, project, 1000, 700).points.length,
      original.points.length
    );
  }
  for (const name of ["text", "callout"]) {
    const original = item(name, { wrap: true, width: 180 });
    assert.equal(visible(original).length, name === "text" ? 1 : 2);
    assert.deepEqual(visible(original).at(-1).target, {
      kind: "derived",
      tool: name,
      role: "width"
    });
    close(visible(original).at(-1).pixel.x, layout(original).body.right);
  }
  for (const name of ["pin", "priceLabel", "flag"])
    assert.deepEqual(visible(item(name))[0].target, { kind: "body" });
});

test("emoji has four frame corners and invisible rotation zones; resize preserves center and clamps compatible size", () => {
  const original = item(
    "emoji",
    { rotation: 30 },
    { fontSize: 32, text: "😀", textColor: "#12ab34" }
  );
  const all = handles(original),
    corners = all.filter((control) => control.visible !== false);
  assert.equal(all.length, 8);
  assert.equal(all.filter((control) => control.visible === false).length, 4);
  assert.deepEqual(
    corners.map((control) => control.pixel),
    layout(original).outline
  );
  const corner = corners[0],
    center = layout(original).anchor;
  const doubled = move(original, corner, corner.pixel.x - center.x, corner.pixel.y - center.y);
  assert.equal(doubled.settings.fontSize, 64);
  assert.deepEqual(doubled.points, original.points);
  assert.deepEqual(doubled.settings.annotation, original.settings.annotation);
  assert.equal(doubled.settings.textColor, "#12ab34");
  assert.equal(
    move(original, corner, center.x - corner.pixel.x, center.y - corner.pixel.y).settings.fontSize,
    20
  );
  assert.equal(
    move(original, corner, (corner.pixel.x - center.x) * 50, (corner.pixel.y - center.y) * 50)
      .settings.fontSize,
    100
  );
  assert.equal(isDrawing(doubled), true);
  const old = item("emoji", {}, { fontSize: 5 });
  assert.equal(layout(old).font.size, 5);
  assert.strictEqual(move(old, visible(old)[0], 0, 0), old);
});

test("emoji rotation transforms frame and painted text consistently, normalizes degrees and leaves anchors and font unchanged", () => {
  const original = item("emoji", { rotation: 350 });
  const control = handles(original).find((control) => control.visible === false),
    center = layout(original).anchor;
  const vector = { x: control.pixel.x - center.x, y: control.pixel.y - center.y };
  const result = move(original, control, -vector.y - vector.x, vector.x - vector.y);
  close(result.settings.annotation.rotation, 80);
  assert.deepEqual(result.points, original.points);
  assert.equal(result.settings.fontSize, original.settings.fontSize);
  const calls = [];
  const ctx = new Proxy(
    {},
    { get: (target, key) => target[key] ?? ((...args) => calls.push([key, ...args])) }
  );
  paintAnnotation(ctx, layout(result), result);
  close(calls.find((call) => call[0] === "rotate")[1], (80 * Math.PI) / 180);
  assert.ok(
    calls.findIndex((call) => call[0] === "rotate") <
      calls.findIndex((call) => call[0] === "fillText")
  );
});

test("all table corners retain opposite corner, cell contents, styles and original snapshot", () => {
  const original = item(
    "table",
    {
      offsetX: 20,
      offsetY: 10,
      table: {
        cells: [
          ["a", "b"],
          ["c", "d"]
        ],
        columnWidths: [80, 120],
        rowHeights: [30, 40]
      }
    },
    { fontSize: 16 }
  );
  const before = layout(original).body,
    snapshot = structuredClone(original);
  for (const control of visible(original)) {
    const index = control.target.index;
    const result = move(original, control, 15, 10),
      after = layout(result).body;
    close(
      index === 0 || index === 3 ? after.right : after.left,
      index === 0 || index === 3 ? before.right : before.left
    );
    close(
      index === 0 || index === 1 ? after.bottom : after.top,
      index === 0 || index === 1 ? before.bottom : before.top
    );
    assert.deepEqual(result.settings.annotation.table, original.settings.annotation.table);
    assert.equal(result.settings.fontSize, 16);
    assert.equal(result.points.length, 1);
    assert.equal(isDrawing(result), true);
  }
  assert.deepEqual(original, snapshot);
  const topLeft = visible(original)[0];
  assert.equal(
    move(original, topLeft, 10, 10, { projection: { ...projection, pixelToPoint: () => null } }),
    null
  );
});

test("screen anchored table corner resize is pure and retains its opposite corner with unavailable quote projection", () => {
  const original = item("table", { screenAnchored: true, screenX: 0.4, screenY: 0.5 });
  const before = layout(original).body;
  const noProjection = { pointToPixel: () => null, pixelToPoint: () => null };
  const corner = handles(original, { project: () => null }).find(
    (control) => control.visible !== false
  );
  const result = move(original, corner, 25, 30, { projection: noProjection });
  const after = layout(result).body;
  close(after.right, before.right);
  close(after.bottom, before.bottom);
  assert.deepEqual(result.points, original.points);
  assert.equal(isDrawing(result), true);
});

test("table dividers retain invisible full-edge interaction and preserve total dimensions and cells", () => {
  const original = item("table", {
    table: {
      cells: [
        ["a", "b"],
        ["c", "d"]
      ],
      columnWidths: [80, 120],
      rowHeights: [30, 40]
    }
  });
  assert.equal(handles(original).filter((control) => control.visible === false).length, 2);
  for (const role of ["row", "column"]) {
    const control = handles(original).find((control) => control.target.role === role);
    assert.equal(control.visible, false);
    const body = layout(original).body;
    assert.deepEqual(
      control.hitSegment,
      role === "row"
        ? [
            { x: body.left, y: control.pixel.y },
            { x: body.right, y: control.pixel.y }
          ]
        : [
            { x: control.pixel.x, y: body.top },
            { x: control.pixel.x, y: body.bottom }
          ]
    );
    const result = move(original, control, 9, 7);
    assert.deepEqual(
      result.settings.annotation.table.cells,
      original.settings.annotation.table.cells
    );
    assert.equal(isDrawing(result), true);
    close(layout(result).body.right, layout(original).body.right);
    close(layout(result).body.bottom, layout(original).body.bottom);
    const legacy = {
      ...control,
      target: { kind: "annotation", legacyHandle: role === "row" ? 200 : 100 }
    };
    assert.deepEqual(move(original, legacy, 9, 7), result);
  }
});

test("maximum table uses one stable invisible segment per divider", () => {
  const original = item("table", {
    table: { cells: Array.from({ length: 20 }, () => Array.from({ length: 20 }, () => "")) }
  });
  const all = handles(original);
  assert.equal(all.length, 42);
  assert.equal(all.filter((control) => control.visible !== false).length, 4);
  assert.equal(all.filter((control) => control.hitSegment).length, 38);
  assert.equal(new Set(all.map((control) => control.id)).size, 42);
});

test("signpost height control keeps anchor x and horizontal label offset", () => {
  const original = item("signpost", { offsetX: 35, offsetY: -60 });
  const control = visible(original)[0];
  assert.equal(control.pixel.x, 200);
  assert.equal(control.pixel.y, 190);
  const result = move(original, control, 200, 15);
  assert.equal(result.settings.annotation.offsetX, 35);
  assert.equal(result.settings.annotation.offsetY, -45);
  assert.deepEqual(result.points, original.points);
});

test("wrapped text and callout width keep the old left bound and edit only compatible dimensions", () => {
  for (const name of ["text", "callout"])
    for (const textAlign of ["left", "center", "right"]) {
      const original = item(name, { wrap: true, width: 180 }, { textAlign });
      const control = visible(original).at(-1),
        before = layout(original).body;
      const result = move(original, control, 30, 80),
        after = layout(result).body;
      close(after.left, before.left);
      close(after.right, before.right + 30);
      close(after.top, before.top);
      assert.equal(result.points.length, original.points.length);
      assert.equal(isDrawing(result), true);
    }
  const callout = item("callout", { wrap: true, width: 180 });
  assert.equal(
    move(callout, visible(callout).at(-1), 30, 0, {
      projection: { ...projection, pixelToPoint: () => null }
    }),
    null
  );
});

test("rotation strict guard and roundtrip preserve backup, Drive, clipboard and undo with old omitted default intact", () => {
  for (const rotation of [0, -360, 360, 82.5, undefined])
    assert.equal(isDrawingAnnotationSettings({ rotation }), true);
  for (const rotation of [NaN, Infinity, "30", 360.1, -361, null])
    assert.equal(isDrawingAnnotationSettings({ rotation }), false);
  assert.equal(isDrawingAnnotationSettings({ rotation: 20, unknown: true }), false);
  assert.equal(
    isDrawingAnnotationSettings(
      Object.defineProperty({}, "rotation", {
        enumerable: true,
        get() {
          assert.fail("rotation getter executed");
        }
      })
    ),
    false
  );
  const original = item("emoji", { rotation: 42 });
  const portable = {
    application: "personal-terminal",
    schemaVersion: 2,
    drawings: [{ symbol: "GAZP", items: [original] }],
    images: []
  };
  assert.deepEqual(validateBackup(portable).drawings[0].items[0], original);
  assert.deepEqual(
    validateBackup(JSON.parse(JSON.stringify(portable))).drawings[0].items[0],
    original
  );
  assert.deepEqual(sanitizeDriveBackup(portable).drawings[0].items[0], original);
  assert.deepEqual(
    parseObjectClipboard(encodeDrawingClipboard(original, "local")).drawing,
    original
  );
  const history = new DrawingUndoHistory(),
    before = {
      owner: "local",
      symbol: "GAZP",
      drawings: [original],
      images: [],
      selectedObject: original.id
    };
  history.record(before, { ...before, drawings: [item("emoji", { rotation: 90 })] });
  assert.equal(history.undo(before).drawings[0].settings.annotation.rotation, 42);
  const legacy = item("emoji");
  assert.equal(legacy.settings.annotation.rotation, undefined);
  assert.equal(layout(legacy).outline[0].x, 181);
  assert.equal(legacy.settings.annotation.rotation, undefined);
});

test("orthogonal or clamped control movement does not introduce default settings or history changes", () => {
  for (const name of ["text", "callout", "signpost"]) {
    const original = item(name, { wrap: true, width: 180 });
    const control = visible(original).at(-1);
    assert.strictEqual(
      move(original, control, name === "signpost" ? 20 : 0, name === "signpost" ? 0 : 20),
      original
    );
  }
  const original = item("emoji");
  const control = handles(original).find((control) => control.visible === false),
    center = layout(original).anchor;
  assert.strictEqual(
    move(original, control, control.pixel.x - center.x, control.pixel.y - center.y),
    original
  );
});

test("returning a constrained control to its original parameter restores the exact original after an excursion", () => {
  for (const name of ["text", "callout", "signpost"]) {
    const original = item(name, { wrap: true, width: name === "callout" ? 50 : 180 });
    if (name === "signpost") delete original.settings.annotation.offsetY;
    const snapshot = structuredClone(original),
      control = visible(original).at(-1);
    const shifted = move(
      original,
      control,
      name === "signpost" ? 0 : 20,
      name === "signpost" ? 20 : 0
    );
    assert.notDeepEqual(shifted, original);
    // The pointer returns on the constrained axis while remaining displaced on the other axis.
    assert.strictEqual(
      move(original, control, name === "signpost" ? 70 : 0, name === "signpost" ? 0 : 70),
      original
    );
    assert.deepEqual(original, snapshot);
  }
  const table = item("table");
  for (const role of ["row", "column"]) {
    const control = handles(table).find((control) => control.target.role === role);
    assert.notDeepEqual(
      move(table, control, role === "row" ? 0 : 10, role === "row" ? 10 : 0),
      table
    );
    assert.strictEqual(
      move(table, control, role === "row" ? 70 : 0, role === "row" ? 0 : 70),
      table
    );
  }
});

test("legacy dimensions and omitted emoji settings remain unchanged on semantically equal gestures", () => {
  const legacyEmoji = item("emoji", {}, { fontSize: 5 });
  const size = visible(legacyEmoji)[0],
    center = layout(legacyEmoji).anchor;
  const vector = { x: size.pixel.x - center.x, y: size.pixel.y - center.y };
  assert.strictEqual(
    move(legacyEmoji, size, -vector.y - vector.x, vector.x - vector.y),
    legacyEmoji
  );
  assert.equal(legacyEmoji.settings.annotation.rotation, undefined);
  const zeroAngleEmoji = item("emoji", { rotation: 360 });
  const rotation = handles(zeroAngleEmoji).find((control) => control.visible === false),
    anchor = layout(zeroAngleEmoji).anchor;
  assert.strictEqual(
    move(zeroAngleEmoji, rotation, rotation.pixel.x - anchor.x, rotation.pixel.y - anchor.y),
    zeroAngleEmoji
  );
  const undersized = item("table", { width: 24, height: 200 });
  const column = handles(undersized).find((control) => control.target.role === "column");
  assert.strictEqual(move(undersized, column, 0, 40), undersized);
  const bottomRight = visible(undersized)[2],
    resized = move(undersized, bottomRight, 0, 20);
  assert.equal(resized.settings.annotation.width, 24);
  assert.equal(layout(resized).body.right - layout(resized).body.left, 24);
  for (const name of ["text", "callout"]) {
    const maximum = item(name, { wrap: true, width: 1600 });
    assert.strictEqual(move(maximum, visible(maximum).at(-1), 50, 80), maximum);
  }
  const maximumTable = item("table", { width: 1600, height: 1200 });
  assert.strictEqual(move(maximumTable, visible(maximumTable)[2], 50, 80), maximumTable);
});

test("screen anchor and offset clamp no-ops return the original without adding default fields", () => {
  const anchored = item("note", { screenAnchored: true, screenX: 0, screenY: 0 });
  assert.strictEqual(move(anchored, visible(anchored)[0], -50, -80), anchored);
  assert.equal(anchored.settings.annotation.offsetX, undefined);
  const offset = item("priceNote", { screenAnchored: true, offsetX: 4000, offsetY: 4000 });
  assert.strictEqual(move(offset, visible(offset)[1], 50, 80), offset);
});

test("invalid inputs are atomic and wrong families delegate without writing synthetic anchors", () => {
  const original = item("emoji"),
    control = visible(original)[0];
  assert.equal(move(original, control, NaN, 0), null);
  assert.equal(
    move(original, control, 10, 0, {
      projection: { pointToPixel: () => null, pixelToPoint: inverse }
    }),
    null
  );
  assert.equal(
    move(
      original,
      { ...control, target: { kind: "derived", tool: "table", role: "corner", index: 0 } },
      10,
      0
    ),
    undefined
  );
  assert.equal(move(original, control, 10, 0, { width: 0 }), null);
});
