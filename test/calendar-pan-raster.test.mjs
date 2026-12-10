import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const { CalendarPanRaster } = sourceLoader()("charts/calendar-pan-raster.ts");
function fixture() {
  const canvases = [],
    blits = [],
    paints = [];
  const raster = new CalendarPanRaster(() => {
    const canvas = { width: 0, height: 0, getContext: () => ({ scale() {} }) };
    canvases.push(canvas);
    return canvas;
  });
  const context = { drawImage: (...args) => blits.push(args) };
  const frame = {
    width: 400,
    height: 28,
    ratio: 2.75,
    origin: -18000,
    spacing: 6.25,
    key: "revision:1"
  };
  const paint = (patch = {}, stretchHeight) =>
    raster.paint(
      context,
      { ...frame, ...patch },
      (_context, pad) => paints.push(pad),
      stretchHeight
    );
  return { raster, canvases, blits, paints, frame, paint };
}

test("fractional pan blits an overscan strip without repainting text or lines", () => {
  const f = fixture();
  assert.ok(f.paint());
  for (let index = 1; index <= 120; index++) assert.ok(f.paint({ origin: -18000 + index * 0.75 }));
  assert.equal(f.canvases.length, 1);
  assert.deepEqual(f.paints, [400]);
  assert.equal(f.canvases[0].width, 3300);
  assert.equal(f.canvases[0].height, 77);
  assert.equal(f.blits.length, 121);
  const last = f.blits.at(-1);
  assert.equal(last[1], 1100 - Math.round(90 * 2.75));
  assert.deepEqual(last.slice(2), [0, 1100, 77, 0, 0, 400, 28]);
});

test("refill, zoom, DPR, size and data invalidation rebuild and release old bitmaps", () => {
  for (const patch of [
    { origin: -18401 },
    { origin: -17599 },
    { spacing: 6.251 },
    { width: 401 },
    { height: 29 },
    { ratio: 2 },
    { key: "revision:2" }
  ]) {
    const f = fixture();
    f.paint();
    const old = f.canvases[0];
    f.paint(patch);
    assert.equal(f.paints.length, 2);
    assert.equal(old.width, 0);
    assert.equal(old.height, 0);
    f.raster.clear();
    assert.equal(f.canvases[1].width, 0);
  }
});

test("one physical pixel grid strip stretches through changing pane height without rebuilding", () => {
  const f = fixture();
  f.paint({ height: 1 / 2.75 }, 600);
  f.paint({ height: 1 / 2.75 }, 900);
  assert.equal(f.paints.length, 1);
  assert.equal(f.canvases[0].height, 1);
  assert.equal(f.blits.at(-1).at(-1), 900);
});

test("refill is debounced while pixels keep scrolling, then refreshes after idle or before exhaustion", () => {
  const jobs = [],
    canvases = [];
  let requests = 0,
    builds = 0;
  const raster = new CalendarPanRaster(
    () => {
      const canvas = { width: 0, height: 0, getContext: () => ({ scale() {} }) };
      canvases.push(canvas);
      return canvas;
    },
    () => requests++,
    (callback) => {
      const job = { callback, cancelled: false };
      jobs.push(job);
      return () => {
        job.cancelled = true;
      };
    }
  );
  const draws = [];
  const context = { drawImage: (...args) => draws.push(args) };
  const frame = { width: 400, height: 28, ratio: 1, origin: 0, spacing: 6, key: "" };
  const paint = (origin) => raster.paint(context, { ...frame, origin }, () => builds++);
  paint(0);
  paint(210);
  paint(230);
  assert.equal(builds, 1, "continuous pan shifts the existing bitmap");
  assert.equal(jobs[0].cancelled, true);
  assert.equal(draws.at(-1)[1], 170);
  jobs.at(-1).callback();
  assert.equal(requests, 1);
  paint(230);
  assert.equal(builds, 2, "trailing idle refresh prepares the new reserve");
  paint(440);
  const pending = jobs.at(-1);
  paint(503);
  assert.equal(builds, 3, "coverage exhaustion refreshes without waiting");
  assert.equal(pending.cancelled, true);
  paint(714);
  const disposed = jobs.at(-1);
  raster.clear();
  assert.equal(disposed.cancelled, true);
  assert.ok(canvases.every((canvas) => canvas.width === 0));
});

test("fractional DPR pads to bitmap pixels, preserves smoothing, and honors independent Y ratio", () => {
  const canvases = [],
    scales = [],
    draws = [];
  const raster = new CalendarPanRaster(() => {
    const canvas = { getContext: () => ({ scale: (...args) => scales.push(args) }) };
    canvases.push(canvas);
    return canvas;
  });
  const context = {
    imageSmoothingEnabled: true,
    drawImage(...args) {
      assert.equal(this.imageSmoothingEnabled, false);
      draws.push(args);
    }
  };
  const frame = {
    width: 325,
    height: 28,
    ratio: 2.75,
    verticalRatio: 2.5,
    origin: 0,
    spacing: 6,
    key: ""
  };
  raster.paint(context, frame, (_context, pad) => assert.ok(Math.abs(pad * 2.75 - 894) < 1e-10));
  raster.paint(context, { ...frame, origin: 0.75 }, () => assert.fail("pan should reuse raster"));
  assert.equal(context.imageSmoothingEnabled, true);
  assert.equal(canvases[0].width, 894 * 3);
  assert.equal(canvases[0].height, 70);
  assert.deepEqual(scales, [[2.75, 2.5]]);
  assert.equal(draws.at(-1)[1], 892);
  assert.equal(draws.at(-1)[4], 70);
});

test("axis text remains on its date coordinate as it crosses either viewport edge", () => {
  const { paintCalendarAxis } = sourceLoader()("charts/lightweight-calendar-grid.ts");
  const labels = [];
  const context = {
    save() {},
    restore() {},
    measureText() {
      assert.fail("panning must not remeasure/clamp labels");
    },
    fillText: (...args) => labels.push(args)
  };
  paintCalendarAxis(context, [], "1d", {
    from: 0,
    to: 1,
    width: 400,
    height: 28,
    color: "#fff",
    fontSize: 11,
    fontFamily: "sans-serif",
    coordinate: () => 0,
    display: {},
    ticks: [
      { coord: -1, text: "May", value: 1 },
      { coord: 401, text: "Jun", value: 2 }
    ]
  });
  assert.deepEqual(labels, [
    ["May", -1, 14],
    ["Jun", 401, 14]
  ]);
});

test("invalid geometry and unavailable canvas use direct painting fallback", () => {
  const f = fixture();
  for (const patch of [{ width: 0 }, { ratio: NaN }, { origin: Infinity }, { width: 32768 }])
    assert.equal(f.paint(patch), false);
  const missing = new CalendarPanRaster(() => null);
  assert.equal(
    missing.paint({}, f.frame, () => assert.fail("no raster context")),
    false
  );
  const noContext = new CalendarPanRaster(() => ({ getContext: () => null }));
  assert.equal(
    noContext.paint({}, f.frame, () => assert.fail("no raster context")),
    false
  );
});

test("LW binding reuses both prepared layers during pan and releases them on invalidation", () => {
  let textCalls = 0,
    strokes = 0,
    blits = 0,
    shift = 0;
  const canvases = [];
  const context = {
    save() {},
    restore() {},
    scale() {},
    setLineDash() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    fillText() {
      textCalls++;
    },
    stroke() {
      strokes++;
    },
    drawImage() {
      blits++;
    }
  };
  class Raster extends CalendarPanRaster {
    constructor() {
      super(() => {
        const canvas = { width: 0, height: 0, getContext: () => context };
        canvases.push(canvas);
        return canvas;
      });
    }
  }
  const load = sourceLoader({ "charts/calendar-pan-raster.ts": { CalendarPanRaster: Raster } });
  const data = Array.from({ length: 300 }, (_, index) => ({
    timestamp: Date.UTC(2025, 0, 1 + index)
  }));
  const chart = {
    timeScale: () => ({
      options: () => ({ barSpacing: 6 }),
      getVisibleLogicalRange: () => ({ from: 100 - shift / 6, to: 100 + 400 / 6 - shift / 6 }),
      logicalToCoordinate: (index) => (index - 100) * 6 + shift
    })
  };
  const binding = load("charts/lightweight-calendar.ts").lightweightCalendar(
    chart,
    {
      timeframe: "1d",
      settings: { grid: true },
      locale: "en",
      timeZone: "UTC"
    },
    () => data
  );
  const paint = () => {
    binding.paintGrid(context, 400, 600 + shift, 2.75);
    binding
      .timeAxisPaneViews()[0]
      .renderer()
      .draw({
        useBitmapCoordinateSpace: (draw) =>
          draw({
            context,
            horizontalPixelRatio: 2.75,
            verticalPixelRatio: 2.5,
            bitmapSize: { width: 1100, height: 70 }
          })
      });
  };
  paint();
  const initialText = textCalls;
  assert.ok(initialText > 0);
  assert.equal(strokes, 1);
  for (let index = 1; index <= 120; index++) {
    shift = index * 0.75;
    paint();
  }
  assert.equal(textCalls, initialText, "axis text must be painted only during strip preparation");
  assert.equal(strokes, 1, "grid strokes must be painted only during strip preparation");
  assert.equal(blits, 242);
  assert.equal(canvases.length, 2);
  binding.invalidate();
  assert.ok(canvases.every((canvas) => canvas.width === 0));
  paint();
  assert.equal(canvases.length, 4);
  binding.dispose();
  assert.ok(canvases.every((canvas) => canvas.width === 0));
  paint();
  assert.equal(canvases.length, 4);
});
