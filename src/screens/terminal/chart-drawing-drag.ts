import { drawingDragPixels, editDrawingAnchors } from "../../model/drawing-anchor-edit.js";
import { roundPriceToStep } from "../../charts/price-format.js";
import { isAnnotationTool } from "../../model/drawing-annotation.js";
import { drawingGeometry } from "../../model/drawing-model.js";
import { isDrawing } from "../../model/backup-format.js";
import type { DrawingAnnotationSettings } from "../../model/types.js";
import { editDrawingControl } from "../../model/drawing-control-edit.js";
import { annotationMeasureText } from "../../model/drawing-annotation-measure.js";
import type { DrawingEditTarget } from "../../model/drawing-control-types.js";
import type { DrawingDataContext } from "../../model/drawing-study-geometry.js";
import type { ChartAdapter, DrawingSpace } from "../../charts/adapter.js";
import {
  resolveDrawingSpace,
  localDrawingChart,
  localDrawingPixel,
  currentDrawingSpace
} from "./drawing-space.js";
import type {
  ChartEngine,
  Drawing,
  DrawingDraft,
  DrawingPoint,
  PixelPoint
} from "../../model/types.js";

export function annotationScreenSettings(
  drawing: DrawingDraft,
  chart: ChartAdapter | null
): Partial<DrawingAnnotationSettings> {
  if (!chart || !drawing.points[0]) return { screenX: 0.5, screenY: 0.3 };
  const space = resolveDrawingSpace(chart, drawing.binding);
  if (!space) return { screenX: 0.5, screenY: 0.3 };
  chart = localDrawingChart(chart, space);
  const first = chart.pointToPixel(drawing.points[0]),
    size = chart.plotSize();
  if (!first) return { screenX: 0.5, screenY: 0.3 };
  const body = drawingGeometry(
    drawing,
    (point) => chart.pointToPixel(point),
    size.width,
    size.height,
    { selected: true }
  )?.annotation?.body;
  const width = drawing.name === "table" && body ? body.right - body.left : 0,
    height = drawing.name === "table" && body ? body.bottom - body.top : 0;
  const second = drawing.points[1] && chart.pointToPixel(drawing.points[1]);
  return {
    screenX: Math.max(0, Math.min(1, first.x / Math.max(1, size.width - width))),
    screenY: Math.max(0, Math.min(1, first.y / Math.max(1, size.height - height))),
    ...(second && { offsetX: second.x - first.x, offsetY: second.y - first.y })
  };
}

export interface DrawingDrag {
  id: string;
  pointerId: number;
  target: DrawingEditTarget;
  controlPixel?: PixelPoint;
  start: PixelPoint;
  original: Drawing;
  pixels: (PixelPoint | null)[];
  token: number;
  clone: boolean;
  cloneId: string | null;
  space?: DrawingSpace;
}

export function dragChartDrawing(
  active: DrawingDrag,
  pixel: PixelPoint,
  chart: ChartAdapter,
  drawingPoint: (
    pixel: PixelPoint,
    temporary: boolean,
    space?: DrawingSpace
  ) => DrawingPoint | null,
  step: number | null,
  market?: DrawingDataContext,
  engine?: ChartEngine
): Drawing | null {
  if (active.space) {
    const space = currentDrawingSpace(chart, active.space);
    if (!space) return null;
    return dragLocalChartDrawing(
      {
        ...active,
        start: localDrawingPixel(space, active.start),
        ...(active.controlPixel
          ? { controlPixel: localDrawingPixel(space, active.controlPixel) }
          : {}),
        pixels: active.pixels.map((point) => point && localDrawingPixel(space, point))
      },
      localDrawingPixel(space, pixel),
      localDrawingChart(chart, space),
      (point, temporary) =>
        drawingPoint(
          { x: point.x + space.bounds.left, y: point.y + space.bounds.top },
          temporary,
          space
        ),
      space.binding ? null : step,
      market,
      engine
    );
  }
  return dragLocalChartDrawing(active, pixel, chart, drawingPoint, step, market, engine);
}

function dragLocalChartDrawing(
  active: DrawingDrag,
  pixel: PixelPoint,
  chart: ChartAdapter,
  drawingPoint: (pixel: PixelPoint, temporary: boolean) => DrawingPoint | null,
  step: number | null,
  market?: DrawingDataContext,
  engine?: ChartEngine
): Drawing | null {
  if (![pixel.x, pixel.y, active.start.x, active.start.y].every(Number.isFinite)) return null;
  // Returning to the gesture origin restores its exact persisted representation.
  // Invalid moved projections still return null and preserve the last valid preview.
  if (pixel.x === active.start.x && pixel.y === active.start.y) return active.original;
  if (!active.clone) {
    const size = chart.plotSize();
    const target = active.target;
    const positional =
      target.kind !== "body" && !(target.kind === "derived" && target.tool === "emoji");
    const controlPixel = positional
      ? (active.controlPixel ??
        (target.kind === "anchor"
          ? drawingDragPixels(active.original.name, active.pixels, target.index, false)[
              target.index
            ]
          : null))
      : null;
    const pointPixel = controlPixel
      ? {
          x: controlPixel.x + pixel.x - active.start.x,
          y: controlPixel.y + pixel.y - active.start.y
        }
      : pixel;
    const solved = editDrawingControl({
      original: active.original,
      target,
      startPixel: controlPixel ?? active.start,
      currentPixel: pointPixel,
      snappedPoint: drawingPoint(pointPixel, false),
      projection: {
        pointToPixel: (point) => chart.pointToPixel(point),
        pixelToPoint: (x, y) => chart.pixelToPoint(x, y, { continuousTime: true })
      },
      width: size.width,
      height: size.height,
      measureText: annotationMeasureText,
      priceStep: step,
      ...(engine === "kline" ? { pixelTolerance: 0.75 } : {}),
      ...(market ? { market } : {})
    });
    if (solved !== undefined) {
      const candidate = solved && { ...solved, id: active.id };
      return isDrawing(candidate) ? candidate : null;
    }
    if (target.kind !== "body" && target.kind !== "annotation") return null;
  }
  const candidate = legacyDragChartDrawing(active, pixel, chart, drawingPoint, step);
  return isDrawing(candidate) ? candidate : null;
}

/** Temporary settings bridge is deliberately limited to tagged annotation handles. */
function legacyDragChartDrawing(
  active: DrawingDrag,
  pixel: PixelPoint,
  chart: ChartAdapter,
  drawingPoint: (pixel: PixelPoint, temporary: boolean) => DrawingPoint | null,
  step: number | null
): Drawing | null {
  const original = active.original,
    annotation = original.settings?.annotation;
  const handle = active.target.kind === "annotation" ? active.target.legacyHandle : -1;
  const delta = { x: pixel.x - active.start.x, y: pixel.y - active.start.y };
  const id = active.cloneId ?? active.id;
  const annotated = (patch: Partial<DrawingAnnotationSettings>): Drawing => ({
    ...original,
    id,
    settings: { ...original.settings, annotation: { ...annotation, ...patch } }
  });
  if (!active.clone && original.name === "signpost" && handle === 1)
    return annotated({
      offsetX: Math.max(-4000, Math.min(4000, (annotation?.offsetX ?? 0) + delta.x)),
      offsetY: Math.max(-4000, Math.min(4000, (annotation?.offsetY ?? -60) + delta.y))
    });
  if (
    !active.clone &&
    original.name === "table" &&
    Number.isInteger(handle) &&
    (handle === 1 || handle >= 100)
  ) {
    const size = chart.plotSize();
    const layout = drawingGeometry(
      original,
      (point) => chart.pointToPixel(point),
      size.width,
      size.height,
      { selected: true }
    )?.annotation;
    if (layout?.body) {
      const cells = annotation?.table?.cells ?? [
        ["", "", ""],
        ["", "", ""],
        ["", "", ""]
      ];
      const columns = layout.cells
        .filter((cell) => cell.row === 0)
        .map((cell) => cell.bounds.right - cell.bounds.left);
      const rows = layout.cells
        .filter((cell) => cell.column === 0)
        .map((cell) => cell.bounds.bottom - cell.bounds.top);
      const width = layout.body.right - layout.body.left,
        height = layout.body.bottom - layout.body.top;
      if (handle === 1)
        return annotated({
          width: Math.max(columns.length * 24, Math.min(1600, width + delta.x)),
          height: Math.max(rows.length * 16, Math.min(1200, height + delta.y))
        });
      const row = handle >= 200,
        index = handle - (row ? 200 : 100),
        sizes = row ? rows : columns;
      const first = sizes[index],
        next = sizes[index + 1],
        minimum = row ? 16 : 24;
      if (first !== undefined && next !== undefined) {
        const shift = Math.max(minimum - first, Math.min(next - minimum, row ? delta.y : delta.x));
        sizes[index] = first + shift;
        sizes[index + 1] = next - shift;
        return annotated({
          width,
          height,
          table: { cells, columnWidths: columns, rowHeights: rows }
        });
      }
    }
    return { ...original, id };
  }
  if (isAnnotationTool(original.name) && annotation?.screenAnchored) {
    const size = chart.plotSize();
    const body =
      original.name === "table"
        ? drawingGeometry(original, (point) => chart.pointToPixel(point), size.width, size.height, {
            selected: true
          })?.annotation?.body
        : null;
    const freeWidth = Math.max(1, size.width - (body ? body.right - body.left : 0)),
      freeHeight = Math.max(1, size.height - (body ? body.bottom - body.top : 0));
    return {
      ...original,
      id,
      settings: {
        ...original.settings,
        annotation: {
          ...annotation,
          screenX: Math.max(0, Math.min(1, (annotation.screenX ?? 0.5) + delta.x / freeWidth)),
          screenY: Math.max(0, Math.min(1, (annotation.screenY ?? 0.3) + delta.y / freeHeight))
        }
      }
    };
  }
  const pixels = drawingDragPixels(original.name, active.pixels, handle, active.clone);
  const points: DrawingPoint[] = [];
  for (const [index, point] of original.points.entries()) {
    if (!active.clone && handle >= 0 && handle !== index) {
      points.push(point);
      continue;
    }
    const start = pixels[index];
    if (!start) return null;
    const moved =
      !active.clone && handle >= 0
        ? drawingPoint({ x: start.x + delta.x, y: start.y + delta.y }, false)
        : chart.pixelToPoint(start.x + delta.x, start.y + delta.y, { continuousTime: true });
    if (!moved) return null;
    points.push(
      active.clone || handle < 0 ? moved : { ...moved, value: roundPriceToStep(moved.value, step) }
    );
  }
  const candidate: unknown = {
    ...original,
    id,
    points: editDrawingAnchors(
      original.name,
      original.points,
      points,
      active.clone ? -1 : handle,
      chart
    )
  };
  return isDrawing(candidate) ? candidate : null;
}

/** A clone returning to its origin disappears without ending the active gesture. */
export function drawingDragPreview(
  active: DrawingDrag,
  candidate: Drawing,
  current: readonly Drawing[]
): { drawings: Drawing[]; selectedObject: string } {
  const drawings =
    active.cloneId && candidate.id === active.id
      ? current.filter((drawing) => drawing.id !== active.cloneId)
      : current;
  return {
    drawings: drawings.some((drawing) => drawing.id === candidate.id)
      ? drawings.map((drawing) => (drawing.id === candidate.id ? candidate : drawing))
      : [...drawings, candidate],
    selectedObject: candidate.id
  };
}
