interface AxisHandleBounds {
  width: number;
  height: number;
}

interface AxisDrag {
  id: number;
  x: number;
  y: number;
  time: number;
  width: number;
  mode: "pending" | "resize" | "ignore";
}

/** The divider owns horizontal drags, leaving vertical scaling to the native axis. */
export function attachPriceAxisResize(
  container: HTMLElement,
  side: "left" | "right",
  bounds: () => AxisHandleBounds,
  change: (width: number | null) => void,
  label: string
) {
  const document = container.ownerDocument;
  if (!document) return { refresh() {}, dispose() {} };
  const handle = document.createElement("button");
  handle.type = "button";
  handle.dataset.priceAxisResize = side;
  handle.setAttribute("aria-label", label);
  handle.title = label;
  Object.assign(handle.style, {
    position: "absolute",
    top: "0",
    width: "12px",
    margin: "0",
    padding: "0",
    border: "0",
    background: "transparent",
    zIndex: "4",
    touchAction: "none"
  });
  handle.style.setProperty("cursor", "ew-resize", "important");
  container.append(handle);

  let lastWidth = -1;
  let lastHeight = -1;
  const refresh = () => {
    const { width, height } = bounds();
    if (lastWidth === width && lastHeight === height) return;
    lastWidth = width;
    lastHeight = height;
    handle.hidden = width <= 12 || height <= 0;
    handle.style[side] = `${Math.max(0, width - 12)}px`;
    handle.style.height = `${height}px`;
  };
  let drag: AxisDrag | null = null;
  let lastTap: { x: number; y: number; time: number } | null = null;
  const consume = (event: Event) => {
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
  };
  const direction = side === "right" ? -1 : 1;
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !event.isPrimary || drag) return;
    consume(event);
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      time: event.timeStamp,
      width: bounds().width,
      mode: "pending"
    };
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener("pointermove", (event) => {
    if (drag?.id !== event.pointerId) return;
    consume(event);
    const x = event.clientX - drag.x,
      y = event.clientY - drag.y;
    if (drag.mode === "pending" && Math.max(Math.abs(x), Math.abs(y)) >= 4) {
      drag.mode = Math.abs(x) > Math.abs(y) ? "resize" : "ignore";
      lastTap = null;
    }
    if (drag.mode === "resize") change(Math.round(drag.width + direction * x));
  });
  handle.addEventListener("pointerup", (event) => {
    if (drag?.id !== event.pointerId) return;
    consume(event);
    const { x, y, time, mode } = drag;
    drag = null;
    if (mode !== "pending" || event.timeStamp - time > 450) {
      lastTap = null;
      return;
    }
    if (
      lastTap &&
      event.timeStamp - lastTap.time <= 400 &&
      Math.hypot(lastTap.x - x, lastTap.y - y) <= 16
    ) {
      lastTap = null;
      change(null);
    } else lastTap = { x, y, time: event.timeStamp };
  });
  const cancel = (event: PointerEvent) => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    lastTap = null;
  };
  handle.addEventListener("pointercancel", cancel);
  handle.addEventListener("lostpointercapture", cancel);
  handle.addEventListener("contextmenu", consume);
  handle.addEventListener("click", (event) => {
    consume(event);
    if (event.detail === 0) change(null);
  });
  handle.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    consume(event);
    change(bounds().width + direction * (event.key === "ArrowLeft" ? -8 : 8));
  });
  refresh();
  return { refresh, dispose: () => handle.remove() };
}
