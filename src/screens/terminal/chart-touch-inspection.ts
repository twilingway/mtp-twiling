interface ContextEvent {
  timeStamp: number;
  pointerType?: string;
  sourceCapabilities?: { firesTouchEvents: boolean } | null;
}

/** Keep delayed compatibility contextmenu events attached to their touch gesture. */
export function createTouchInspectionContext() {
  let touch = false;
  let until = 0;
  return {
    down: (event: ContextEvent) => {
      if (event.pointerType === "touch") {
        touch = true;
        until = Infinity;
      } else if (event.pointerType === "mouse") touch = false;
    },
    up: (event: ContextEvent) => {
      if (event.pointerType === "touch") until = event.timeStamp + 1200;
    },
    keyboard: () => {
      touch = false;
      until = 0;
    },
    suppress: (event: ContextEvent) => {
      if (event.pointerType === "touch" || event.sourceCapabilities?.firesTouchEvents) return true;
      if (event.pointerType === "mouse" || event.sourceCapabilities?.firesTouchEvents === false)
        return false;
      return touch && event.timeStamp <= until;
    }
  };
}

/** SDKs consume touch separately from React pointer events. Claim only an active one-finger hold. */
export function observeInspectionTouch(
  element: HTMLElement,
  active: () => boolean,
  cancel: () => void,
  pending: () => boolean
) {
  type Start = {
    target: EventTarget;
    touches: Touch[];
    targetTouches: Touch[];
    changedTouches: Touch[];
  };
  let buffered: Start | null = null;
  const replayed = new WeakSet<Event>();
  const hold = (event: TouchEvent) => event.stopPropagation();
  const replay = (start: Start | null, current?: TouchList) => {
    if (!start) return;
    const first = start.touches[0];
    const moved =
      first &&
      current &&
      Array.from(current).find((touch) => touch.identifier === first.identifier);
    const touches = moved ? [moved] : start.touches;
    const Constructor = element.ownerDocument?.defaultView?.TouchEvent ?? TouchEvent;
    const event = new Constructor("touchstart", {
      bubbles: true,
      cancelable: true,
      touches,
      targetTouches: moved ? touches : start.targetTouches,
      changedTouches: moved ? touches : start.changedTouches
    });
    replayed.add(event);
    start.target.dispatchEvent(event);
  };
  const start = (event: TouchEvent) => {
    if (replayed.has(event)) return;
    if (event.touches.length > 1) {
      const previous = buffered;
      buffered = null;
      cancel();
      replay(previous, event.touches);
    } else if (pending() && event.target) {
      buffered = {
        target: event.target,
        touches: Array.from(event.touches),
        targetTouches: Array.from(event.targetTouches),
        changedTouches: Array.from(event.changedTouches)
      };
      hold(event);
    }
  };
  const move = (event: TouchEvent) => {
    if (event.touches.length !== 1) {
      const previous = buffered;
      buffered = null;
      cancel();
      replay(previous, event.touches);
      return;
    }
    if (active() || pending()) {
      if (active() && event.cancelable) event.preventDefault();
      hold(event);
    } else {
      const previous = buffered;
      buffered = null;
      replay(previous);
    }
  };
  const end = (event: TouchEvent) => {
    if (!event.touches.length) buffered = null;
  };
  const cancelled = () => {
    buffered = null;
    cancel();
  };
  element.addEventListener("touchstart", start, { capture: true, passive: false });
  element.addEventListener("touchmove", move, { capture: true, passive: false });
  element.addEventListener("touchend", end, true);
  element.addEventListener("touchcancel", cancelled, true);
  const dispose = () => {
    buffered = null;
    element.removeEventListener("touchstart", start, true);
    element.removeEventListener("touchmove", move, true);
    element.removeEventListener("touchend", end, true);
    element.removeEventListener("touchcancel", cancelled, true);
  };
  dispose.discard = () => {
    buffered = null;
  };
  return dispose;
}
