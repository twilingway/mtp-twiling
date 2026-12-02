import type { PixelPoint } from "../../../model/types.js";

export type FloatingWidget = "favorites" | "object";
export type WidgetLayout = "desktop" | "mobile";

function storageKey(owner: string, widget: FloatingWidget, layout: WidgetLayout): string {
  return `mtp.floating-widget-position.v1:${encodeURIComponent(owner)}:${widget}:${layout}`;
}

function validPosition(point: unknown): point is PixelPoint {
  return (
    typeof point === "object" &&
    point !== null &&
    "x" in point &&
    "y" in point &&
    typeof point.x === "number" &&
    typeof point.y === "number" &&
    Number.isFinite(point.x) &&
    Number.isFinite(point.y)
  );
}

export function readWidgetPosition(
  owner: string,
  widget: FloatingWidget,
  layout: WidgetLayout
): PixelPoint | null {
  try {
    const raw = localStorage.getItem(storageKey(owner, widget, layout));
    const point: unknown = raw === null ? null : JSON.parse(raw);
    return validPosition(point) ? { x: point.x, y: point.y } : null;
  } catch {
    return null;
  }
}

export function writeWidgetPosition(
  owner: string,
  widget: FloatingWidget,
  layout: WidgetLayout,
  point: PixelPoint
): void {
  if (!validPosition(point)) return;
  try {
    localStorage.setItem(
      storageKey(owner, widget, layout),
      JSON.stringify({ x: point.x, y: point.y })
    );
  } catch {
    // Widget movement remains usable when device storage is unavailable or full.
  }
}
