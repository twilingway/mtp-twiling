import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { studyLabelFont, studyLabelBounds, paintDrawingStudy } = load(
  "model/drawing-study-paint.ts"
);
const { isDrawingStudySettings } = load("model/drawing-study-validation.ts");
const style = {
  fontSize: 20,
  color: "#ffffff",
  width: 2,
  lineOpacity: 1,
  lineStyle: "solid",
  labels: true,
  textEnabled: false,
  fill: false,
  opacity: 0.2,
  study: { labelBold: true, labelItalic: true }
};

test("study label typography is inherited and explicitly overridden for measured multiline boxes", () => {
  const label = { point: { x: 100, y: 80 }, text: "III\nI", align: "center", vertical: "middle" };
  assert.deepEqual(studyLabelFont(label, style), { size: 20, bold: true, italic: true });
  const fonts = [];
  const bounds = studyLabelBounds(label, style, {
    measureText(text, font) {
      fonts.push(font);
      return text.length * font.size;
    }
  });
  assert.deepEqual(bounds, { left: 67, right: 133, top: 52, bottom: 108 });
  assert.equal(fonts.length, 2);
  assert.ok(fonts.every((font) => font.bold && font.italic && font.size === 20));
  assert.deepEqual(studyLabelFont({ ...label, fontSize: 12, bold: false, italic: false }, style), {
    size: 12,
    bold: false,
    italic: false
  });
});

test("circled wave labels render a real outline matching the expanded picking bounds", () => {
  const label = {
    point: { x: 100, y: 80 },
    text: "III",
    align: "center",
    vertical: "middle",
    fontSize: 12,
    bold: false,
    italic: false,
    decoration: "circle",
    circleDiameter: 24
  };
  const ellipses = [],
    texts = [];
  const context = {
    font: "",
    save() {},
    restore() {},
    setLineDash() {},
    beginPath() {},
    stroke() {},
    ellipse(...args) {
      ellipses.push(args);
    },
    measureText(text) {
      return { width: text.length * 6 };
    },
    fillText(text, x, y) {
      texts.push({ text, x, y, font: this.font });
    }
  };
  paintDrawingStudy(
    context,
    {
      strokes: [],
      fills: [],
      labels: [label],
      bounds: { left: 100, right: 100, top: 80, bottom: 80 }
    },
    style,
    400,
    200
  );
  const bounds = studyLabelBounds(label, style, { measureText: (text) => text.length * 6 });
  assert.equal(ellipses.length, 1);
  assert.deepEqual(ellipses[0], [
    (bounds.left + bounds.right) / 2,
    (bounds.top + bounds.bottom) / 2,
    12,
    12,
    0,
    0,
    Math.PI * 2
  ]);
  assert.ok(bounds.left <= 87.5 && bounds.right >= 112.5);
  assert.ok(bounds.top <= 67.5 && bounds.bottom >= 92.5);
  assert.equal(texts[0].text, "III");
  assert.match(texts[0].font, /^12px /);
  assert.doesNotMatch(texts[0].font, /bold|italic/);
});

test("wave and typography settings validate bounded degrees and safe fill colors", () => {
  for (let waveDegree = 0; waveDegree < 15; waveDegree++)
    assert.equal(
      isDrawingStudySettings({
        waveDegree,
        showWave: false,
        labelBold: true,
        labelItalic: false,
        fillColor: "#aBc123"
      }),
      true
    );
  for (const invalid of [
    { waveDegree: -1 },
    { waveDegree: 15 },
    { waveDegree: 1.5 },
    { waveDegree: Infinity },
    { showWave: "yes" },
    { labelBold: 1 },
    { labelItalic: null },
    { fillColor: "#fff" },
    { fillColor: "url(secret)" },
    { unknown: true }
  ])
    assert.equal(isDrawingStudySettings(invalid), false);
});
