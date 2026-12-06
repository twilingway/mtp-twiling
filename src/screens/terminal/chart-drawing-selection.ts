import type { Drawing, PixelPoint } from "../../model/types.js";
import {
  normalizeSelectionBox,
  selectDrawingsInBox,
  type SelectionBox
} from "../../model/drawing-selection.js";
import type { ChartAdapter, DrawingSpace } from "../../charts/adapter.js";
import type { DrawingGeometryOptions } from "../../model/drawing-model.js";
import { drawingToolSupportsBinding } from "../../model/drawing-binding-policy.js";
import {
  currentDrawingSpace,
  drawingSpaceAt,
  localDrawingPixel,
  localDrawingChart,
  resolveDrawingSpace
} from "./drawing-space.js";

interface SelectionEvent {
  pointerId: number;
  button: number;
  buttons?: number;
  isPrimary?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  clientX: number;
  clientY: number;
  target: EventTarget | null;
  currentTarget?: EventTarget | null;
  nativeEvent?: { stopImmediatePropagation(): void };
  preventDefault(): void;
  stopPropagation(): void;
}
interface SelectionBridge {
  chart(): ChartAdapter | null;
  scope(): string;
  enabled(): boolean;
  hit(point: PixelPoint): boolean;
  drawings(): readonly Drawing[];
  geometryOptions?(): DrawingGeometryOptions;
  show(box: SelectionBox | null): void;
  select(ids: string[]): void;
  closeMenu(): void;
}
interface SelectionGesture {
  pointer: number;
  element: HTMLDivElement;
  chart: ChartAdapter;
  scope: string;
  start: PixelPoint;
  space: DrawingSpace;
}

const controls =
  "button,input,textarea,select,a,[contenteditable],[role=button],[data-image-id],[data-price-axis-resize],.indicator-legend,.technical-pane-legends,.calendar-analysis-overlays,.annotation-inline-editor";

export function createDrawingSelection(bridge: SelectionBridge) {
  let gesture: SelectionGesture | null = null;
  let consumedPointer: number | null = null;
  const stop = (event: {
    preventDefault(): void;
    stopPropagation(): void;
    nativeEvent?: { stopImmediatePropagation(): void };
  }) => {
    event.preventDefault();
    event.stopPropagation();
    event.nativeEvent?.stopImmediatePropagation();
    return true;
  };
  const point = (event: SelectionEvent, element: HTMLDivElement): PixelPoint => {
    const rect = element.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const valid = (active: SelectionGesture) =>
    bridge.enabled() &&
    bridge.chart() === active.chart &&
    bridge.scope() === active.scope &&
    Boolean(currentDrawingSpace(active.chart, active.space));
  const selectionBox = (active: SelectionGesture, end: PixelPoint) =>
    normalizeSelectionBox(
      localDrawingPixel(active.space, active.start),
      localDrawingPixel(active.space, end),
      active.space.bounds.width,
      active.space.bounds.height
    );
  const release = () => {
    const active = gesture;
    gesture = null;
    bridge.show(null);
    if (active?.element.hasPointerCapture(active.pointer))
      active.element.releasePointerCapture(active.pointer);
  };
  const cancel = (event?: { pointerId: number }) => {
    if (!gesture || (event && event.pointerId !== gesture.pointer)) return false;
    release();
    return true;
  };
  const up = (event: SelectionEvent) => {
    const active = gesture;
    if (!active) return false;
    stop(event);
    if (active.pointer !== event.pointerId) return true;
    const end = point(event, active.element);
    const box = selectionBox(active, end);
    const ids =
      valid(active) && box && Math.hypot(end.x - active.start.x, end.y - active.start.y) >= 3
        ? bridge.drawings().flatMap((drawing) => {
            if (!drawingToolSupportsBinding(drawing.name, drawing.binding)) return [];
            const space = resolveDrawingSpace(active.chart, drawing.binding);
            if (!space || space.key !== active.space.key) return [];
            const local = localDrawingChart(active.chart, space);
            const options = bridge.geometryOptions?.();
            return selectDrawingsInBox(
              [drawing],
              box,
              (p) => local.pointToPixel(p),
              space.bounds.width,
              space.bounds.height,
              space.binding
                ? options?.measureText
                  ? { measureText: options.measureText }
                  : {}
                : options
            );
          })
        : null;
    release();
    if (ids) bridge.select(ids);
    return true;
  };
  return {
    active: () => gesture !== null,
    down(event: SelectionEvent) {
      if (gesture) return stop(event);
      consumedPointer = null;
      const chart = bridge.chart();
      if (
        !chart ||
        !bridge.enabled() ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.button !== 0 ||
        event.isPrimary === false ||
        (typeof Element !== "undefined" &&
          event.target instanceof Element &&
          event.target.closest(controls))
      )
        return false;
      const element = event.currentTarget as HTMLDivElement | null;
      if (!element) return false;
      const start = point(event, element),
        space = drawingSpaceAt(chart, start),
        size = space?.bounds;
      if (
        !space ||
        !size ||
        ![start.x, start.y, size.width, size.height].every(Number.isFinite) ||
        size.width <= 0 ||
        size.height <= 0 ||
        bridge.hit(start)
      )
        return false;
      gesture = { pointer: event.pointerId, element, chart, scope: bridge.scope(), start, space };
      consumedPointer = event.pointerId;
      bridge.closeMenu();
      try {
        element.setPointerCapture(event.pointerId);
      } catch {
        /* Window listeners finish uncaptured gestures. */
      }
      return stop(event);
    },
    move(event: SelectionEvent) {
      const active = gesture;
      if (!active) return false;
      stop(event);
      if (event.pointerId !== active.pointer) return true;
      if (!valid(active) || (event.buttons !== undefined && (event.buttons & 1) === 0)) {
        release();
        return true;
      }
      const end = point(event, active.element);
      const box =
        Math.hypot(end.x - active.start.x, end.y - active.start.y) >= 3
          ? selectionBox(active, end)
          : null;
      bridge.show(
        box && {
          left: box.left + active.space.bounds.left,
          right: box.right + active.space.bounds.left,
          top: box.top + active.space.bounds.top,
          bottom: box.bottom + active.space.bounds.top
        }
      );
      return true;
    },
    up,
    cancel,
    click(event: {
      pointerId?: number;
      detail: number;
      preventDefault(): void;
      stopPropagation(): void;
    }) {
      return consumedPointer !== null &&
        event.detail > 0 &&
        (event.pointerId === undefined || event.pointerId === consumedPointer)
        ? stop(event)
        : false;
    },
    bind(view: Window) {
      const finish = (event: PointerEvent) => up(event);
      const abort = (event: PointerEvent) => cancel(event);
      const blur = () => cancel();
      const key = (event: KeyboardEvent) => {
        if (event.key === "Escape" && cancel()) stop(event);
      };
      view.addEventListener("pointerup", finish);
      view.addEventListener("pointercancel", abort);
      view.addEventListener("blur", blur);
      view.addEventListener("keydown", key, true);
      return () => {
        view.removeEventListener("pointerup", finish);
        view.removeEventListener("pointercancel", abort);
        view.removeEventListener("blur", blur);
        view.removeEventListener("keydown", key, true);
        cancel();
      };
    }
  };
}
