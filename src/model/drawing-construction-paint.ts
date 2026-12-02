import type { DrawingDraft, PixelPoint } from "./types.js";
import type { DrawingProjector } from "./drawing-model.js";
import { drawingHandleIndices, drawingPointCount, isFreehandTool } from "./drawing-tool-policy.js";

/** Placement feedback does not depend on a family's minimum geometry or market data. */
export function paintDrawingConstruction(
  ctx: CanvasRenderingContext2D,
  drawing: DrawingDraft,
  project: DrawingProjector,
  handleRadius: number,
  projected?: readonly PixelPoint[],
  hasContour = false
): void {
  const points = projected ?? drawing.points.map(project);
  const finite = (point: PixelPoint | null | undefined): point is PixelPoint =>
    !!point && Number.isFinite(point.x) && Number.isFinite(point.y);
  const required = drawingPointCount(drawing.name);
  ctx.save();
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  ctx.strokeStyle = "#2962ff";
  ctx.lineWidth = 1;
  if (
    !isFreehandTool(drawing.name) &&
    ((required !== null && points.length < required) || !hasContour)
  ) {
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    points.forEach((point, index) => {
      if (!finite(point)) return;
      const previous = points[index - 1];
      if (finite(previous)) ctx.lineTo(point.x, point.y);
      else ctx.moveTo(point.x, point.y);
    });
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.fillStyle = "#131722";
  ctx.lineWidth = 2;
  for (const index of drawingHandleIndices(drawing.name, points.length)) {
    const point = points[index];
    if (!finite(point)) continue;
    ctx.beginPath();
    ctx.arc(point.x, point.y, handleRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}
