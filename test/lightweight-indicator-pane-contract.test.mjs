import test from "node:test";
import assert from "node:assert/strict";
import { nativeFixture } from "./native-technical-fixture.mjs";
import { createSourceLoader } from "./technical-volume-registration-fixture.mjs";
import { canvas } from "./ta-render-lightweight-fixture.mjs";

const bars = Array.from({ length: 720 }, (_, index) => ({
  timestamp: Date.UTC(2025, 0, index + 1), open: 100 + index / 5,
  high: 102 + index / 5, low: 98 + index / 5,
  close: 100 + index / 5 + Math.sin(index / 4), volume: 1000 + index
}));

test("LW arbitrary indicator/volume coordinates roundtrip; stable bindings follow merged/reordered panes", () => {
  const f = nativeFixture("lightweight", [], { indicators: { volume: true } });
  const { createTechnicalIndicatorInstance: create } = f.load("model/technical-indicators/instances.ts");
  const { getTechnicalIndicatorDefinition: definition } = f.load("model/technical-indicators/definitions.ts");
  const atr = create("atr", "atr-owner", { pane: { kind: "pane", id: "atr" }, order: 0 });
  const rsi = create("rsi", "rsi-owner", { pane: { kind: "pane", id: "rsi" }, order: 1 });
  f.adapter.setData(bars, false);
  f.adapter.updateTechnicalIndicators([atr, rsi], []); f.ready();
  const binding = { kind: "indicator", instanceId: atr.id, outputId: definition("atr").outputs[0].id };
  const space = f.adapter.drawingSpace(binding), main = f.adapter.drawingSpace();
  assert.equal(space.key, "pane:atr");
  assert.ok(space.bounds.top > 0);
  assert.equal(f.adapter.plotSize().height, main.bounds.height);
  const series = f.activeSeries().find((item) => item.getPane().paneIndex() === 1);
  series.priceScale().setVisibleRange({ from: -30, to: 30 });
  for (const value of [-12.345, 0, 3.14159]) {
    const point = { timestamp: bars.at(-4).timestamp, value };
    const pixel = space.pointToPixel(point), inverse = space.pixelToPoint(pixel.x, pixel.y);
    assert.ok(inverse);
    assert.equal(inverse.timestamp, point.timestamp);
    assert.ok(Math.abs(inverse.value - value) < 1e-10);
  }
  assert.equal(f.adapter.pixelToPoint(100, space.bounds.top + 10), null);
  assert.equal(f.adapter.drawingSpaceAt(100, space.bounds.top + 10).key, space.key);
  assert.equal(space.pixelToPoint(100, 1), null);
  const volume = f.adapter.drawingSpace({ kind: "legacy-volume" });
  assert.equal(volume.key, "price");
  assert.equal(volume.binding.kind, "legacy-volume");
  const vp = { timestamp: bars.at(-4).timestamp, value: 150 }, projected = volume.pointToPixel(vp);
  assert.equal(volume.pixelToPoint(projected.x, projected.y).value, vp.value);
  f.adapter.updateTechnicalIndicators([{ ...atr, order: 2 }, rsi], []); f.ready();
  const reordered = f.adapter.drawingSpace(binding);
  assert.ok(reordered.generation > space.generation);
  assert.ok(reordered.bounds.top > space.bounds.top);
  f.adapter.updateTechnicalIndicators([{ ...atr, pane: rsi.pane }, rsi], []); f.ready();
  assert.equal(f.adapter.drawingSpace(binding).key, "pane:rsi");
  f.adapter.updateTechnicalIndicators([rsi], []); f.ready();
  assert.equal(f.adapter.drawingSpace(binding), null);
  f.adapter.updateTechnicalIndicators([atr, rsi], []); f.ready();
  assert.ok(f.adapter.drawingSpace(binding).generation > reordered.generation);
  f.adapter.destroy(); assert.equal(f.adapter.drawingSpace(binding), null);
});

test("LW numeric MTP has one native carrier for all MA outputs and follows source pane", () => {
  const f = nativeFixture("lightweight");
  const { createTechnicalIndicatorInstance: create } = f.load("model/technical-indicators/instances.ts");
  const mtp = create("mtp", "mtp-owner", {
    params: { source: "close", preset: "mtpAll" }, pane: { kind: "pane", id: "mtp" }
  });
  f.adapter.setData(bars, false);
  const before = f.activeSeries().length;
  f.adapter.updateTechnicalIndicators([mtp], []); f.ready();
  const owned = f.activeSeries().slice(before);
  assert.equal(owned.length, 1);
  assert.equal(owned[0].options().lineVisible, false);
  assert.equal(owned[0].options().lastValueVisible, false);
  assert.ok(f.adapter.getTechnicalIndicatorValues(bars.at(-1).timestamp).length >= 100);
  const binding = { kind: "indicator", instanceId: mtp.id, outputId: "sma-4" };
  assert.equal(f.adapter.drawingSpace(binding).key, "pane:mtp");
  f.adapter.updateTechnicalIndicators([{ ...mtp, pane: { kind: "overlay" } }], []); f.ready();
  assert.equal(f.activeSeries().length, before + 1);
  assert.equal(f.adapter.drawingSpace(binding).key, "price");
  f.adapter.updateTechnicalIndicators([], []); f.ready();
  assert.equal(f.activeSeries().length, before);
  assert.equal(f.adapter.drawingSpace(binding), null);
  f.adapter.destroy();
});

test("LW independent horizontal color resets, inherits opacity and removes stale null/hidden lines", () => {
  const load = createSourceLoader(), lines = [], removed = [];
  const owner = { createPriceLine(options) { lines.push(options); return options; },
    removePriceLine(line) { removed.push(line); } };
  const line = load("charts/lightweight-technical-price-line.js").lightweightTechnicalPriceLine(owner);
  const output = { values: [-4, 0], style: {
    color: "#112233", priceLineColor: "#abcdef", opacity: 0.4, visible: true, priceLine: true
  } };
  line.update(output);
  assert.equal(lines.at(-1).color, "rgba(171,205,239,0.4)");
  assert.equal(lines.at(-1).price, 0);
  assert.equal(lines.at(-1).axisLabelVisible, false);
  const { priceLineColor: _unused, ...style } = output.style;
  line.update({ ...output, style });
  assert.equal(lines.at(-1).color, "rgba(17,34,51,0.4)");
  assert.equal(removed.length, 1);
  line.update({ ...output, values: [-4, null] });
  assert.equal(removed.length, 2);
  line.update({ ...output, style: { ...output.style, visible: false } });
  assert.equal(lines.length, 2);
  line.update(output); line.dispose(); assert.equal(removed.length, 3);
});

test("LW every physical pane owns front/back paint and clips with fresh absolute projection", () => {
  const load = createSourceLoader(), paints = [], grids = [];
  const source = (key, output) => {
    const primitives = new Set();
    return { key, binding: key === "price" ? undefined : { kind: "indicator", instanceId: key, outputId: output },
      series: { attachPrimitive(p) { primitives.add(p); p.attached({ requestUpdate() {} }); },
        detachPrimitive(p) { primitives.delete(p); p.detached?.(); } }, primitives };
  };
  const main = source("price"), atr = source("pane:atr", "atr"), second = { ...atr,
    binding: { kind: "indicator", instanceId: "another", outputId: "value" } };
  let sources = [main, atr, second], offset = 0;
  const owner = load("charts/lightweight-drawing-layers.js").lightweightDrawingLayers(
    { paint(_ctx, _w, _h, project, layer, space) { paints.push([layer, space.key, project({})]); } },
    () => sources, (s) => ({ key: s.key, pointToPixel: () => ({ x: 20, y: (s.key === "price" ? 0 : 201) + offset }) }),
    { paintGrid() { grids.push(true); }, timeAxisPaneViews: () => [] });
  owner.refresh(); assert.equal(main.primitives.size, 1); assert.equal(atr.primitives.size, 1);
  function draw() {
    const c = canvas(2, 3);
    for (const s of [main, atr]) for (const p of s.primitives)
      for (const view of p.paneViews()) view.renderer().draw(c.target);
    assert.equal(c.commands.filter((item) => item[0] === "clip").length, 4);
  }
  draw();
  assert.deepEqual(paints.map((item) => item.slice(0, 2)), [
    ["back", "price"], ["front", "price"], ["back", "pane:atr"], ["front", "pane:atr"]
  ]);
  assert.equal(grids.length, 1);
  offset = 70; draw(); assert.equal(paints.at(-1)[2].y, 271);
  sources = [main]; owner.refresh(); assert.equal(atr.primitives.size, 0);
  owner.dispose(); assert.equal(main.primitives.size, 0);
});

test("LW bound axis labels use the selected owner and remain local to the physical pane", () => {
  const load = createSourceLoader();
  const binding = { kind: "indicator", instanceId: "macd", outputId: "value" };
  const labels = {
    prices: [
      { point: { timestamp: 1000, value: 100 }, text: "100", anchor: "always" },
      { binding, point: { timestamp: 1000, value: -7.5 }, text: "-7.50", anchor: "always" },
      { binding: { ...binding, instanceId: "missing" }, point: { timestamp: 1000, value: 9 }, text: "9", anchor: "always" }
    ], times: [], timeStyle: { fill: "#fff", textColor: "#000" }
  };
  const pane = { key: "pane:macd", bounds: { left: 0, top: 201, width: 300, height: 100 } };
  let shift = 0;
  const resolve = (target) => target.instanceId === "macd" ? {
    ...pane, pointToPixel: (point) => ({ x: 20, y: 201 + 50 + point.value + shift })
  } : null;
  const { lightweightBoundAxisFrame: frame } = load("charts/lightweight-bound-axis-labels.js");
  const { drawingPriceLabels } = load("charts/drawing-axis-labels.js");
  const result = drawingPriceLabels(frame(labels, pane, resolve, 11));
  assert.equal(result.length, 1); assert.equal(result[0].trueY, 42.5);
  assert.equal(result[0].text, "-7.50");
  shift = 10;
  assert.equal(drawingPriceLabels(frame(labels, pane, resolve, 11))[0].trueY, 52.5);
  assert.equal(drawingPriceLabels(frame(labels, { ...pane, key: "price" }, resolve, 11)).length, 0);
});
