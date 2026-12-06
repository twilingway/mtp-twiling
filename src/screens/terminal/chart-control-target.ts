export const chartControls =
  '[data-image-id],[data-price-axis-resize],.indicator-legend,.technical-pane-legends,.calendar-analysis-overlays,.drawing-finish,.annotation-inline-editor,.indicator-crosshair-tooltip[data-horizontal="true"]';

/** Only an overflowing interactive strip owns gestures; ordinary value hints stay transparent. */
export function valueStripTarget(target: EventTarget | null): boolean {
  return (
    typeof Element !== "undefined" &&
    target instanceof Element &&
    target.closest('.indicator-crosshair-tooltip[data-horizontal="true"]') !== null
  );
}

export function priceAxisResizeTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[data-price-axis-resize]") !== null;
}
import type { PixelPoint } from "../../model/types.js";

export function plotPointerPixel(event: {
  clientX: number;
  clientY: number;
  currentTarget: HTMLDivElement;
}): PixelPoint {
  const rect = event.currentTarget.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

/** Native pan-x cancels pointers and emits ancestor leaves while the strip still owns its touch. */
export function createValueStripGesture() {
  let touch: number | null = null;
  const owned = (event: { target: EventTarget | null; pointerType: string; pointerId: number }) =>
    valueStripTarget(event.target) || (event.pointerType === "touch" && event.pointerId === touch);
  return {
    down(event: { target: EventTarget | null; pointerType: string; pointerId: number }) {
      const strip = valueStripTarget(event.target);
      touch = strip && event.pointerType === "touch" ? event.pointerId : null;
      return strip;
    },
    cancelled: (
      event: { target: EventTarget | null; pointerType: string; pointerId: number },
      canvasOwned: boolean
    ) => !canvasOwned && owned(event),
    leave: (
      event: { target: EventTarget | null; pointerType: string; pointerId: number },
      canvasOwned: boolean
    ) => !canvasOwned && event.pointerType === "touch" && event.pointerId === touch
  };
}
