import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const { createTouchInspectionContext, observeInspectionTouch } = sourceLoader()(
  "screens/terminal/chart-touch-inspection.ts"
);

test("touch context suppression survives release, expires, and yields immediately to physical mouse", () => {
  const context = createTouchInspectionContext();
  assert.equal(context.suppress({ timeStamp: 0 }), false, "keyboard context starts enabled");
  context.down({ pointerType: "touch", timeStamp: 100 });
  assert.equal(context.suppress({ timeStamp: 3000 }), true);
  context.up({ pointerType: "touch", timeStamp: 3100 });
  assert.equal(
    context.suppress({ timeStamp: 3200 }),
    true,
    "delayed Android MouseEvent is suppressed"
  );
  assert.equal(context.suppress({ timeStamp: 4301 }), false, "release suppression is bounded");
  context.down({ pointerType: "touch", timeStamp: 5000 });
  assert.equal(context.suppress({ pointerType: "mouse", timeStamp: 5001 }), false);
  assert.equal(
    context.suppress({ timeStamp: 5001, sourceCapabilities: { firesTouchEvents: false } }),
    false
  );
  context.down({ pointerType: "mouse", timeStamp: 5002 });
  assert.equal(context.suppress({ timeStamp: 5003 }), false, "mouse down resets touch provenance");
  assert.equal(
    context.suppress({ timeStamp: 5003, sourceCapabilities: { firesTouchEvents: true } }),
    true,
    "explicit compatibility provenance remains suppressible"
  );
  context.down({ pointerType: "touch", timeStamp: 6000 });
  context.up({ pointerType: "touch", timeStamp: 6100 });
  assert.equal(context.suppress({ timeStamp: 6101 }), true);
  context.keyboard();
  assert.equal(
    context.suppress({ timeStamp: 6102 }),
    false,
    "keyboard menu resets touch provenance immediately"
  );
});

function nativeFixture(ignoredTarget = () => false) {
  const listeners = new Map();
  const removals = [];
  const sdk = [];
  let active = false,
    pending = false,
    cancellations = 0;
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
  const element = {
    ownerDocument: { defaultView: { TouchEvent: NativeTouchEvent } },
    addEventListener(type, handler, options) {
      listeners.set(type, { handler, options });
    },
    removeEventListener(type, handler, capture) {
      assert.equal(listeners.get(type).handler, handler);
      removals.push([type, capture]);
      listeners.delete(type);
    }
  };
  const dispatch = (event) => {
    listeners.get(event.type)?.handler(event);
    if (!event.stopped) sdk.push(event);
    return !event.defaultPrevented;
  };
  const target = {
    dispatchEvent: (event) => {
      event.target = target;
      return dispatch(event);
    }
  };
  const unbind = observeInspectionTouch(
    element,
    () => active,
    () => {
      active = false;
      pending = false;
      cancellations++;
    },
    () => pending,
    ignoredTarget
  );
  const touch = (identifier = 1, clientX = 100, clientY = 20) => ({
    identifier,
    clientX,
    clientY,
    target
  });
  const emit = (type, touches = [touch()], patch = {}) => {
    const event = new NativeTouchEvent(type, {
      touches,
      targetTouches: touches,
      changedTouches: touches,
      ...patch
    });
    event.target = patch.target ?? target;
    dispatch(event);
    return event;
  };
  return {
    sdk,
    listeners,
    removals,
    target,
    touch,
    emit,
    unbind,
    setActive: (value) => {
      active = value;
    },
    setPending: (value) => {
      pending = value;
    },
    active: () => active,
    cancellations: () => cancellations
  };
}

test("pending native start and slop move are buffered without preventing browser default; active move is claimed", () => {
  const f = nativeFixture();
  const { listeners } = f;
  for (const type of ["touchstart", "touchmove"])
    assert.deepEqual(listeners.get(type).options, { capture: true, passive: false });
  assert.equal(f.emit("touchmove").stopped, false, "ordinary native pan reaches SDK");
  f.sdk.length = 0;
  f.setPending(true);
  const start = f.emit("touchstart");
  assert.equal(
    start.stopped,
    true,
    "SDK never receives a start that would arm its competing long tap"
  );
  assert.equal(start.defaultPrevented, false);
  const smallMove = f.emit("touchmove", [f.touch(1, 103, 22)]);
  assert.equal(smallMove.stopped, true);
  assert.equal(
    smallMove.defaultPrevented,
    false,
    "browser still owns scroll cancellation before hold"
  );
  f.setActive(true);
  const owned = f.emit("touchmove");
  assert.equal(owned.defaultPrevented, true);
  assert.equal(owned.stopped, true);
  const noncancelable = f.emit("touchmove", [f.touch()], { cancelable: false });
  assert.equal(noncancelable.defaultPrevented, false);
  assert.equal(noncancelable.stopped, true);
  assert.equal(f.sdk.length, 0, "the held gesture never reaches SDK long-tap listeners");
  f.unbind();
});

test("native pan-x strip cancellation preserves a pinned inspection without claiming scrolling; canvas-owned cancellation and pinch still clean up", () => {
  const strip = {},
    f = nativeFixture((target) => target === strip);
  for (const type of ["touchstart", "touchmove", "touchcancel", "touchcancel", "touchend"]) {
    const event = f.emit(type, type === "touchstart" || type === "touchmove" ? [f.touch(5, 126, 20)] : [], { target: strip });
    assert.equal(event.defaultPrevented, false, `${type} must not prevent the strip's native scroll`);
    assert.equal(event.stopped, false);
  }
  assert.equal(f.cancellations(), 0, "a read-only strip's browser cancellation cannot clear the selected candle");
  f.setPending(true);
  f.emit("touchstart");
  f.setActive(true);
  f.emit("touchcancel", []);
  assert.equal(f.cancellations(), 1, "real held canvas gestures continue to cancel");
  f.setPending(true);
  f.emit("touchstart");
  f.emit("touchstart", [f.touch(1), f.touch(2)], { target: strip });
  assert.equal(f.cancellations(), 2, "a second finger on the strip does not steal a pending canvas-owned pinch");
  f.unbind();
});

test("pre-hold pan replays first start on its original target once, then forwards native move", () => {
  const f = nativeFixture();
  f.setPending(true);
  f.emit("touchstart");
  f.setPending(false); // The pointer movement cancels the hold before this native event.
  const move = f.emit("touchmove", [f.touch(1, 130, 45)]);
  assert.equal(move.stopped, false);
  assert.equal(move.defaultPrevented, false);
  assert.deepEqual(
    f.sdk.map((event) => event.type),
    ["touchstart", "touchmove"]
  );
  const replay = f.sdk[0];
  assert.equal(replay.target, f.target);
  assert.equal(replay.touches[0].clientX, 100, "pan preserves original one-finger origin");
  assert.equal(replay.isTrusted, false, "replay works without changing read-only event trust");
  assert.equal(replay.stopped, false, "WeakSet bypass avoids buffering the replay again");
  f.emit("touchmove", [f.touch(1, 150)]);
  assert.equal(f.sdk.filter((event) => event.type === "touchstart").length, 1);
  f.unbind();
});

test("held gesture hands off to two-finger pinch using current first-finger coordinates", () => {
  const f = nativeFixture();
  f.setPending(true);
  f.emit("touchstart");
  f.setActive(true);
  f.emit("touchmove", [f.touch(1, 200, 80)]);
  const secondFinger = f.emit("touchstart", [f.touch(1, 210, 85), f.touch(2, 300, 120)]);
  assert.equal(f.active(), false, "capture clears ownership before SDK touchstart");
  assert.equal(secondFinger.stopped, false);
  assert.equal(secondFinger.defaultPrevented, false);
  assert.deepEqual(
    f.sdk.map((event) => [event.type, event.touches.length]),
    [
      ["touchstart", 1],
      ["touchstart", 2]
    ]
  );
  for (const field of ["touches", "targetTouches", "changedTouches"]) {
    assert.equal(f.sdk[0][field][0].clientX, 210);
    assert.equal(f.sdk[0][field][0].clientY, 85);
  }
  assert.equal(f.emit("touchmove", [f.touch(1), f.touch(2)]).stopped, false);
  assert.equal(f.emit("touchmove").stopped, false, "remaining finger cannot resume cancelled hold");
  f.unbind();
});

test("external discard, native end and cancel release buffered starts without replay and preserve SDK cleanup", () => {
  const f = nativeFixture();
  f.setPending(true);
  f.emit("touchstart");
  f.unbind.discard();
  f.setPending(false);
  f.emit("touchmove");
  assert.deepEqual(
    f.sdk.map((event) => event.type),
    ["touchmove"]
  );
  f.setPending(true);
  f.emit("touchstart");
  const end = f.emit("touchend", []);
  assert.equal(end.stopped, false);
  assert.equal(end.defaultPrevented, false);
  f.setPending(false);
  f.emit("touchmove");
  assert.equal(
    f.sdk.some((event) => event.type === "touchstart"),
    false
  );
  f.setPending(true);
  f.emit("touchstart");
  const cancel = f.emit("touchcancel", []);
  assert.equal(cancel.stopped, false, "SDK always receives touchcancel cleanup");
  assert.equal(cancel.defaultPrevented, false);
  f.emit("touchmove");
  assert.equal(
    f.sdk.some((event) => event.type === "touchstart"),
    false
  );
  assert.equal(f.cancellations(), 1);
  f.unbind();
  assert.deepEqual(f.removals, [
    ["touchstart", true],
    ["touchmove", true],
    ["touchend", true],
    ["touchcancel", true]
  ]);
  assert.equal(f.listeners.size, 0);
});
