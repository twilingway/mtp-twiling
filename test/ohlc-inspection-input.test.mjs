import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const compiled = ts.transpileModule(
  readFileSync(
    new URL("../src/screens/terminal/ohlc-inspection-input.ts", import.meta.url),
    "utf8"
  ),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
).outputText;
const bars = [1000, 2000, 3000].map((timestamp) => ({
  timestamp,
  open: 100,
  high: 110,
  low: 90,
  close: 105,
  volume: 1
}));

// Render the real hook and model with deterministic React slots, timers and a chart boundary.
// DOM event propagation itself is covered separately in chart-touch-inspection.test.mjs.
function fixture(mode = "candle", onHold = false) {
  const slots = [],
    effects = [],
    timers = new Map(),
    frames = new Map();
  const nativeListeners = new Map(),
    windowListeners = new Map();
  const crosshairs = [],
    inspections = [],
    selected = [],
    published = [],
    sdk = [];
  let slot = 0,
    id = 0,
    now = 0,
    activations = 0;
  const same = (left, right) =>
    left?.length === right.length && right.every((x, i) => Object.is(x, left[i]));
  const react = {
    useMemo(run, deps) {
      const current = slot++;
      if (!slots[current] || !same(slots[current].deps, deps))
        slots[current] = { deps, value: run() };
      return slots[current].value;
    },
    useState(initial) {
      const current = slot++;
      if (!slots[current]) slots[current] = { value: initial };
      return [
        slots[current].value,
        (value) => {
          slots[current].value = typeof value === "function" ? value(slots[current].value) : value;
        }
      ];
    },
    useEffect(run, deps) {
      const current = slot++;
      if (slots[current] && same(slots[current].deps, deps)) return;
      const previous = slots[current];
      slots[current] = { deps };
      effects.push(() => {
        previous?.cleanup?.();
        slots[current].cleanup = run();
      });
    }
  };
  class NativeTouchEvent {
    constructor(type, options = {}) {
      this.type = type;
      Object.assign(
        this,
        { cancelable: true, touches: [], targetTouches: [], changedTouches: [] },
        options
      );
      this.stopped = false;
      this.defaultPrevented = false;
    }
    get isTrusted() {
      return false;
    }
    preventDefault() {
      this.defaultPrevented = true;
    }
    stopPropagation() {
      this.stopped = true;
    }
  }
  const dispatch = (event) => {
    nativeListeners.get(event.type)?.(event);
    if (!event.stopped) sdk.push(event);
    return !event.defaultPrevented;
  };
  const nativeTarget = {
    dispatchEvent: (event) => {
      event.target = nativeTarget;
      return dispatch(event);
    }
  };
  const touch = (identifier = 1, clientX = 100, clientY = 20) => ({
    identifier,
    clientX,
    clientY,
    target: nativeTarget
  });
  const native = (type, touches = [touch()], target = nativeTarget) => {
    const event = new NativeTouchEvent(type, {
      touches,
      targetTouches: touches,
      changedTouches: touches,
      target
    });
    dispatch(event);
    return event;
  };
  const body = {
    current: {
      ownerDocument: { defaultView: { TouchEvent: NativeTouchEvent } },
      addEventListener: (type, handler) => nativeListeners.set(type, handler),
      removeEventListener: (type) => nativeListeners.delete(type)
    }
  };
  const view = {
    setTimeout(run, delay) {
      timers.set(++id, { run, at: now + delay });
      return id;
    },
    clearTimeout: (timer) => timers.delete(timer),
    requestAnimationFrame(run) {
      frames.set(++id, run);
      return id;
    },
    cancelAnimationFrame: (frame) => frames.delete(frame),
    addEventListener: (type, handler) => windowListeners.set(type, handler),
    removeEventListener: (type) => windowListeners.delete(type)
  };
  const zoomListeners = new Set(),
    rulerListeners = new Set();
  let zoomed = false,
    measuring = false;
  const session = (listeners, armed) => ({
    subscribe(run) {
      listeners.add(run);
      return () => listeners.delete(run);
    },
    isArmed: armed,
    isActive: armed
  });
  const zoom = session(zoomListeners, () => zoomed);
  const ruler = session(rulerListeners, () => measuring);
  const state = {
    owner: "owner",
    activeTool: null,
    candles: bars,
    preferences: {
      symbol: "REAL",
      instrumentUid: "real-bars",
      timeframe: "1m",
      engine: "lightweight",
      chartSettings: { ohlcDisplay: mode, ohlcOnHold: onHold }
    }
  };
  const controller = {
    getSnapshot: () => state,
    chart: {
      pixelToPoint: (x, y) => ({ timestamp: Math.round(x / 100) * 1000, value: 500 - y }),
      pointToPixel: ({ timestamp, value }) => ({ x: timestamp / 10, y: 500 - value }),
      plotSize: () => ({ width: 400, height: 500 }),
      setLinkedCrosshair: (timestamp, value) => crosshairs.push({ timestamp, value }),
      setInspectionCrosshair: (point) => inspections.push(point)
    },
    setCrosshair: (bar) => selected.push(bar)
  };
  const modules = {
    react,
    "../../model/ohlc-inspection.js": load("model/ohlc-inspection.ts"),
    "../../model/ohlc-hit-test.js": load("model/ohlc-hit-test.ts"),
    "../../model/ohlc-legend.js": load("model/ohlc-legend.ts"),
    "./chart-range-zoom-input.js": { chartRangeZoomSession: () => zoom },
    "./chart-measurement-session.js": { chartMeasurement: () => ruler },
    "./workspace-sync-controller.js": {
      publishWorkspaceCrosshair: (_controller, timestamp) => published.push(timestamp)
    },
    "./chart-touch-inspection.js": load("screens/terminal/chart-touch-inspection.ts"),
    "./chart-control-target.js": { valueStripTarget: (target) => target instanceof Control && target.valueStrip === true }
  };
  const module = { exports: {} };
  class Control {
    closest() {
      return this;
    }
  }
  vm.runInThisContext(`(function(require,module,exports,window,Element){${compiled}\n})`)(
    (name) => {
      assert.ok(Object.hasOwn(modules, name), name);
      return modules[name];
    },
    module,
    module.exports,
    view,
    Control
  );
  const activate = () => activations++;
  let input;
  const render = () => {
    slot = 0;
    input = module.exports.useOhlcInspection(
      controller,
      state,
      (event) => ({ x: event.clientX, y: event.clientY }),
      ".control",
      body,
      activate
    );
    effects.splice(0).forEach((run) => run());
    return input;
  };
  render();
  const event = (x = 100, y = 20, patch = {}) => ({
    pointerId: 1,
    pointerType: "touch",
    isPrimary: true,
    button: 0,
    buttons: 1,
    clientX: x,
    clientY: y,
    timeStamp: now,
    target: null,
    ...patch
  });
  return {
    state,
    controller,
    crosshairs,
    inspections,
    selected,
    published,
    nativeListeners,
    native,
    touch,
    sdk,
    event,
    render,
    Control,
    input: () => input,
    activations: () => activations,
    down(value = event()) {
      input.track(value);
      input.down(value, false);
    },
    advance(delay) {
      now += delay;
      for (const [timer, task] of [...timers]) {
        if (task.at > now) continue;
        timers.delete(timer);
        task.run();
      }
      render();
    },
    flushFrames() {
      const pending = [...frames.values()];
      frames.clear();
      pending.forEach((run) => run());
      render();
    },
    blur: () => windowListeners.get("blur")(),
    zoom() {
      zoomed = true;
      zoomListeners.forEach((run) => run());
    },
    measure() {
      measuring = true;
      rulerListeners.forEach((run) => run());
    },
    dispose() {
      slots.forEach((value) => value.cleanup?.());
    }
  };
}

for (const mode of ["candle", "corner", "icon", "hidden"]) {
  test(`real touch hold selects bars anywhere in plot without changing OHLC display mode: ${mode}`, (t) => {
    const f = fixture(mode);
    t.after(() => f.dispose());
    f.down(); // y=20 is hundreds of pixels away from the candle's price range.
    f.advance(479);
    assert.equal(f.input().active(), false);
    assert.equal(f.selected.length, 0);
    f.advance(1);
    assert.equal(f.activations(), 1);
    assert.equal(f.input().owns(1), true);
    assert.equal(f.selected.at(-1), bars[0]);
    assert.deepEqual(f.crosshairs.at(-1), { timestamp: 1000, value: 480 });
    assert.equal(f.input().timestamp, mode === "candle" ? 1000 : null);
    assert.equal(f.state.preferences.chartSettings.ohlcDisplay, mode);
    f.input().move(f.event(200, 80), false);
    f.render();
    assert.equal(f.selected.at(-1), bars[1]);
    assert.deepEqual(f.crosshairs.at(-1), { timestamp: 2000, value: 420 });
    assert.equal(f.input().timestamp, mode === "candle" ? 2000 : null);
    f.input().move(f.event(200, 120), false);
    assert.deepEqual(
      f.crosshairs.at(-1),
      { timestamp: 2000, value: 380 },
      "same-bar vertical drag updates Y"
    );
    f.input().up(f.event(300, 160), false);
    f.flushFrames();
    assert.equal(f.input().active(), false);
    assert.equal(f.input().owns(1), false);
    assert.equal(f.selected.at(-1), bars[2]);
    assert.deepEqual(f.crosshairs.at(-1), { timestamp: 3000, value: 340 });
    assert.equal(f.published.at(-1), 3000);
    assert.equal(f.input().timestamp, mode === "candle" ? 3000 : null);
    f.input().clear();
    f.render();
    assert.equal(f.input().timestamp, null);
    assert.equal(f.selected.at(-1), null);
    assert.equal(f.crosshairs.at(-1).timestamp, null);
  });
}

test("pre-hold pan, off-plot points and controls never claim inspection", (t) => {
  const f = fixture();
  t.after(() => f.dispose());
  for (const pointer of [
    f.event(401),
    f.event(-1),
    f.event(100, 501),
    f.event(100, 20, { target: new f.Control() })
  ]) {
    f.down(pointer);
    f.advance(500);
    assert.equal(f.input().active(), false);
    assert.equal(f.activations(), 0);
  }
  f.down();
  f.input().move(f.event(120), false);
  f.advance(500);
  assert.equal(f.input().active(), false);
  assert.equal(f.activations(), 0, "ordinary drag cancels the hold before ownership");
});

test("second finger releases inspection before native pinch and cannot restart from the remaining finger", (t) => {
  const f = fixture();
  t.after(() => f.dispose());
  f.down();
  f.advance(480);
  f.input().track(f.event(200, 20, { pointerId: 2, isPrimary: false }));
  assert.equal(f.input().owns(1), false);
  assert.equal(f.selected.at(-1), null);
  f.input().move(f.event(200, 20), false);
  f.advance(500);
  assert.equal(f.input().active(), false);
  assert.equal(f.activations(), 1);
});

test("owned inspection crosses empty plot space, recovers a real bar and preserves pin after implicit capture loss", (t) => {
  const f = fixture();
  t.after(() => f.dispose());
  f.down();
  f.advance(480);
  f.input().move(f.event(400, 40), false);
  f.render();
  assert.equal(f.input().timestamp, null);
  assert.equal(f.selected.at(-1), null);
  assert.equal(f.input().owns(1), true, "empty future space retains gesture ownership");
  f.input().move(f.event(200, 80), false);
  assert.equal(f.render().timestamp, 2000);
  f.input().up(f.event(200, 80), false);
  f.input().cancel(f.event()); // Browser lostpointercapture follows implicit pointerup release.
  f.flushFrames();
  assert.equal(f.input().timestamp, 2000);
  f.input().leave();
  assert.equal(f.render().timestamp, 2000, "pinned selection survives pointer leave");
  f.down(f.event(200, 80));
  f.input().up(f.event(200, 80), false);
  assert.equal(f.render().timestamp, null, "a follow-up short tap dismisses the pin");
});

for (const reset of [
  "blur",
  "zoom",
  "measure",
  "cancel",
  "symbol",
  "timeframe",
  "engine",
  "owner",
  "activeTool",
  "dialog"
]) {
  test(`inspection and linked crosshair clear on ${reset}`, (t) => {
    const f = fixture();
    t.after(() => f.dispose());
    f.down();
    f.advance(480);
    if (reset === "cancel") f.input().cancel(f.event());
    else if (["blur", "zoom", "measure"].includes(reset)) f[reset]();
    else if (["symbol", "timeframe", "engine"].includes(reset))
      f.state.preferences[reset] = "OTHER";
    else f.state[reset] = "changed";
    f.render();
    assert.equal(f.input().active(), false);
    assert.equal(f.input().timestamp, null);
    assert.equal(f.selected.at(-1), null);
    assert.equal(f.crosshairs.at(-1).timestamp, null);
    f.advance(1000);
    assert.equal(f.input().active(), false, "stale hold callbacks cannot resurrect selection");
  });
}

test("scope switch before hold cancels stale timer and unregisters native capture on disposal", () => {
  const f = fixture();
  f.down();
  f.advance(479);
  f.state.preferences.timeframe = "5m";
  f.render();
  f.advance(1);
  assert.equal(f.activations(), 0);
  assert.equal(f.input().timestamp, null);
  assert.equal(f.nativeListeners.size, 4);
  f.dispose();
  assert.equal(f.nativeListeners.size, 0);
});

for (const cameraBlocked of [false, true]) {
  test(`pointer movement hands buffered native start to SDK pan with camera blocked=${cameraBlocked}`, (t) => {
    const f = fixture();
    t.after(() => f.dispose());
    f.down();
    const start = f.native("touchstart");
    assert.equal(start.stopped, true);
    assert.equal(start.defaultPrevented, false);
    f.input().move(f.event(103, 22), false);
    const slop = f.native("touchmove", [f.touch(1, 103, 22)]);
    assert.equal(slop.stopped, true);
    assert.equal(slop.defaultPrevented, false);
    f.input().move(f.event(130, 50), cameraBlocked);
    const pan = f.native("touchmove", [f.touch(1, 130, 50)]);
    assert.equal(pan.stopped, false);
    assert.deepEqual(
      f.sdk.map((event) => event.type),
      ["touchstart", "touchmove"]
    );
    assert.equal(f.sdk[0].touches[0].clientX, 100);
    f.advance(480);
    assert.equal(f.activations(), 0);
  });
}

test("several blocked pointer moves before the first native move preserve exactly one SDK start replay", (t) => {
  const f = fixture();
  t.after(() => f.dispose());
  f.down();
  f.native("touchstart");
  for (const x of [180, 190, 202]) f.input().move(f.event(x, 50), true);
  assert.equal(f.input().touchPress(), false);
  assert.equal(f.input().active(), false);
  assert.equal(f.sdk.length, 0, "pointer handoff waits for the first native move");
  const move = f.native("touchmove", [f.touch(1, 202, 50)]);
  assert.equal(move.stopped, false);
  assert.deepEqual(
    f.sdk.map((event) => event.type),
    ["touchstart", "touchmove"]
  );
  assert.equal(f.sdk[0].touches[0].clientX, 100, "replayed start retains the original pan origin");
  f.input().move(f.event(220, 50), true);
  f.native("touchmove", [f.touch(1, 220, 50)]);
  assert.equal(f.sdk.filter((event) => event.type === "touchstart").length, 1);
  f.advance(500);
  assert.equal(f.activations(), 0);
  assert.equal(f.input().timestamp, null);
  assert.equal(f.selected.length, 0, "a pan never publishes OHLC selection");
});

test("external cancel followed by repeated blocked moves cannot resurrect a discarded SDK start", (t) => {
  const f = fixture();
  t.after(() => f.dispose());
  f.down();
  f.native("touchstart");
  f.input().clear();
  for (const x of [180, 190, 202]) f.input().move(f.event(x, 50), true);
  f.native("touchmove", [f.touch(1, 202, 50)]);
  assert.deepEqual(
    f.sdk.map((event) => event.type),
    ["touchmove"]
  );
  f.advance(500);
  assert.equal(f.activations(), 0);
  assert.equal(f.input().timestamp, null);
});

test("hook buffers SDK long tap then hands held drag to pinch from current first-finger position", (t) => {
  const f = fixture();
  t.after(() => f.dispose());
  f.down();
  f.native("touchstart");
  f.advance(480);
  f.input().move(f.event(200, 80), false);
  const heldMove = f.native("touchmove", [f.touch(1, 200, 80)]);
  assert.equal(heldMove.defaultPrevented, true);
  assert.equal(f.sdk.length, 0, "SDK never armed its competing native long tap");
  const second = f.event(300, 120, { pointerId: 2, isPrimary: false });
  f.input().track(second);
  f.input().down(second, false);
  assert.equal(f.input().active(), false);
  const pinchStart = f.native("touchstart", [f.touch(1, 210, 85), f.touch(2, 300, 120)]);
  assert.equal(pinchStart.stopped, false);
  assert.deepEqual(
    f.sdk.map((event) => event.touches.length),
    [1, 2]
  );
  assert.equal(f.sdk[0].touches[0].clientX, 210);
  assert.equal(f.sdk[0].touches[0].clientY, 85);
  assert.equal(f.sdk[0].isTrusted, false);
  f.input().move(f.event(220, 90), false);
  assert.equal(f.native("touchmove", [f.touch(1, 220, 90), f.touch(2, 310, 120)]).stopped, false);
  f.advance(500);
  assert.equal(f.activations(), 1);
});

for (const reset of ["clear", "blur", "zoom", "measure", "symbol", "dialog", "contextMenu"]) {
  test(`external ${reset} discards buffered SDK start so later native movement cannot replay it`, (t) => {
    const f = fixture();
    t.after(() => f.dispose());
    f.down();
    f.native("touchstart");
    if (reset === "clear") f.input().clear();
    else if (["blur", "zoom", "measure"].includes(reset)) f[reset]();
    else if (reset === "symbol") f.state.preferences.symbol = "OTHER";
    else f.state[reset] = "changed";
    f.render();
    f.native("touchmove", [f.touch(1, 140, 50)]);
    assert.deepEqual(
      f.sdk.map((event) => event.type),
      ["touchmove"]
    );
    f.advance(500);
    assert.equal(f.activations(), 0);
  });
}

test("keyboard context after touch release bypasses delayed touch provenance", (t) => {
  const f = fixture();
  t.after(() => f.dispose());
  f.down();
  f.advance(480);
  f.input().up(f.event(), false);
  assert.equal(f.input().suppressContext({ timeStamp: 481 }), true);
  f.input().keyboardMenu();
  assert.equal(f.input().suppressContext({ timeStamp: 482 }), false);
});

for (const held of [false, true]) {
  for (const ending of ["lostcapture", "blocked-up"]) {
    test(`${ending} discards ${held ? "active" : "pending"} native hold without needing touchcancel`, (t) => {
      const f = fixture();
      t.after(() => f.dispose());
      f.down();
      f.native("touchstart");
      if (held) f.advance(480);
      if (ending === "lostcapture") f.input().cancel(f.event());
      else f.input().up(f.event(), true);
      assert.equal(f.input().active(), false);
      assert.equal(f.render().timestamp, null);
      const lateMove = f.native("touchmove", [f.touch(1, 140, 50)]);
      assert.equal(lateMove.stopped, false);
      assert.deepEqual(
        f.sdk.map((event) => event.type),
        ["touchmove"],
        "cancelled start cannot replay into SDK"
      );
      f.advance(500);
      assert.equal(f.activations(), held ? 1 : 0, "stale timer cannot resurrect cancellation");
    });
  }
}

test("release in blank space relinquishes touch crosshair before ordinary mouse hover", (t) => {
  const f = fixture();
  t.after(() => f.dispose());
  f.down();
  f.advance(480);
  f.input().move(f.event(400, 40), false);
  assert.equal(f.render().timestamp, null);
  assert.equal(
    f.input().active(),
    true,
    "blank space preserves held gesture ownership until release"
  );
  f.input().up(f.event(400, 40), false);
  f.flushFrames();
  assert.equal(f.input().active(), false);
  assert.equal(f.input().timestamp, null);
  const paintedBeforeHover = f.crosshairs.length;
  const publishedBeforeHover = f.published.length;
  f.input().move(f.event(100, 395, { pointerType: "mouse", buttons: 0 }), false);
  assert.equal(
    f.render().timestamp,
    1000,
    "ordinary mouse hit testing still opens the candle card"
  );
  assert.equal(
    f.crosshairs.length,
    paintedBeforeHover,
    "mouse hover must not repaint linked crosshair with the old touch Y"
  );
  assert.equal(
    f.published.length,
    publishedBeforeHover,
    "mouse hover must not synthesize workspace crosshair publication"
  );
});

test("mouse retains candle hit testing and direct hover only in candle display", (t) => {
  for (const mode of ["candle", "corner", "icon", "hidden"]) {
    const f = fixture(mode);
    t.after(() => f.dispose());
    const mouse = (y) => f.event(100, y, { pointerType: "mouse", buttons: 0 });
    f.input().move(mouse(20), false);
    assert.equal(f.render().timestamp, null, "mouse must still hit the candle geometry");
    f.input().move(mouse(395), false);
    assert.equal(f.render().timestamp, mode === "candle" ? 1000 : null);
    assert.equal(f.activations(), 0);
    assert.equal(f.crosshairs.length, 0, "mouse hover does not take linked crosshair ownership");
  }
});

for (const onHold of [false, true]) {
  for (const mode of ["candle", "corner", "icon", "hidden"]) {
    test(`future-space hold enters real bar columns without a new gesture: hold=${onHold}, mode=${mode}`, (t) => {
      const f = fixture(mode, onHold);
      t.after(() => f.dispose());
      f.down(f.event(400, 20));
      f.native("touchstart", [f.touch(1, 400, 20)]);
      f.advance(479);
      assert.equal(f.input().active(), false);
      f.advance(1);
      assert.equal(f.input().owns(1), true);
      assert.equal(f.activations(), 1);
      assert.deepEqual(f.inspections.at(-1), { x: 400, y: 20 });
      assert.equal(f.input().timestamp, null, "projected time never supplies a market card");
      assert.equal(f.selected.at(-1), null);
      assert.equal(f.published.at(-1), null, "future timestamps never reach workspace bar sync");
      assert.equal(f.crosshairs.length, 0, "future position uses its own renderer API");
      f.input().move(f.event(400, 80), false);
      assert.deepEqual(f.inspections.at(-1), { x: 400, y: 80 });
      assert.equal(f.native("touchmove", [f.touch(1, 400, 80)]).defaultPrevented, true);
      assert.equal(f.sdk.length, 0, "future hold never arms the SDK long tap or pan");
      for (const [x, y, timestamp, bar] of [
        [100, 20, 1000, bars[0]],
        [200, 450, 2000, bars[1]]
      ]) {
        f.input().move(f.event(x, y), false);
        assert.equal(f.render().timestamp, mode === "candle" ? timestamp : null);
        assert.equal(f.input().owns(1), true);
        assert.equal(f.selected.at(-1), bar);
        assert.deepEqual(f.crosshairs.at(-1), { timestamp, value: 500 - y });
        assert.equal(f.published.at(-1), timestamp);
      }
      f.input().up(f.event(300, 160), false);
      f.flushFrames();
      assert.equal(f.input().active(), false);
      assert.equal(f.input().timestamp, mode === "candle" ? 3000 : null);
      assert.equal(f.selected.at(-1), bars[2]);
      assert.equal(f.activations(), 1, "entering bar columns does not require another hold");
      f.input().leave();
      assert.equal(f.render().timestamp, mode === "candle" ? 3000 : null);
      f.input().clear();
      assert.equal(f.inspections.at(-1), null);
      assert.equal(f.crosshairs.at(-1).timestamp, null);
    });
  }

  test(`held bar can return to future space and reenter another column: hold=${onHold}`, (t) => {
    const f = fixture("candle", onHold);
    t.after(() => f.dispose());
    f.down();
    f.advance(480);
    f.input().move(f.event(400, 450), false);
    assert.equal(f.render().timestamp, null);
    assert.equal(f.selected.at(-1), null);
    assert.equal(f.published.at(-1), null);
    assert.deepEqual(f.inspections.at(-1), { x: 400, y: 450 });
    assert.equal(f.input().owns(1), true);
    f.input().move(f.event(200, 20), false);
    assert.equal(f.render().timestamp, 2000, "touch card follows bar column above its prices");
    assert.equal(f.selected.at(-1), bars[1]);
    assert.equal(f.input().owns(1), true);
  });

  test(`future release unpins and relinquishes old touch Y before mouse hover: hold=${onHold}`, (t) => {
    const f = fixture("candle", onHold);
    t.after(() => f.dispose());
    f.down(f.event(400, 20));
    f.advance(480);
    f.input().up(f.event(400, 40), false);
    f.flushFrames();
    assert.equal(f.input().active(), false);
    assert.equal(f.input().timestamp, null);
    assert.equal(f.inspections.at(-1), null);
    assert.equal(f.crosshairs.at(-1).timestamp, null);
    assert.equal(f.selected.at(-1), null);
    assert.equal(f.published.at(-1), null);
    const before = [f.crosshairs.length, f.inspections.length, f.published.length];
    f.input().move(f.event(100, 395, { pointerType: "mouse", buttons: 0 }), false);
    f.advance(onHold ? 480 : 0);
    assert.equal(f.input().timestamp, 1000, "future release leaves no invisible model pin");
    assert.deepEqual(
      [f.crosshairs.length, f.inspections.length, f.published.length],
      before,
      "ordinary mouse hover never repaints old touch coordinates"
    );
  });

  test(`short future taps do not pin a market card: hold=${onHold}`, (t) => {
    const f = fixture("candle", onHold);
    t.after(() => f.dispose());
    f.down(f.event(400, 20));
    f.advance(100);
    f.input().up(f.event(400, 20), false);
    assert.equal(f.render().timestamp, null);
    assert.equal(f.activations(), 0);
    assert.equal(f.inspections.length, 0);
    assert.equal(f.crosshairs.length, 0);
    f.input().move(f.event(100, 395, { pointerType: "mouse", buttons: 0 }), false);
    f.advance(onHold ? 480 : 0);
    assert.equal(f.input().timestamp, 1000);
  });
}

for (const quote of [null, { timestamp: NaN, value: 100 }, { timestamp: 4000, value: Infinity }]) {
  test(`invalid future quote never arms a touch hold: ${JSON.stringify(quote)}`, (t) => {
    const f = fixture();
    t.after(() => f.dispose());
    f.controller.chart.pixelToPoint = () => quote;
    f.down(f.event(400, 20));
    f.advance(480);
    assert.equal(f.input().active(), false);
    assert.equal(f.input().touchPress(), false);
    assert.equal(f.activations(), 0);
  });
}

for (const ending of ["pan", "pinch", "blur", "lostcapture"]) {
  test(`future hold preserves ${ending} cancellation and native handoff`, (t) => {
    const f = fixture();
    t.after(() => f.dispose());
    f.down(f.event(400, 20));
    f.native("touchstart", [f.touch(1, 400, 20)]);
    if (ending === "pan") {
      f.input().move(f.event(380, 30), false);
      f.native("touchmove", [f.touch(1, 380, 30)]);
      assert.deepEqual(
        f.sdk.map((event) => event.type),
        ["touchstart", "touchmove"]
      );
      assert.equal(f.sdk[0].touches[0].clientX, 400);
    } else {
      f.advance(480);
      if (ending === "pinch") {
        f.input().track(f.event(200, 20, { pointerId: 2, isPrimary: false }));
        f.native("touchstart", [f.touch(1, 400, 20), f.touch(2, 200, 20)]);
        assert.deepEqual(
          f.sdk.map((event) => event.touches.length),
          [1, 2]
        );
      } else if (ending === "blur") f.blur();
      else f.input().cancel(f.event(400, 20));
      assert.equal(f.inspections.at(-1), null);
      assert.equal(f.crosshairs.at(-1).timestamp, null);
    }
    f.advance(1000);
    assert.equal(f.input().active(), false);
    assert.equal(f.input().timestamp, null);
    assert.equal(f.activations(), ending === "pan" ? 0 : 1);
  });
}

test("a native horizontal value-strip touchcancel preserves the pinned controller candle and blur still releases it", (t) => {
  const f = fixture();
  t.after(() => f.dispose());
  f.down();
  f.native("touchstart");
  f.advance(480);
  f.input().up(f.event(), false);
  f.native("touchend", []);
  f.flushFrames();
  assert.equal(f.selected.at(-1), bars[0]);
  const strip = new f.Control();
  strip.valueStrip = true;
  const before = f.selected.length;
  for (const type of ["touchstart", "touchmove", "touchcancel", "touchend"]) {
    const event = f.native(type, type === "touchstart" || type === "touchmove" ? [f.touch(5, 126, 20)] : [], strip);
    assert.equal(event.defaultPrevented, false);
  }
  f.render();
  assert.equal(f.selected.length, before, "native strip cancellation must not publish a null controller candle");
  assert.equal(f.selected.at(-1), bars[0]);
  assert.equal(f.crosshairs.at(-1).timestamp, 1000);
  assert.equal(f.input().timestamp, 1000);
  f.blur();
  assert.equal(f.selected.at(-1), null);
  assert.equal(f.crosshairs.at(-1).timestamp, null);
});
