import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader({ "i18n/messages.ts": { t: (value) => value } });
const { createDrawingSelection } = load("screens/terminal/chart-drawing-selection.ts");
const line = (id, from, to) => ({
  id,
  name: "segment",
  points: [from, to].map(([timestamp, value]) => ({ timestamp, value }))
});

function fixture() {
  const selected = [],
    boxes = [],
    captures = new Set();
  let scope = "scope",
    enabled = true,
    hit = false,
    closes = 0;
  const chart = {
    plotSize: () => ({ width: 400, height: 300 }),
    pointToPixel: ({ timestamp, value }) => ({ x: timestamp, y: value })
  };
  const element = {
    getBoundingClientRect: () => ({ left: 10, top: 20 }),
    setPointerCapture: (id) => captures.add(id),
    hasPointerCapture: (id) => captures.has(id),
    releasePointerCapture: (id) => captures.delete(id)
  };
  const input = createDrawingSelection({
    chart: () => chart,
    scope: () => scope,
    enabled: () => enabled,
    hit: () => hit,
    drawings: () => [line("crossing", [0, 100], [400, 100]), line("other", [300, 250], [390, 250])],
    show: (box) => boxes.push(box),
    select: (ids) => selected.push(ids),
    closeMenu: () => closes++
  });
  const event = (x, y, overrides = {}) => ({
    pointerId: 7,
    button: 0,
    buttons: 1,
    ctrlKey: true,
    isPrimary: true,
    clientX: x + 10,
    clientY: y + 20,
    target: null,
    currentTarget: element,
    preventDefault() {
      this.prevented = true;
    },
    stopPropagation() {
      this.stopped = true;
    },
    ...overrides
  });
  return {
    input,
    event,
    selected,
    boxes,
    chart,
    element,
    captures,
    setScope: (value) => {
      scope = value;
    },
    setEnabled: (value) => {
      enabled = value;
    },
    setHit: (value) => {
      hit = value;
    },
    closes: () => closes
  };
}

test("Ctrl empty drag captures first, clamps box and selects crossing geometry only on release", () => {
  const f = fixture(),
    down = f.event(50, 50);
  assert.equal(f.input.down(down), true);
  assert.equal(down.prevented, true);
  assert.equal(down.stopped, true);
  assert.ok(f.captures.has(7));
  assert.equal(f.closes(), 1);
  assert.equal(f.input.move(f.event(250, 150)), true);
  assert.deepEqual(f.boxes.at(-1), { left: 50, top: 50, right: 250, bottom: 150 });
  assert.deepEqual(f.selected, []);
  assert.equal(f.input.up(f.event(250, 150, { buttons: 0 })), true);
  assert.deepEqual(f.selected, [["crossing"]]);
  assert.equal(f.boxes.at(-1), null);
  assert.equal(f.captures.size, 0);
  assert.equal(f.input.active(), false);
  const click = f.event(250, 150, { detail: 1 });
  assert.equal(f.input.click(click), true);
  assert.equal(click.prevented, true);
});

test("plain pan, Ctrl object clone, right button, active tool and outside plot remain untouched", () => {
  const f = fixture();
  for (const event of [
    f.event(50, 50, { ctrlKey: false }),
    f.event(50, 50, { button: 2 }),
    f.event(-1, 50),
    f.event(401, 50),
    f.event(50, 301),
    f.event(50, 50, { altKey: true })
  ]) {
    assert.equal(f.input.down(event), false);
    assert.equal(event.prevented, undefined);
  }
  f.setHit(true);
  assert.equal(f.input.down(f.event(100, 100)), false, "existing hit must reach Ctrl-clone path");
  f.setHit(false);
  f.setEnabled(false);
  assert.equal(f.input.down(f.event(50, 50)), false);
  assert.equal(f.captures.size, 0);
  assert.deepEqual(f.selected, []);
});

test("cancel, missing left button and scope switch preserve previous selection and clear capture", () => {
  for (const mode of ["cancel", "buttons", "scope", "disabled"]) {
    const f = fixture();
    f.input.down(f.event(50, 50));
    f.input.move(f.event(250, 150));
    if (mode === "cancel") f.input.cancel({ pointerId: 7 });
    if (mode === "buttons") f.input.move(f.event(250, 150, { buttons: 0 }));
    if (mode === "scope") {
      f.setScope("new");
      f.input.up(f.event(250, 150));
    }
    if (mode === "disabled") {
      f.setEnabled(false);
      f.input.up(f.event(250, 150));
    }
    assert.deepEqual(f.selected, [], mode);
    assert.equal(f.input.active(), false, mode);
    assert.equal(f.captures.size, 0, mode);
    assert.equal(f.boxes.at(-1), null, mode);
  }
});

test("second pointers cannot finish a marquee, stationary Ctrl-click preserves selection", () => {
  const f = fixture();
  f.input.down(f.event(50, 50));
  assert.equal(f.input.up(f.event(250, 150, { pointerId: 8 })), true);
  assert.equal(f.input.cancel({ pointerId: 8 }), false);
  assert.equal(f.input.active(), true);
  f.input.up(f.event(51, 51));
  assert.deepEqual(f.selected, []);
  assert.equal(f.input.active(), false);
});

test("window capture Escape/blur cancel before shortcuts and fallback pointerup completes without capture", () => {
  const f = fixture(),
    handlers = new Map();
  const view = {
    addEventListener: (type, handler, capture = false) => handlers.set(type, { handler, capture }),
    removeEventListener: (type, handler) => {
      assert.equal(handlers.get(type).handler, handler);
      handlers.delete(type);
    }
  };
  const dispose = f.input.bind(view);
  f.input.down(f.event(50, 50));
  f.input.move(f.event(250, 150));
  assert.equal(handlers.get("keydown").capture, true);
  const escape = f.event(0, 0, { key: "Escape" });
  handlers.get("keydown").handler(escape);
  assert.equal(escape.stopped, true);
  assert.equal(f.input.active(), false);
  assert.deepEqual(f.selected, []);
  f.input.down(f.event(50, 50));
  handlers.get("blur").handler();
  assert.equal(f.input.active(), false);
  f.element.setPointerCapture = () => {
    throw new Error("unsupported");
  };
  assert.equal(f.input.down(f.event(50, 50)), true);
  handlers.get("pointerup").handler(f.event(250, 150, { currentTarget: view }));
  assert.deepEqual(f.selected, [["crossing"]]);
  dispose();
  assert.equal(handlers.size, 0);
});

test("shared drawing painter draws visible handles for all group ids in either engine closure", () => {
  const { paintDrawings } = load("model/drawing-paint.ts");
  const arcs = [];
  const context = new Proxy(
    { arc: (x, y, radius) => arcs.push({ x, y, radius }) },
    {
      get: (target, key) => target[key] ?? (() => {})
    }
  );
  const items = [
    line("one", [10, 20], [30, 40]),
    line("two", [50, 60], [70, 80]),
    line("other", [90, 100], [110, 120])
  ];
  paintDrawings(
    context,
    items,
    ({ timestamp, value }) => ({ x: timestamp, y: value }),
    400,
    300,
    null,
    5,
    { selectedIds: ["one", "two"] }
  );
  assert.deepEqual(arcs, [
    { x: 10, y: 20, radius: 5 },
    { x: 30, y: 40, radius: 5 },
    { x: 50, y: 60, radius: 5 },
    { x: 70, y: 80, radius: 5 }
  ]);
});
