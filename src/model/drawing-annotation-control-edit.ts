import { isAnnotationTool, isDrawingAnnotationSettings } from "./drawing-annotation.js";
import { drawingGeometry } from "./drawing-model.js";
import type { AnnotationLayout } from "./drawing-annotation-layout.js";
import type {
  DrawingControlEditInput,
  DrawingControlFamilyEdit,
  DrawingEditTarget
} from "./drawing-control-types.js";
import type { DrawingAnnotationSettings, DrawingDraft, PixelPoint } from "./types.js";

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const finitePixel = (point: PixelPoint) => Number.isFinite(point.x) && Number.isFinite(point.y);
const normalizedAngle = (angle: number) => ((((angle + 180) % 360) + 360) % 360) - 180;
const sameNumber = (a: number, b: number) =>
  Math.abs(a - b) <= 1e-10 * Math.max(1, Math.abs(a), Math.abs(b));

/** Validate only the fields this pure solver edits; the gesture bridge validates the full drawing. */
function validAnnotationEdit(drawing: DrawingDraft): boolean {
  const fontSize = drawing.settings?.fontSize;
  return (
    (fontSize === undefined || (Number.isFinite(fontSize) && fontSize >= 1 && fontSize <= 100)) &&
    isDrawingAnnotationSettings(drawing.settings?.annotation ?? {}) &&
    drawing.points.every(
      (point) =>
        Number.isFinite(point.timestamp) && point.timestamp >= 0 && Number.isFinite(point.value)
    )
  );
}

function patched(
  original: DrawingDraft,
  annotation: Partial<DrawingAnnotationSettings>
): DrawingDraft {
  return {
    ...original,
    settings: {
      ...original.settings,
      annotation: { ...original.settings?.annotation, ...annotation }
    }
  };
}

function translatedAnchor(
  input: DrawingControlEditInput,
  result: DrawingDraft,
  delta: PixelPoint
): DrawingDraft | null {
  if (!delta.x && !delta.y) return result;
  const first = input.original.points[0];
  const pixel = first && input.projection.pointToPixel(first);
  if (!pixel || !finitePixel(pixel)) return null;
  const point = input.projection.pixelToPoint(pixel.x + delta.x, pixel.y + delta.y);
  if (!point || !Number.isFinite(point.timestamp) || !Number.isFinite(point.value)) return null;
  return { ...result, points: result.points.map((stored, index) => (index ? stored : point)) };
}

function tableEdit(
  input: DrawingControlEditInput,
  layout: AnnotationLayout,
  target: DrawingEditTarget
): DrawingDraft | null | undefined {
  const { original, startPixel, currentPixel } = input;
  if (target.kind !== "derived" || target.tool !== "table" || !layout.body) return undefined;
  const annotation = original.settings?.annotation ?? {};
  const body = layout.body;
  const dx = currentPixel.x - startPixel.x,
    dy = currentPixel.y - startPixel.y;
  const width = body.right - body.left,
    height = body.bottom - body.top;
  const columns = layout.cells
    .filter((cell) => cell.row === 0)
    .map((cell) => cell.bounds.right - cell.bounds.left);
  const rows = layout.cells
    .filter((cell) => cell.column === 0)
    .map((cell) => cell.bounds.bottom - cell.bounds.top);
  if (target.role === "row" || target.role === "column") {
    const sizes = target.role === "row" ? rows : columns;
    const minimum = target.role === "row" ? 16 : 24;
    const index = target.index,
      first = sizes[index],
      next = sizes[index + 1];
    if (!Number.isInteger(index) || first === undefined || next === undefined) return null;
    const delta = target.role === "row" ? dy : dx;
    if (!delta) return original;
    if (first + next < minimum * 2) return null;
    const shift = clamp(delta, minimum - first, next - minimum);
    if (!shift) return original;
    sizes[index] = first + shift;
    sizes[index + 1] = next - shift;
    const cells =
      annotation.table?.cells ?? Array.from({ length: rows.length }, () => columns.map(() => ""));
    return patched(original, {
      width,
      height,
      table: { cells: cells.map((row) => [...row]), columnWidths: columns, rowHeights: rows }
    });
  }
  const index = target.index;
  const left = index === 0 || index === 3,
    top = index === 0 || index === 1;
  const maximumWidth = annotation.screenAnchored ? Math.min(1600, input.width) : 1600;
  const maximumHeight = annotation.screenAnchored ? Math.min(1200, input.height) : 1200;
  const nextWidth = !dx
    ? width
    : clamp(width + (left ? -dx : dx), Math.min(maximumWidth, columns.length * 24), maximumWidth);
  const nextHeight = !dy
    ? height
    : clamp(height + (top ? -dy : dy), Math.min(maximumHeight, rows.length * 16), maximumHeight);
  if (nextWidth === width && nextHeight === height) return original;
  const nextLeft = left ? body.right - nextWidth : body.left;
  const nextTop = top ? body.bottom - nextHeight : body.top;
  let result = patched(original, { width: nextWidth, height: nextHeight });
  if (annotation.screenAnchored) {
    const freeWidth = Math.max(0, input.width - nextWidth),
      freeHeight = Math.max(0, input.height - nextHeight);
    // A fixed opposite corner outside the viewport cannot be represented by normalized screen anchoring.
    if (
      nextLeft < -1e-8 ||
      nextTop < -1e-8 ||
      nextLeft > freeWidth + 1e-8 ||
      nextTop > freeHeight + 1e-8
    )
      return null;
    result = patched(result, {
      screenX: freeWidth ? clamp(nextLeft / freeWidth, 0, 1) : 0,
      screenY: freeHeight ? clamp(nextTop / freeHeight, 0, 1) : 0
    });
    return result;
  }
  return translatedAnchor(input, result, { x: nextLeft - body.left, y: nextTop - body.top });
}

function legacyTarget(original: DrawingDraft, target: DrawingEditTarget): DrawingEditTarget {
  if (target.kind !== "annotation") return target;
  if (original.name === "signpost" && target.legacyHandle === 1)
    return { kind: "derived", tool: "signpost", role: "height" };
  if (original.name !== "table") return target;
  if (target.legacyHandle === 1)
    return { kind: "derived", tool: "table", role: "corner", index: 2 };
  if (target.legacyHandle >= 100 && target.legacyHandle < 200)
    return { kind: "derived", tool: "table", role: "column", index: target.legacyHandle - 100 };
  if (target.legacyHandle >= 200)
    return { kind: "derived", tool: "table", role: "row", index: target.legacyHandle - 200 };
  return target;
}

function widthEdit(input: DrawingControlEditInput, layout: AnnotationLayout): DrawingDraft | null {
  const { original } = input;
  if (!layout.body) return null;
  const annotation = original.settings?.annotation ?? {};
  const oldWidth = layout.body.right - layout.body.left;
  if (input.currentPixel.x === input.startPixel.x) return original;
  const width = clamp(
    oldWidth + input.currentPixel.x - input.startPixel.x,
    original.name === "callout" ? 100 : 24,
    1600
  );
  const difference = width - oldWidth;
  if (!difference) return original;
  let result = patched(original, { width });
  if (original.name === "callout") {
    if (annotation.screenAnchored)
      return patched(result, { offsetX: (annotation.offsetX ?? 0) + difference / 2 });
    const second = original.points[1],
      pixel = second && input.projection.pointToPixel(second);
    const point = pixel && input.projection.pixelToPoint(pixel.x + difference / 2, pixel.y);
    if (!point || !Number.isFinite(point.timestamp) || !Number.isFinite(point.value)) return null;
    return {
      ...result,
      points: result.points.map((stored, index) => (index === 1 ? point : stored))
    };
  }
  const align = original.settings?.textAlign;
  if (align === "center" || align === "right")
    result = patched(result, {
      offsetX: (annotation.offsetX ?? 0) + difference * (align === "center" ? 0.5 : 1)
    });
  return result;
}

export const editAnnotationDrawingControl: DrawingControlFamilyEdit = (input) => {
  const { original, currentPixel, startPixel } = input;
  if (!isAnnotationTool(original.name)) return undefined;
  const target = legacyTarget(original, input.target);
  const annotation = original.settings?.annotation ?? {};
  const recognized =
    (target.kind === "derived" && target.tool === original.name) ||
    (target.kind === "annotation" && original.name === "callout" && target.legacyHandle === 1) ||
    (target.kind === "anchor" && annotation.screenAnchored);
  if (!recognized) return undefined;
  if (
    !finitePixel(startPixel) ||
    !finitePixel(currentPixel) ||
    !Number.isFinite(input.width) ||
    !Number.isFinite(input.height) ||
    input.width <= 0 ||
    input.height <= 0
  )
    return null;
  if (currentPixel.x === startPixel.x && currentPixel.y === startPixel.y) return original;
  const geometry =
    input.geometry ??
    drawingGeometry(
      original,
      (point) => input.projection.pointToPixel(point),
      input.width,
      input.height,
      { ...(input.measureText ? { measureText: input.measureText } : {}), selected: true }
    );
  const layout = geometry?.annotation;
  if (!layout) return null;
  const dx = currentPixel.x - startPixel.x,
    dy = currentPixel.y - startPixel.y;
  let result: DrawingDraft | null | undefined;
  if (target.kind === "derived" && target.tool === "emoji") {
    const startRadius = Math.hypot(startPixel.x - layout.anchor.x, startPixel.y - layout.anchor.y);
    if (!startRadius) return null;
    if (target.role === "size") {
      const radius = Math.hypot(currentPixel.x - layout.anchor.x, currentPixel.y - layout.anchor.y);
      if (sameNumber(radius, startRadius)) return original;
      const fontSize = clamp(((original.settings?.fontSize ?? 32) * radius) / startRadius, 20, 100);
      if (sameNumber(fontSize, original.settings?.fontSize ?? 32)) return original;
      result = { ...original, settings: { ...original.settings, fontSize } };
    } else {
      const angle =
        Math.atan2(currentPixel.y - layout.anchor.y, currentPixel.x - layout.anchor.x) -
        Math.atan2(startPixel.y - layout.anchor.y, startPixel.x - layout.anchor.x);
      if (sameNumber(normalizedAngle((angle * 180) / Math.PI), 0)) return original;
      result = patched(original, {
        rotation: normalizedAngle((annotation.rotation ?? 0) + (angle * 180) / Math.PI)
      });
    }
  } else if (target.kind === "derived" && target.tool === "table")
    result = tableEdit(input, layout, target);
  else if (target.kind === "derived" && target.tool === "signpost") {
    const offsetY = clamp((annotation.offsetY ?? -60) + dy, -4000, 4000);
    if (offsetY === (annotation.offsetY ?? -60)) return original;
    result = patched(original, { offsetY });
  } else if (
    (target.kind === "derived" && (target.tool === "text" || target.tool === "callout")) ||
    (target.kind === "annotation" && original.name === "callout")
  ) {
    if (!annotation.wrap) return null;
    result = widthEdit(input, layout);
  } else if (target.kind === "anchor" && annotation.screenAnchored) {
    if (target.index === 0) {
      const screenX = clamp((annotation.screenX ?? 0.5) + dx / input.width, 0, 1);
      const screenY = clamp((annotation.screenY ?? 0.3) + dy / input.height, 0, 1);
      if (
        sameNumber(screenX, annotation.screenX ?? 0.5) &&
        sameNumber(screenY, annotation.screenY ?? 0.3)
      )
        return original;
      result = patched(original, { screenX, screenY });
    } else if (target.index === 1 && (original.name === "note" || original.name === "priceNote")) {
      const offsetX = clamp((annotation.offsetX ?? 0) + dx, -4000, 4000);
      const offsetY = clamp((annotation.offsetY ?? 0) + dy, -4000, 4000);
      if (
        sameNumber(offsetX, annotation.offsetX ?? 0) &&
        sameNumber(offsetY, annotation.offsetY ?? 0)
      )
        return original;
      result = patched(original, { offsetX, offsetY });
    }
  }
  return result === undefined ? undefined : result && validAnnotationEdit(result) ? result : null;
};
