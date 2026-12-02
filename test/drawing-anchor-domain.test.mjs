import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { drawingAnchorDomain } = load("model/drawing-anchor-domain.ts");
const { channelConstruction } = load("model/drawing-channel-construction.ts");
const { channelDrawingEditControls } = load("model/drawing-channel-controls.ts");
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, `${a} != ${b}`);
const point = (timestamp, value) => ({ timestamp, value });

test("continuous anchor domain is a true inverse between trading bars and beyond them", () => {
  const candles = [
    { timestamp: Date.UTC(2026, 10, 27) },
    { timestamp: Date.UTC(2026, 10, 30) },
    { timestamp: Date.UTC(2026, 11, 1) }
  ];
  const domain = drawingAnchorDomain({ candles, intervalMs: 86400000 });
  const before = structuredClone(candles);
  for (const x of [-1.25, 0, 0.1, 0.5, 1, 1.5, 2, 2.8]) {
    const restored = domain.fromDomain({ x, y: 120 });
    near(domain.toDomain(restored).x, x);
    assert.equal(restored.value, 120);
  }
  assert.deepEqual(candles, before);
  assert.equal(domain.fromDomain({ x: Infinity, y: 120 }), null);
  assert.equal(domain.fromDomain({ x: 1, y: NaN }), null);
});

test("monthly continuous inverse preserves fractions inside and beyond unequal calendar months", () => {
  const candles = [0, 1, 2].map((month) => ({ timestamp: Date.UTC(2026, month, 1) }));
  const domain = drawingAnchorDomain({ candles, intervalMs: null });
  for (const x of [-2.4, -0.5, 0.25, 1.5, 2.5, 4.75]) {
    const restored = domain.fromDomain({ x, y: 100 });
    near(domain.toDomain(restored).x, x);
  }
});

test("channel midpoint uses logical endpoint positions and lies on the projected log stroke across weekend", () => {
  const candles = [27, 30, 31].map((day) => ({ timestamp: Date.UTC(2026, 10, day) }));
  const market = { candles, intervalMs: 86400000 },
    domain = drawingAnchorDomain(market);
  const project = (point) => ({
    x: 100 + 50 * domain.toDomain(point).x,
    y: 400 - Math.log(point.value) * 50
  });
  const drawing = {
    name: "parallelChannel",
    points: [
      point(candles[0].timestamp, 100),
      point(candles[2].timestamp, 200),
      point(candles[0].timestamp, 200)
    ]
  };
  const model = channelConstruction(drawing, project, market);
  const controls = channelDrawingEditControls({
    drawing,
    project,
    market,
    width: 800,
    height: 600
  });
  near(model.midpoints[1].x, 150);
  near(model.midpoints[1].y, (model.pixels[0].y + model.pixels[1].y) / 2);
  assert.notEqual(model.midpoints[1].y, project(point(candles[1].timestamp, 150)).y);
  assert.deepEqual(controls[5].pixel, model.midpoints[1]);
  assert.equal(controls[5].axisPoint, undefined);
});

test("without a supplied calendar the domain uses exact finite timestamps", () => {
  const domain = drawingAnchorDomain();
  const p = point(12345678.125, -20);
  assert.deepEqual(domain.fromDomain(domain.toDomain(p)), p);
  assert.equal(domain.fromDomain({ x: NaN, y: 10 }), null);
});
