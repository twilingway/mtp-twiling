import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const root = fileURLToPath(new URL("../src/", import.meta.url)),
  modules = new Map();
function load(relative) {
  const file = path.resolve(root, relative).replace(/\.js$/, ".ts");
  assert.ok(file.startsWith(root));
  if (modules.has(file)) return modules.get(file).exports;
  const module = { exports: {} };
  modules.set(file, module);
  const code = ts.transpileModule(
    relative.includes("generated/")
      ? 'export const BUILD_ID = "unit";'
      : readFileSync(file, "utf8"),
    {
      compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.CommonJS }
    }
  ).outputText;
  new vm.Script(`(function(require,module,exports){${code}\n})`).runInThisContext()(
    (specifier) => load(path.relative(root, path.resolve(path.dirname(file), specifier))),
    module,
    module.exports
  );
  return module.exports;
}
const { MtpModel, MTP_COMBINED_PERIODS } = load("model/mtp.js");
const { MtpEmergencyPreview } = load("model/mtp-worker-emergency.js");
const { MTP_EMERGENCY_SAMPLE_LIMIT } = load("model/mtp-emergency-geometry.js");
const { mtpPreviewComposition } = load("model/mtp-preview-composition.js");

function context() {
  return {
    paths: [],
    path: [],
    globalCompositeOperation: "source-over",
    filter: "none",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    shadowColor: "transparent",
    lineCap: "round",
    lineJoin: "round",
    miterLimit: 10,
    save() {},
    restore() {},
    setLineDash() {},
    rect() {},
    clip() {},
    beginPath() {
      this.path = [];
    },
    moveTo(x, y) {
      this.path.push(["move", x, y]);
    },
    lineTo(x, y) {
      this.path.push(["line", x, y]);
    },
    stroke() {
      this.paths.push({
        period: this.paths.length,
        points: this.path,
        color: this.strokeStyle,
        width: this.lineWidth,
        opacity: this.globalAlpha
      });
    }
  };
}
function fixture({ ratio = 1, from = 1001, to = 1600, periods = MTP_COMBINED_PERIODS } = {}) {
  const model = new MtpModel(),
    reads = { sma: 0, x: 0, y: 0 };
  model.reset(
    Array.from({ length: 20000 }, (_, i) => ({
      timestamp: i * 3600000,
      close: 100 + Math.sin(i / 13) * 5 + Math.sin(i / 2.7) * 0.6 + i / 5000
    })),
    periods
  );
  const sma = model.sma.bind(model);
  model.sma = (...args) => {
    reads.sma++;
    return sma(...args);
  };
  const ctx = context(),
    span = to - from;
  const frame = {
    model,
    scope: {
      context: ctx,
      horizontalPixelRatio: ratio,
      verticalPixelRatio: ratio,
      bitmapSize: { width: Math.round(1000 * ratio), height: Math.round(400 * ratio) }
    },
    from,
    to,
    mode: 0,
    uniformX: "lightweight",
    xFor(index) {
      reads.x++;
      return ((index - frame.from) * 1000) / span;
    },
    yFor(price) {
      reads.y++;
      return 200 - (price - 100) * 15;
    },
    paint() {
      assert.fail();
    }
  };
  return { frame, ctx, reads, preview: new MtpEmergencyPreview(() => 0) };
}
function assertQuality(frame, actual, tolerance = 0.25) {
  const expected = context();
  frame.model.draw(expected, frame.from, frame.to, frame.xFor, frame.yFor);
  assert.equal(actual.length, expected.paths.length);
  for (let line = 0; line < actual.length; line++) {
    const points = actual[line].points;
    let segment = 0;
    for (const [, x, y] of expected.paths[line].points) {
      while (segment + 1 < points.length - 1 && points[segment + 1][1] < x - 1e-8) segment++;
      const a = points[segment],
        b = points[segment + 1] ?? a;
      assert.ok(a && b, `missing line ${line}`);
      const projected = b[1] === a[1] ? a[2] : a[2] + ((b[2] - a[2]) * (x - a[1])) / (b[1] - a[1]);
      assert.ok(
        Math.abs(projected - y) * frame.scope.verticalPixelRatio <= tolerance + 1e-7,
        `line ${line}, x=${x}, physical error=${Math.abs(projected - y) * frame.scope.verticalPixelRatio}`
      );
    }
  }
}

function retainedContext() {
  const ctx = context(),
    stack = [];
  let dx = 0,
    dy = 0;
  ctx.save = () => stack.push([dx, dy]);
  ctx.restore = () => {
    [dx, dy] = stack.pop();
  };
  ctx.translate = (x, y) => {
    dx += x;
    dy += y;
  };
  const stroke = ctx.stroke;
  ctx.stroke = function (path) {
    if (!path) return stroke.call(this);
    this.paths.push({
      period: this.paths.length,
      points: path.points.map(([command, x, y]) => [command, x + dx, y + dy]),
      color: this.strokeStyle,
      width: this.lineWidth,
      opacity: this.globalAlpha
    });
  };
  return ctx;
}
class TestPath2D {
  points = [];
  moveTo(x, y) {
    this.points.push(["move", x, y]);
  }
  lineTo(x, y) {
    this.points.push(["line", x, y]);
  }
}

test("retained Path2D windows match imperative vertices, gaps, endpoints, styles and translation", () => {
  const original = globalThis.Path2D;
  try {
    for (const ratio of [1, 2.75]) {
      const fallback = fixture({ ratio }),
        retained = fixture({ ratio });
      const ctx = retainedContext();
      retained.frame.scope.context = ctx;
      for (const item of [fallback, retained]) {
        const sma = item.frame.model.sma.bind(item.frame.model);
        item.frame.model.sma = (index, period) => (index === 1321 ? null : sma(index, period));
      }
      const from = fallback.frame.from,
        span = fallback.frame.to - from;
      for (const delta of [0, 5, -5, 5, -5, 650, 0, 650, 0, 0.1, 0.2, 0.1]) {
        for (const item of [fallback, retained]) {
          item.frame.from = from + delta;
          item.frame.to = from + delta + span;
          item.frame.scope.context.paths = [];
        }
        globalThis.Path2D = undefined;
        assert.equal(fallback.preview.draw(fallback.frame), true);
        globalThis.Path2D = TestPath2D;
        assert.equal(retained.preview.draw(retained.frame), true);
        assert.deepEqual(ctx.paths, fallback.ctx.paths);
      }
      assert.ok(retained.preview.status().pathHits >= 4);
      assert.equal(fallback.preview.status().pathPreparations, 0);
    }
  } finally {
    globalThis.Path2D = original;
  }
});

test("Path2D cache retains exactly two native windows per geometry and no cold-strip full fan", () => {
  const original = globalThis.Path2D;
  try {
    globalThis.Path2D = TestPath2D;
    const { frame, preview, reads } = fixture();
    frame.scope.context = retainedContext();
    const from = frame.from,
      span = frame.to - from;
    const draw = (delta, clips) => {
      frame.from = from + delta;
      frame.to = frame.from + span;
      assert.equal(
        preview.draw(frame, () => true, clips),
        true
      );
    };
    draw(0);
    draw(5);
    draw(0);
    draw(5);
    assert.equal(preview.status().pathPreparations, 2);
    assert.equal(preview.status().pathHits, 2);
    const before = reads.sma;
    draw(-5);
    draw(5);
    draw(0);
    assert.equal(
      preview.status().pathPreparations,
      4,
      "third native window evicts the least recently used path window"
    );
    assert.equal(reads.sma, before, "Path2D preparation never recomputes MA values");
    draw(650);
    draw(0);
    draw(650);
    draw(0);
    assert.equal(preview.status().preparations, 2);
    assert.equal(preview.status().pathPreparations, 5);
    assert.equal(preview.status().pathHits, 6);
    const preparations = preview.status().pathPreparations;
    draw(3, [{ x: 0, y: 0, width: 1, height: 400 }]);
    assert.equal(
      preview.status().pathPreparations,
      preparations,
      "new narrow-strip view uses the existing pruned imperative painter"
    );
    draw(650, [{ x: 0, y: 0, width: 1, height: 400 }]);
    assert.equal(preview.status().pathHits, 7, "existing full path can reuse the outer clip");
    preview.cancel();
    draw(0);
    assert.equal(preview.status().pathPreparations, preparations + 1);
  } finally {
    globalThis.Path2D = original;
  }
});

test("151 native MA paths preserve their shape during fast reversals at DPR 1 and 2.75", () => {
  for (const ratio of [1, 2.75]) {
    const { frame, ctx, preview, reads } = fixture({ ratio });
    assert.equal(preview.draw(frame), true);
    assertQuality(frame, ctx.paths);
    assert.ok(
      preview.status().lastVertices > 151 * 27,
      "the former coarse budget cannot fit the shape"
    );
    const samples = preview.status().samples,
      first = frame.from,
      span = frame.to - frame.from;
    for (const delta of [5, -5, 12, -12, 0, 7, -7, 0]) {
      frame.from = first + delta;
      frame.to = frame.from + span;
      ctx.paths = [];
      const before = reads.sma;
      assert.equal(preview.draw(frame), true);
      assert.equal(reads.sma, before, "translation never rescans MA samples");
      assertQuality(frame, ctx.paths);
    }
    assert.equal(preview.status().samples, samples);
    assert.equal(preview.status().preparations, 1);
    assert.equal(preview.status().reuses, 8);
  }
});

test("sampling boundary 3000/3001 retains exact native phase and bounds input by visible sampling", () => {
  for (const to of [3999, 4000]) {
    const { frame, ctx, preview } = fixture({ from: 1001, to });
    assert.equal(preview.draw(frame), true);
    assertQuality(frame, ctx.paths);
    assert.ok(preview.status().lastSamples <= 151 * MTP_EMERGENCY_SAMPLE_LIMIT);
    const preparations = preview.status().preparations;
    frame.from++;
    frame.to++;
    ctx.paths = [];
    assert.equal(preview.draw(frame), true);
    assertQuality(frame, ctx.paths);
    assert.equal(
      preview.status().preparations,
      preparations + (to === 4000 ? 1 : 0),
      "a step-2 phase change must rebuild instead of translating a different native path"
    );
  }
});

test("two bounded prepared ranges retain both ends of a large rapid reversal", () => {
  const { frame, ctx, preview, reads } = fixture();
  const origin = frame.from,
    span = frame.to - frame.from;
  for (const delta of [0, 650]) {
    frame.from = origin + delta;
    frame.to = frame.from + span;
    assert.equal(preview.draw(frame), true);
  }
  assert.equal(preview.status().preparations, 2);
  const samples = preview.status().samples;
  for (const delta of [0, 650, 5, 645, -5, 655, 0, 650]) {
    frame.from = origin + delta;
    frame.to = frame.from + span;
    ctx.paths = [];
    const before = reads.sma;
    assert.equal(preview.draw(frame), true);
    assert.equal(reads.sma, before);
    assertQuality(frame, ctx.paths);
  }
  assert.equal(preview.status().samples, samples);
  assert.equal(preview.status().preparations, 2);
});

test("one-pixel strip emits only neighboring native geometry and no SMA rescan", () => {
  const { frame, preview, reads } = fixture({ ratio: 2.75 });
  assert.equal(preview.draw(frame), true);
  const whole = preview.status().lastVertices,
    before = reads.sma;
  assert.equal(
    preview.draw(frame, () => true, [{ x: 0, y: 0, width: 1 / 2.75, height: 400 }]),
    true
  );
  assert.equal(reads.sma, before);
  assert.ok(
    preview.status().lastVertices < whole / 4,
    "a tiny strip does not submit full-width paths to canvas"
  );
});

test("warmup, real endpoints and null gaps survive simplification without a bridge", () => {
  const { frame, ctx, preview } = fixture({ from: 0, to: 680, periods: [4, 640, 800] });
  const sma = frame.model.sma.bind(frame.model);
  frame.model.sma = (index, period) => (index >= 350 && index <= 355 ? null : sma(index, period));
  assert.equal(preview.draw(frame), true);
  assert.equal(ctx.paths.length, 2, "unwarmed period has no fabricated geometry");
  const first = ctx.paths[0].points;
  assert.ok(first.some(([command, x]) => command === "move" && x === frame.xFor(356)));
  assert.equal(first[0][1], frame.xFor(3));
  assert.equal(ctx.paths[1].points[0][1], frame.xFor(639));
  const rangeEnd = Math.ceil(frame.to) + 1;
  assert.equal(first.at(-1)[1], frame.xFor(rangeEnd));
});

test("model, styles, modes, DPR, scale and cancellation invalidate prepared paths", () => {
  for (const mutate of [
    (frame) => {
      frame.model.data.at(-1).close += 1;
      frame.model.update(frame.model.data);
    },
    (frame) => frame.model.reset(frame.model.data, frame.model.periods),
    (frame) => {
      frame.model.styles = { mtp160: { color: "red", width: 4, opacity: 0.3 } };
    },
    (frame) => {
      frame.mode = 2;
    },
    (frame) => {
      frame.scope.verticalPixelRatio = 2.75;
    },
    (frame) => {
      frame.yFor = (price) => 200 - price * 4;
    },
    (frame) => {
      frame.xFor = (index) => index * 3;
    }
  ]) {
    const { frame, preview } = fixture();
    assert.equal(preview.draw(frame), true);
    mutate(frame);
    assert.equal(preview.draw(frame), true);
    assert.equal(preview.status().preparations, 2);
  }
  const { frame, preview, ctx } = fixture();
  assert.equal(preview.draw(frame), true);
  preview.cancel();
  assert.equal(preview.draw(frame), true);
  assert.equal(preview.status().preparations, 2);
  const before = ctx.paths.length;
  frame.yFor = (price) => price * price;
  assert.equal(preview.draw(frame), false);
  assert.equal(ctx.paths.length, before, "non-affine projection never paints an obsolete path");
});

test("cancellation and metadata mutation during SDK probes cannot paint stale prepared geometry", () => {
  for (const cancel of [false, true]) {
    const { frame, preview, ctx } = fixture();
    assert.equal(preview.draw(frame), true);
    const count = ctx.paths.length,
      x = frame.xFor;
    frame.xFor = (index) => {
      if (cancel) preview.cancel();
      else frame.model.styles = { mtp160: { color: "red", width: 3, opacity: 0.3 } };
      return x(index);
    };
    assert.equal(preview.draw(frame), false);
    assert.equal(ctx.paths.length, count);
  }
});

test("pixel-aligned complementary clips cover the pane once at fractional DPR", () => {
  for (const ratio of [1, 2.75]) {
    const { frame } = fixture({ ratio });
    for (const safe of [
      { x: 1 / ratio, y: 0, width: 1000 - 1 / ratio, height: 400 },
      { x: 999.4, y: 0.3, width: 0.5, height: 399.5 },
      { x: 11.13, y: 7.61, width: 500.22, height: 301.11 }
    ]) {
      const { clip, uncovered } = mtpPreviewComposition(frame, safe);
      const rectangles = [clip, ...uncovered];
      for (const rect of rectangles)
        for (const coordinate of [rect.x, rect.y, rect.x + rect.width, rect.y + rect.height])
          assert.ok(Math.abs(coordinate * ratio - Math.round(coordinate * ratio)) < 1e-8);
      const area = rectangles.reduce((sum, rect) => sum + rect.width * rect.height, 0);
      assert.ok(Math.abs(area - 400000) < 1e-7);
      for (let i = 0; i < rectangles.length; i++)
        for (let j = i + 1; j < rectangles.length; j++) {
          const a = rectangles[i],
            b = rectangles[j];
          const overlap =
            Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
            Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
          assert.ok(overlap < 1e-8, "no double-alpha clip overlap");
        }
    }
  }
});
