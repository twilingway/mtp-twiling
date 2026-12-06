import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSourceLoader, candle } from "./technical-volume-registration-fixture.mjs";
import { recordingContext, klineFixture, output, compiled } from "./ta-render-kline-fixture.mjs";

const load = createSourceLoader();
const { drawTechnicalPlotStyle: paint, plotStyleUsesZero } = load(
  "charts/technical-plot-style-paint.js"
);
const { TECHNICAL_PLOT_STYLES: styles } = load("model/technical-indicators/display.js");
const { createTechnicalIndicatorInstance: create } = load(
  "model/technical-indicators/instances.js"
);
const { TechnicalRenderData } = load("charts/technical-render-data.js");
const { LightweightTechnicalPrimitive } = load("charts/lightweight-technical-primitives.js");
const { lastFinitePlotValue } = load("model/technical-indicators/last-finite-plot-value.js");
const source = [candle(10, 4, 10, 8, 0), candle(12, 4, 12, 10, 1), candle(14, 4, 14, 12, 2)];

function painted(style, values = [1, null, 3], spacing = 20) {
  const context = recordingContext();
  paint(
    context,
    style,
    { width: 2, opacity: 1, lineStyle: "solid" },
    0,
    values.length - 1,
    (index) =>
      values[index] === null ? null : { x: index * spacing, y: 100 - values[index] * 10 },
    () => "#ff0000",
    spacing,
    100
  );
  return context.calls;
}
test("each of the twelve plot styles preserves exact ATR values and user output options", () => {
  const data = new TechnicalRenderData();
  data.setData(source);
  const base = data.compile([create("atr", "atr", { params: { length: 1 } })]).outputs[0].values;
  assert.equal(styles.length, 12);
  for (const style of styles) {
    const instance = create("atr", "atr", {
      params: { length: 1 },
      styles: {
        value: { color: "#ff0000", width: 2, visible: true, plotStyle: style, priceLine: true }
      }
    });
    instance.display = { precision: 4, priceScaleLabels: true };
    const output = data.compile([instance]).outputs[0];
    assert.deepEqual(output.values, base, style);
    assert.equal(output.presentation.geometry.style, style);
    assert.equal(output.precision, 4);
    assert.equal(output.priceScaleLabels, true);
    assert.equal(output.style.priceLine, true);
    assert.ok(
      painted(style).some((call) => ["stroke", "fill", "fillRect"].includes(call[0])),
      style
    );
  }
});
test("connecting line crosses null slots while line-breaks leave the gap disconnected", () => {
  assert.ok(
    painted("line").some((call) => call[0] === "lineTo" && call[1] === 40 && call[2] === 70)
  );
  assert.equal(painted("line-breaks").filter((call) => call[0] === "stroke").length, 2);
  assert.equal(painted("step-line-breaks").filter((call) => call[0] === "stroke").length, 2);
});
test("horizontal segments stay horizontal and separate at every candle", () => {
  const calls = painted("horizontal-segments", [1, 2, 3]);
  const moves = calls.filter((call) => call[0] === "moveTo"),
    ends = calls.filter((call) => call[0] === "lineTo");
  assert.equal(moves.length, 3);
  assert.equal(ends.length, 3);
  moves.forEach((move, index) => {
    assert.equal(move[2], ends[index][2]);
    assert.ok(ends[index][1] - move[1] < 20);
  });
  assert.equal(calls.filter((call) => call[0] === "stroke").length, 3);
});
test("short adjacent bars retain continuous dashed and dotted paths and restart only at real gaps", () => {
  for (const style of ["line", "step-line", "line-breaks", "step-line-breaks"])
    for (const lineStyle of ["dashed", "dotted"])
      for (const spacing of [1, 2, 3]) {
        const ctx = recordingContext();
        paint(
          ctx,
          style,
          { width: 1, opacity: 1, lineStyle },
          0,
          39,
          (index) => ({ x: index * spacing, y: 50 }),
          () => "#ff0000",
          spacing,
          100
        );
        const strokes = ctx.calls.filter((call) => call[0] === "stroke"),
          starts = ctx.calls.filter((call) => call[0] === "moveTo");
        assert.equal(strokes.length, 1, `${style}/${lineStyle}/${spacing}`);
        assert.deepEqual(starts, [["moveTo", 0, 50]]);
        assert.deepEqual(
          ctx.calls.find((call) => call[0] === "setLineDash"),
          ["setLineDash", lineStyle === "dashed" ? [8, 5] : [2, 4]]
        );
        const gap = recordingContext();
        paint(
          gap,
          style,
          { width: 1, opacity: 1, lineStyle },
          0,
          39,
          (index) => (index === 20 ? null : { x: index * spacing, y: 50 }),
          () => "#ff0000",
          spacing,
          100
        );
        assert.equal(
          gap.calls.filter((call) => call[0] === "stroke").length,
          style.endsWith("breaks") ? 2 : 1,
          `${style}/${lineStyle}/gap`
        );
        if (style.endsWith("breaks"))
          assert.deepEqual(
            gap.calls.filter((call) => call[0] === "moveTo"),
            [
              ["moveTo", 0, 50],
              ["moveTo", 21 * spacing, 50]
            ]
          );
      }
});
test("dash phase follows actual path distance across color changes", () => {
  for (const style of ["line", "step-line"]) {
    const ctx = recordingContext();
    paint(
      ctx,
      style,
      { width: 1, opacity: 1, lineStyle: "dashed" },
      0,
      3,
      (index) => ({ x: index * 3, y: index * 4 }),
      (index) => (index < 2 ? "#ff0000" : "#00ff00"),
      3,
      100
    );
    const offsets = ctx.calls
      .filter((call) => call[0] === "set" && call[1] === "lineDashOffset")
      .map((call) => call[2]);
    assert.ok(offsets.includes(style === "line" ? -10 : -14), style);
    assert.equal(ctx.calls.filter((call) => call[0] === "stroke").length, 2);
    assert.equal(offsets.at(-1), 0);
  }
});

test("area and area-breaks use the selected opacity equally for fill and stroke", () => {
  for (const style of ["area", "area-breaks"])
    for (const opacity of [0.4, 0]) {
      const ctx = recordingContext();
      paint(
        ctx,
        style,
        { width: 1, opacity, lineStyle: "solid" },
        0,
        2,
        (index) => ({ x: index * 10, y: 50 - index }),
        () => "#ff0000",
        10,
        100
      );
      const fill = ctx.calls.find((call) => call[0] === "fill"),
        stroke = ctx.calls.find((call) => call[0] === "stroke"),
        expected = `rgba(255,0,0,${opacity})`;
      assert.equal(fill[1], expected, `${style}/${opacity}/fill`);
      assert.equal(stroke[1], expected, `${style}/${opacity}/stroke`);
    }
});
test("step diamonds, circle glyphs, histogram widths and area baseline differ meaningfully", () => {
  const step = painted("step-line", [1, 2]);
  assert.deepEqual(
    step.filter((call) => call[0] === "lineTo"),
    [
      ["lineTo", 20, 90],
      ["lineTo", 20, 80]
    ]
  );
  assert.equal(
    painted("step-line-diamonds", [1, 2]).filter((call) => call[0] === "fill").length,
    2
  );
  assert.equal(painted("circles", [1, 2]).filter((call) => call[0] === "ellipse").length, 2);
  assert.equal(painted("circles", [1, 2]).filter((call) => call[0] === "lineTo").length, 0);
  assert.equal(painted("histogram", [1, 2]).find((call) => call[0] === "fillRect")[3], 2);
  assert.equal(painted("columns", [1, 2]).find((call) => call[0] === "fillRect")[3], 16);
  assert.ok(painted("area", [1, 2]).some((call) => call[0] === "fill"));
  assert.equal(plotStyleUsesZero("area"), true);
  assert.equal(plotStyleUsesZero("area-breaks"), false);
});
test("KLine installed SDK paints all plot styles itself and includes zero only when required", async (t) => {
  const f = klineFixture();
  t.after(() => f.dispose());
  for (const style of styles) {
    const plot = output("atr", [1, null, 2, 3], { kind: "plot-style", style });
    plot.precision = 3;
    f.set(compiled([plot]));
    await f.ready();
    const owner = f.entries().find((entry) => !entry.name.includes("FILL_"));
    const params = f.params(owner);
    assert.equal(owner.draw(params), true, style);
    assert.equal(owner.precision, 3);
    assert.ok(
      params.ctx.calls.some((call) => ["stroke", "fill", "fillRect"].includes(call[0])),
      style
    );
    const base = owner.extendData.context.columnsBase;
    assert.equal(base !== null, plotStyleUsesZero(style), style);
  }
});

test("Lightweight primitive paints every style and never invents an all-null zero domain", () => {
  const chart = {
    timeScale: () => ({
      getVisibleRange: () => ({ from: 1, to: 4 }),
      timeToCoordinate: (time) => time * 10,
      options: () => ({ barSpacing: 10 })
    })
  };
  const series = { priceToCoordinate: (value) => 100 - value * 10 };
  const primitive = new LightweightTechnicalPrimitive(chart, series, () => true);
  primitive.attached({ requestUpdate() {} });
  for (const style of styles) {
    const plot = output("atr", [1, null, 2, 3], { kind: "plot-style", style });
    plot.timestamps = [1000, 2000, 3000, 4000];
    primitive.updatePlot(plot);
    const ctx = recordingContext();
    primitive
      .paneViews()[0]
      .renderer()
      .draw({
        useBitmapCoordinateSpace: (paint) =>
          paint({
            context: ctx,
            horizontalPixelRatio: 1,
            verticalPixelRatio: 1,
            bitmapSize: { width: 300, height: 200 }
          })
      });
    assert.ok(
      ctx.calls.some((call) => ["stroke", "fill", "fillRect"].includes(call[0])),
      style
    );
    assert.equal(primitive.autoscaleInfo() !== null, plotStyleUsesZero(style), style);
    primitive.updatePlot({ ...plot, values: [null, null, null, null] });
    assert.equal(primitive.autoscaleInfo(), null, style);
  }
  primitive.dispose();
});

test("last plotted decorations skip trailing nulls and preserve real zero without inventing one", () => {
  assert.equal(lastFinitePlotValue([1, 2, null, null]), 2);
  assert.equal(lastFinitePlotValue([1, 2, null, null], 0), 1);
  assert.equal(lastFinitePlotValue([1, 2, null, null], -1), undefined);
  assert.equal(lastFinitePlotValue([null, null]), undefined);
  assert.equal(lastFinitePlotValue([null, 0, null]), 0);
});

test("KLine axis labels use the nearest finite visible-right value and independent visibility flags", () => {
  const labelLoad = createSourceLoader(
    { klinecharts: { ActionType: {}, DomPosition: { YAxis: "yAxis" } } },
    (relative, file) =>
      (relative === "charts/kline-technical-labels.ts"
        ? "const requestAnimationFrame = (_callback: () => void): number => 1; const cancelAnimationFrame = (_id: number): void => {};\n"
        : "") + readFileSync(file, "utf8")
  );
  const { klineTechnicalLabels } = labelLoad("charts/kline-technical-labels.js");
  const children = [],
    axis = {
      clientHeight: 200,
      append(label) {
        label.parentElement = this;
        children.push(label);
      }
    },
    container = {
      ownerDocument: {
        createElement() {
          return {
            style: {},
            dataset: {},
            remove() {
              const i = children.indexOf(this);
              if (i >= 0) children.splice(i, 1);
              this.parentElement = null;
            }
          };
        }
      },
      addEventListener() {},
      removeEventListener() {}
    };
  let right = 4;
  const chart = {
      getVisibleRange: () => ({ from: 0, to: right, realFrom: 0, realTo: right }),
      getDom: () => axis,
      convertToPixel: ({ value }) => ({ y: 100 - value * 10 })
    },
    labels = klineTechnicalLabels(chart, container, () => true),
    plot = output("atr", [1, 2, null, null], { kind: "plot-style", style: "cross" });
  plot.priceScaleLabels = true;
  plot.precision = 2;
  plot.style.priceLine = true;
  labels.update([plot]);
  labels.refresh();
  assert.equal(children[0].textContent, "2.00");
  right = 1;
  labels.refresh();
  assert.equal(children[0].textContent, "1.00");
  plot.style.priceLine = false;
  labels.refresh();
  assert.equal(children[0].textContent, "1.00");
  plot.priceScaleLabels = false;
  labels.refresh();
  assert.equal(children.length, 0);
  plot.priceScaleLabels = true;
  right = 0;
  labels.refresh();
  assert.equal(children.length, 0);
  right = 4;
  plot.values = [null, null, null, null];
  labels.refresh();
  assert.equal(children.length, 0);
  plot.values = [null, 0, null, null];
  labels.refresh();
  assert.equal(children[0].textContent, "0.00");
  labels.dispose();
  assert.equal(children.length, 0);
});

test("KLine price lines use global last finite plot values through trailing nulls and history scroll", async (t) => {
  const f = klineFixture();
  t.after(() => f.dispose());
  const plot = output("atr", [1, 2, null, null], { kind: "plot-style", style: "cross" });
  plot.style.priceLine = true;
  plot.priceScaleLabels = true;
  const lineY = (params) =>
    params.ctx.calls.some(
      (call, index, calls) =>
        call[0] === "moveTo" &&
        call[1] === 0 &&
        call[2] === 80 &&
        calls[index + 1]?.[0] === "lineTo" &&
        calls[index + 1]?.[1] === 300 &&
        calls[index + 1]?.[2] === 80
    );
  f.set(compiled([plot]));
  await f.ready();
  const owner = f.entries().find((entry) => !entry.name.includes("FILL_"));
  const history = f.params(owner);
  history.visibleRange = { from: 0, to: 1, realFrom: 0, realTo: 1 };
  owner.draw(history);
  assert.ok(lineY(history));
  plot.priceScaleLabels = false;
  const noLabel = f.params(owner);
  owner.draw(noLabel);
  assert.ok(lineY(noLabel));
  plot.style.priceLine = false;
  const disabled = f.params(owner);
  owner.draw(disabled);
  assert.equal(lineY(disabled), false);
  plot.style.priceLine = true;
  plot.values = [null, null, null, null];
  const empty = f.params(owner);
  owner.draw(empty);
  assert.equal(lineY(empty), false);
  assert.equal(
    empty.ctx.calls.filter((call) => call[0] === "lineTo").length,
    0,
    "all-null plots cannot produce a fabricated zero price line"
  );
});
