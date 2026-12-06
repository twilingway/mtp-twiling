import test from "node:test";
import assert from "node:assert/strict";
import { sourceModules } from "./helpers/watchlist-sections.mjs";
import { nativeFixture } from "./native-technical-fixture.mjs";
import { klineFixture, output, compiled } from "./ta-render-kline-fixture.mjs";

test("KLine arbitrary signed pane coordinates roundtrip; stable binding follows merge and becomes unavailable", () => {
  const load = sourceModules({ klinecharts: { DomPosition: { Main: "main" } } });
  const { klineDrawingSpaces } = load("charts/kline-drawing-spaces.ts");
  const bars = [{ timestamp: 1000 }, { timestamp: 2000 }, { timestamp: 3000 }];
  const domains = new Map([
    ["candle_pane", { left: 10, top: 0, width: 400, height: 200, maximum: 100, factor: 2 }],
    ["technical:one", { left: 10, top: 201, width: 400, height: 100, maximum: 5, factor: 10 }],
    ["technical:two", { left: 10, top: 302, width: 400, height: 100, maximum: 20, factor: 2 }],
    ["volume_pane", { left: 10, top: 403, width: 400, height: 100, maximum: 1000, factor: 0.1 }]
  ]);
  let outputs = [
    {
      instanceId: "oscillator",
      outputId: "value",
      paneKey: "pane:one",
      style: { visible: true },
      values: [null, null],
      precision: 3
    }
  ];
  const chart = {
    getSize: (id) => domains.get(id),
    getDom: (id) =>
      domains.has(id)
        ? {
            getBoundingClientRect: () => ({
              ...domains.get(id),
              left: domains.get(id).left + 20,
              top: domains.get(id).top + 30
            })
          }
        : null,
    convertToPixel(points, { paneId, absolute }) {
      assert.equal(absolute, false);
      const domain = domains.get(paneId);
      return points.map((point) => ({
        x: point.dataIndex * 10 + 5,
        y: (domain.maximum - point.value) * domain.factor
      }));
    },
    convertFromPixel(points, { paneId, absolute }) {
      assert.equal(absolute, false);
      const domain = domains.get(paneId);
      return points.map((point) => ({
        dataIndex: Math.round((point.x - 5) / 10),
        value: domain.maximum - point.y / domain.factor
      }));
    }
  };
  const spaces = klineDrawingSpaces(
    chart,
    {
      timeframe: "1m",
      settings: {},
      indicators: { volume: true },
      container: { getBoundingClientRect: () => ({ left: 20, top: 30 }) }
    },
    () => bars,
    () => outputs,
    () => ({ precision: 2, minMove: 0.25 }),
    () => true
  );
  const binding = { kind: "indicator", instanceId: "oscillator", outputId: "value" };
  const initial = spaces.resolve(binding),
    point = { timestamp: 2000, value: -2.125 };
  assert.deepEqual(initial.bounds, { left: 10, top: 201, width: 400, height: 100 });
  assert.deepEqual(initial.pointToPixel(point), { x: 25, y: 272.25 });
  assert.deepEqual(initial.pixelToPoint(25, 272.25), point);
  assert.equal(initial.precision, 3);
  assert.equal(initial.minMove, 0.001);
  assert.equal(initial.pixelToPoint(25, 200), null);
  assert.equal(spaces.at(25, 272.25).binding.instanceId, "oscillator");
  assert.equal(spaces.resolve({ kind: "legacy-volume" }).key, "legacy:volume");
  const fraction = initial.pixelToPoint(30, 272.25, { continuousTime: true });
  assert.equal(fraction.timestamp, 2500);
  outputs = [{ ...outputs[0], paneKey: "pane:two" }];
  const moved = spaces.resolve(binding);
  assert.equal(moved.key, "pane:two");
  assert.notEqual(moved.generation, initial.generation);
  assert.deepEqual(moved.pixelToPoint(...Object.values(moved.pointToPixel(point))), point);
  outputs = [];
  assert.equal(spaces.resolve(binding), null);
  assert.equal(spaces.resolve({ ...binding, outputId: "missing" }), null);
  assert.equal(spaces.resolve().key, "price");
});

test("KLine back/front and native Y-scale repaint cover each pane and detach before reorder/removal", () => {
  const paints = [];
  const f = nativeFixture("kline", [], { paint: (...args) => paints.push(args) });
  const { createTechnicalIndicatorInstance: create } = f.load(
    "model/technical-indicators/instances.ts"
  );
  let instances = [create("rsi", "one"), create("rsi", "two")];
  const start = Date.UTC(2025, 0, 1);
  f.adapter.setData(
    Array.from({ length: 30 }, (_, i) => ({
      timestamp: start + i * 86400000,
      open: 100 + i,
      high: 102 + i,
      low: 99 + i,
      close: 101 + i,
      volume: i + 1
    }))
  );
  f.adapter.updateTechnicalIndicators(instances, []);
  f.ready();
  const keys = new Set(paints.filter((args) => args[4] === "front").map((args) => args[5]?.key));
  assert.ok(keys.has("price") && keys.has("pane:one") && keys.has("pane:two"));
  const drawing = f
    .activeIndicators()
    .find((entry) => entry.name === "DRAWINGS_PERSONAL" && entry.paneId === "technical:one");
  const commands = [];
  const ctx = new Proxy(
    {},
    {
      get:
        (_target, method) =>
        (...args) =>
          commands.push([method, ...args])
    }
  );
  drawing.draw({ ctx, indicator: drawing, bounding: { width: 935, height: 100 } });
  assert.equal(paints.at(-1)[4], "back");
  assert.equal(paints.at(-1)[5].key, "pane:one");
  assert.ok(commands.some(([method]) => method === "clip"));
  const projection = f
    .activeIndicators()
    .find(
      (entry) => entry.name === "FRONT_PROJECTION_PERSONAL" && entry.paneId === "technical:one"
    );
  const before = paints.length;
  projection.draw({ indicator: projection });
  assert.ok(paints.length > before, "subpane-only native draw repaints front immediately");
  instances = [
    { ...instances[1], order: 0 },
    { ...instances[0], order: 1 }
  ];
  f.adapter.updateTechnicalIndicators(instances, []);
  f.ready();
  assert.deepEqual(
    f.panes.filter((pane) => pane.id.startsWith("technical:")).map((pane) => pane.id),
    ["technical:two", "technical:one"]
  );
  f.adapter.updateTechnicalIndicators([], []);
  f.ready();
  assert.ok(
    !f.panes.some((pane) => pane.id.startsWith("technical:")),
    "decorators cannot retain orphan native panes"
  );
  f.adapter.destroy();
});

test("KLine MTP keeps151 descriptors with2 invisible native envelope figures and one batch member", async (t) => {
  const f = klineFixture();
  t.after(() => f.dispose());
  const { compileTechnicalMtpBatches } = f.load("charts/technical-mtp-batch.js");
  const outputs = Array.from({ length: 151 }, (_, index) => {
    const plot = output("mtp-one", [
      null,
      -index - 1,
      -index - 2,
      null,
      index + 1,
      index + 2,
      null,
      index + 3
    ]);
    return {
      ...plot,
      key: `mtp-one/sma-${index}`,
      outputId: `sma-${index}`,
      rasterBatchKey: "mtp-one"
    };
  });
  const mtpBatches = compileTechnicalMtpBatches(outputs);
  f.set({ ...compiled(outputs), mtpBatches });
  await f.ready();
  assert.equal(f.entries().length, 1);
  const owner = f.entries()[0];
  assert.equal(owner.figures.length, 2);
  assert.ok(owner.figures.every((figure) => figure.type === "mtp-ta-batch-envelope"));
  assert.equal(Object.keys(owner.result[1]).length, 2);
  assert.equal(owner.extendData.context.outputs.length, 151);
  assert.ok(f.range().from <= -152 && f.range().to >= 153);
  const params = f.params(owner);
  assert.equal(owner.draw(params), true);
  assert.ok(params.ctx.calls.filter(([name]) => name === "stroke").length >= 151);
  outputs.forEach((plot) => {
    plot.style.visible = false;
  });
  f.set({ ...compiled(outputs), mtpBatches: compileTechnicalMtpBatches(outputs) });
  await f.ready();
  assert.equal(f.entries()[0].visible, false);
  assert.ok(
    f.entries()[0].result.every((row) => Object.values(row).every((value) => value === undefined))
  );
});

test("KLine independent horizontal color inherits opacity and leaves plot color intact", async (t) => {
  const f = klineFixture();
  t.after(() => f.dispose());
  const plot = output("atr", [1, 2, 3, 4, 5, 6, 7, 8]);
  plot.style = {
    ...plot.style,
    color: "#112233",
    opacity: 0.4,
    priceLine: true,
    priceLineColor: "#ff0000"
  };
  f.set(compiled([plot]));
  await f.ready();
  const owner = f.entries()[0],
    params = f.params(owner);
  owner.draw(params);
  const strokes = params.ctx.calls.filter(([name]) => name === "stroke");
  assert.equal(strokes.at(-1)[1], "rgba(255,0,0,0.4)");
  assert.equal(owner.styles.lines[0].color, "rgba(17,34,51,0.4)");
});
