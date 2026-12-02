import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const { demonstrationOpacity, demonstrationPoint, startChartDemonstration } = sourceLoader()(
  "screens/terminal/chart-demonstration.ts"
);
const { demonstrationAnchor, projectDemonstrationStroke } = sourceLoader()(
  "model/demonstration-stroke.ts"
);

test("a demonstration mark holds for two seconds and fades within the third", () => {
  assert.deepEqual(
    [0, 1999, 2000, 2250, 2500, 2750, 3000, 60_000].map((time) =>
      demonstrationOpacity(time, false)
    ),
    [1, 1, 1, 0.75, 0.5, 0.25, 0, 0]
  );
});

test("reduced motion keeps a static mark until dismissal", () => {
  assert.deepEqual(
    [0, 2000, 2500, 2999, 3000, 60_000].map((time) => demonstrationOpacity(time, true)),
    [1, 1, 1, 1, 0, 0]
  );
});

test("only valid coordinates inside the price plot can create marks", () => {
  const plot = { left: 240, top: 350, width: 160, height: 90 };
  assert.deepEqual(demonstrationPoint(240, 350, plot), { x: 0, y: 0 });
  assert.deepEqual(demonstrationPoint(399.5, 439, plot), { x: 159.5, y: 89 });
  for (const [x, y] of [
    [239, 360],
    [279, 349],
    [400, 385],
    [255, 440],
    [NaN, 374],
    [245, Infinity]
  ])
    assert.equal(demonstrationPoint(x, y, plot), null);
});

test("stroke anchors preserve time and price across different pan and scale projections", () => {
  const project = ({ timestamp, value }) => ({ x: (timestamp - 1000) / 10, y: 200 - value * 2 });
  const unproject = (x, y) => ({ timestamp: 1000 + x * 10, value: (200 - y) / 2 });
  const points = [
    demonstrationAnchor({ x: 40, y: 60 }, unproject),
    demonstrationAnchor({ x: 80, y: 100 }, unproject)
  ];
  assert.deepEqual(points, [
    { timestamp: 1400, value: 70 },
    { timestamp: 1800, value: 50 }
  ]);
  assert.deepEqual(projectDemonstrationStroke(points, project), [
    [
      { x: 40, y: 60 },
      { x: 80, y: 100 }
    ]
  ]);
  assert.deepEqual(
    projectDemonstrationStroke(points, ({ timestamp, value }) => ({
      x: (timestamp - 1200) / 5,
      y: 300 - value * 3
    })),
    [
      [
        { x: 40, y: 90 },
        { x: 120, y: 150 }
      ]
    ]
  );
});

test("unavailable or non-finite projections create neither screen fallbacks nor gap bridges", () => {
  assert.equal(
    demonstrationAnchor({ x: NaN, y: 6 }, () => ({ timestamp: 10, value: 5 })),
    null
  );
  assert.equal(
    demonstrationAnchor({ x: 4, y: 6 }, () => null),
    null
  );
  assert.equal(
    demonstrationAnchor({ x: 4, y: 6 }, () => ({ timestamp: NaN, value: 5 })),
    null
  );
  assert.equal(
    demonstrationAnchor({ x: 4, y: 6 }, () => ({ timestamp: 10, value: Infinity })),
    null
  );
  const points = [1, 2, 3, 4, 5].map((timestamp) => ({ timestamp, value: 50 }));
  assert.deepEqual(
    projectDemonstrationStroke(points, ({ timestamp }) =>
      timestamp === 2 ? null : timestamp === 4 ? { x: Infinity, y: 2 } : { x: timestamp, y: 10 }
    ),
    [[{ x: 1, y: 10 }], [{ x: 3, y: 10 }], [{ x: 5, y: 10 }]]
  );
});

function demonstrationFixture() {
  const saved = new Map(
    ["Element", "Node", "Path2D", "ResizeObserver"].map((key) => [key, globalThis[key]])
  );
  class Hub {
    listeners = new Map();
    addEventListener(type, action, options) {
      const actions = this.listeners.get(type) ?? new Set();
      actions.add(action);
      this.listeners.set(type, actions);
      options?.signal?.addEventListener("abort", () => actions.delete(action), { once: true });
    }
    dispatch(type, values = {}) {
      const event = {
        target: chart,
        isPrimary: true,
        altKey: true,
        button: 0,
        buttons: 1,
        pointerId: 7,
        clientX: 140,
        clientY: 100,
        preventDefault() {
          this.prevented = true;
        },
        stopPropagation() {},
        ...values
      };
      for (const action of this.listeners.get(type) ?? []) action(event);
      return event;
    }
  }
  class Element extends Hub {
    closest() {
      return null;
    }
    contains(target) {
      return target === this;
    }
    getBoundingClientRect() {
      return { left: 100, top: 40, width: 300, height: 200 };
    }
  }
  const painted = [];
  globalThis.Element = Element;
  globalThis.Node = Element;
  globalThis.Path2D = class {
    points = [];
    moveTo(x, y) {
      this.points.push(["move", x, y]);
    }
    lineTo(x, y) {
      this.points.push(["line", x, y]);
    }
    arc(x, y) {
      this.points.push(["dot", x, y]);
    }
  };
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  const chart = new Element();
  const document = new Hub();
  const view = new Hub();
  const frames = new Map(),
    timers = new Map();
  let now = 0,
    id = 0,
    offset = 0,
    scale = 1,
    available = true,
    invertible = true;
  view.performance = { now: () => now };
  view.devicePixelRatio = 1;
  view.matchMedia = () => Object.assign(new Hub(), { matches: false });
  view.requestAnimationFrame = (action) => {
    frames.set(++id, action);
    return id;
  };
  view.cancelAnimationFrame = (key) => frames.delete(key);
  view.setTimeout = (action, delay) => {
    timers.set(++id, { action, at: now + delay });
    return id;
  };
  view.clearTimeout = (key) => timers.delete(key);
  document.defaultView = view;
  const host = Object.assign(new Element(), {
    ownerDocument: document,
    querySelector: () => null,
    setPointerCapture() {},
    hasPointerCapture: () => false,
    releasePointerCapture() {}
  });
  const context = {
    setTransform() {},
    clearRect() {},
    stroke: (path) => painted.push(path.points)
  };
  const overlay = {
    width: 0,
    height: 0,
    style: { removeProperty() {} },
    getContext: () => context
  };
  const projection = new EventTarget();
  const adapter = {
    plotSize: () => ({ width: 300, height: 200 }),
    pixelToPoint: (x, y) =>
      invertible ? { timestamp: x / scale + offset, value: y / scale } : null,
    pointToPixel: ({ timestamp, value }) =>
      available ? { x: (timestamp - offset) * scale, y: value * scale } : null
  };
  const stop = startChartDemonstration(overlay, host, chart, () => adapter, projection);
  return {
    document,
    projection,
    overlay,
    frames,
    timers,
    painted,
    camera(nextOffset, nextScale = 1) {
      offset = nextOffset;
      scale = nextScale;
    },
    availability(value) {
      available = value;
    },
    invertibility(value) {
      invertible = value;
    },
    frame(time) {
      now = time;
      const pending = [...frames.values()];
      frames.clear();
      for (const action of pending) action(now);
    },
    time(time) {
      now = time;
    },
    close() {
      stop();
      for (const [key, value] of saved) {
        if (value === undefined) delete globalThis[key];
        else globalThis[key] = value;
      }
    }
  };
}

test("native completed-paint events move a finished stroke during hold without idle polling", () => {
  const f = demonstrationFixture();
  try {
    assert.equal(f.document.dispatch("pointerdown").prevented, true);
    f.document.dispatch("pointermove", { clientX: 180, clientY: 120 });
    f.document.dispatch("pointerup", { clientX: 180, clientY: 120 });
    f.frame(20);
    assert.deepEqual(f.painted.at(-1), [
      ["move", 40, 60],
      ["line", 80, 80]
    ]);
    assert.equal(f.frames.size, 0, "holding does not poll the camera");
    assert.equal(f.timers.size, 1);
    f.camera(10);
    f.projection.dispatchEvent(new Event("change"));
    assert.deepEqual(f.painted.at(-1), [
      ["move", 30, 60],
      ["line", 70, 80]
    ]);
    assert.equal(f.frames.size, 0, "reprojection completes in the native paint frame");
    f.camera(10, 2);
    f.projection.dispatchEvent(new Event("change"));
    assert.deepEqual(f.painted.at(-1), [
      ["move", 60, 120],
      ["line", 140, 160]
    ]);
    const calls = f.painted.length;
    f.availability(false);
    f.projection.dispatchEvent(new Event("change"));
    assert.equal(
      f.painted.length,
      calls,
      "unprojectable strokes are cleared rather than fixed on screen"
    );
    f.availability(true);
    f.projection.dispatchEvent(new Event("change"));
    assert.deepEqual(f.painted.at(-1), [
      ["move", 60, 120],
      ["line", 140, 160]
    ]);
    f.time(3000);
    f.projection.dispatchEvent(new Event("change"));
    assert.equal(f.overlay.width, 0, "camera changes do not restart the disappearance timer");
    assert.equal(f.frames.size, 0);
    assert.equal(f.timers.size, 0);
  } finally {
    f.close();
  }
  assert.equal(f.frames.size, 0);
  assert.equal(f.timers.size, 0);
  assert.equal(f.overlay.width, 0);
});

test("a failed inverse projection leaves the initial gesture available to the chart", () => {
  const f = demonstrationFixture();
  try {
    f.invertibility(false);
    assert.equal(f.document.dispatch("pointerdown").prevented, undefined);
    assert.equal(f.frames.size, 0);
    assert.equal(f.timers.size, 0);
  } finally {
    f.close();
  }
});
