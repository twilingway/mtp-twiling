import type { DrawingCursor } from "../../model/drawing-toolbar.js";

export function setDrawingCursor(element: HTMLDivElement, value: string): void {
  if (value) {
    element.dataset.objectCursor = value;
    element.style.setProperty("--drawing-cursor", value);
  } else {
    delete element.dataset.objectCursor;
    element.style.removeProperty("--drawing-cursor");
  }
}

export function drawingCursorKind(mode: DrawingCursor, hasVisibleMarker = false): string {
  return mode === "arrow"
    ? "default"
    : mode === "eraser"
      ? "cell"
      : mode === "dot" || mode === "demonstration"
        ? hasVisibleMarker
          ? "none"
          : "default"
        : "crosshair";
}
