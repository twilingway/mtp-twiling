import { isAnnotationTool } from "./drawing-annotation.js";
import { annotationCorners } from "./drawing-annotation-frame.js";
import { drawingGeometry } from "./drawing-model.js";
import type {
  DrawingControlCorner,
  DrawingControlFamilyLayout,
  DrawingEditControl
} from "./drawing-control-types.js";
import type { PixelPoint } from "./types.js";

export { editAnnotationDrawingControl } from "./drawing-annotation-control-edit.js";

export const annotationDrawingEditControls: DrawingControlFamilyLayout = (input) => {
  const { drawing, project, width, height } = input;
  if (!isAnnotationTool(drawing.name)) return undefined;
  if (
    drawing.visible === false ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  )
    return [];
  const geometry =
    input.geometry ??
    drawingGeometry(drawing, project, width, height, { ...input, selected: true });
  const layout = geometry?.annotation;
  if (!layout) return [];
  const controls: DrawingEditControl[] = [];
  const add = (
    id: string,
    target: DrawingEditControl["target"],
    pixel: PixelPoint,
    shape: DrawingEditControl["shape"] = "circle",
    cursor: DrawingEditControl["cursor"] = "move",
    visible = true,
    hitSegment?: readonly [PixelPoint, PixelPoint]
  ) => {
    if (Number.isFinite(pixel.x) && Number.isFinite(pixel.y))
      controls.push({
        id: `${drawing.name}:${id}`,
        target,
        pixel: { ...pixel },
        shape,
        cursor,
        ...(visible ? {} : { visible: false }),
        ...(hitSegment ? { hitSegment } : {})
      });
  };
  const settings = drawing.settings?.annotation;
  const body = layout.body;
  if (drawing.name === "emoji") {
    for (const [index, corner] of (layout.outline ?? []).entries()) {
      if (index > 3) break;
      const i = index as DrawingControlCorner;
      add(
        `size:${i}`,
        { kind: "derived", tool: "emoji", role: "size", index: i },
        corner,
        "circle",
        i % 2 ? "nesw-resize" : "nwse-resize"
      );
      const dx = corner.x - layout.anchor.x,
        dy = corner.y - layout.anchor.y;
      const distance = Math.hypot(dx, dy);
      if (distance > 0)
        add(
          `rotation:${i}`,
          { kind: "derived", tool: "emoji", role: "rotation", index: i },
          { x: corner.x + (dx / distance) * 13, y: corner.y + (dy / distance) * 13 },
          "circle",
          "grab",
          false
        );
    }
    return controls;
  }
  if (drawing.name === "table" && body) {
    for (const [index, corner] of annotationCorners(body).entries()) {
      const i = index as DrawingControlCorner;
      add(
        `corner:${i}`,
        { kind: "derived", tool: "table", role: "corner", index: i },
        corner,
        "circle",
        i % 2 ? "nesw-resize" : "nwse-resize"
      );
    }
    const columns = layout.cells.filter((cell) => cell.row === 0);
    const rows = layout.cells.filter((cell) => cell.column === 0);
    // Virtual divider targets cover the full edge without painting extra markers.
    columns.slice(0, -1).forEach((cell, index) => {
      add(
        `column:${index}`,
        { kind: "derived", tool: "table", role: "column", index },
        { x: cell.bounds.right, y: (body.top + body.bottom) / 2 },
        "square",
        "ew-resize",
        false,
        [
          { x: cell.bounds.right, y: body.top },
          { x: cell.bounds.right, y: body.bottom }
        ]
      );
    });
    rows.slice(0, -1).forEach((cell, index) => {
      add(
        `row:${index}`,
        { kind: "derived", tool: "table", role: "row", index },
        { x: (body.left + body.right) / 2, y: cell.bounds.bottom },
        "square",
        "ns-resize",
        false,
        [
          { x: body.left, y: cell.bounds.bottom },
          { x: body.right, y: cell.bounds.bottom }
        ]
      );
    });
    return controls;
  }
  if (drawing.name === "signpost") {
    if (body)
      add(
        "height",
        { kind: "derived", tool: "signpost", role: "height" },
        { x: layout.anchor.x, y: (body.top + body.bottom) / 2 },
        "square",
        "ns-resize"
      );
    return controls;
  }
  if (drawing.name === "text") {
    if (settings?.wrap && body)
      add(
        "width",
        { kind: "derived", tool: "text", role: "width" },
        { x: body.right, y: (body.top + body.bottom) / 2 },
        "square",
        "ew-resize"
      );
    return controls;
  }
  if (["pin", "priceLabel", "flag"].includes(drawing.name)) {
    add("body", { kind: "body" }, layout.anchor, "selection");
    return controls;
  }
  add("anchor:0", { kind: "anchor", index: 0 }, layout.anchor);
  if (drawing.name === "callout") {
    if (settings?.wrap && body)
      add(
        "width",
        { kind: "derived", tool: "callout", role: "width" },
        { x: body.right, y: (body.top + body.bottom) / 2 },
        "square",
        "ew-resize"
      );
  } else if (drawing.name === "note" || drawing.name === "priceNote") {
    const second = settings?.screenAnchored
      ? {
          x: layout.anchor.x + (settings.offsetX ?? 0),
          y: layout.anchor.y + (settings.offsetY ?? 0)
        }
      : geometry?.points[1];
    if (second) add("anchor:1", { kind: "anchor", index: 1 }, second);
  }
  return controls;
};
