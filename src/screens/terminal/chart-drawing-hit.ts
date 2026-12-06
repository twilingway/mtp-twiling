import { hitDrawing, drawingLayer } from "../../model/drawing-model.js";
import { annotationMeasureText } from "../../model/drawing-annotation-measure.js";
import type { PixelPoint } from "../../model/types.js";
import type { TerminalController } from "./controller.js";
import { visibleDrawings } from "./visible-drawings.js";
import { drawingMarketContext } from "./drawing-market-context.js";
import { drawingToolSupportsBinding } from "../../model/drawing-binding-policy.js";
import {
  drawingSpaceAt,
  resolveDrawingSpace,
  localDrawingChart,
  localDrawingPixel
} from "./drawing-space.js";

/** Resolve semantic controls against the same market projection used for the contour. */
export function findChartDrawing(controller: TerminalController, pixel: PixelPoint, touch = false) {
  const chart = controller.chart;
  if (!chart) return null;
  const pane = drawingSpaceAt(chart, pixel);
  if (!pane) return null;
  const current = controller.getSnapshot();
  const drawings = visibleDrawings(current);
  for (const layer of ["front", "back"] as const)
    for (const drawing of [...drawings].reverse()) {
      if (
        drawingLayer(drawing) !== layer ||
        !drawingToolSupportsBinding(drawing.name, drawing.binding)
      )
        continue;
      const space = resolveDrawingSpace(chart, drawing.binding);
      if (!space || space.key !== pane.key) continue;
      const local = localDrawingChart(chart, space),
        size = local.plotSize();
      const market = drawingMarketContext(controller, space);
      const hit = hitDrawing(
        [drawing],
        localDrawingPixel(space, pixel),
        (point) => local.pointToPixel(point),
        size.width,
        size.height,
        touch ? 22 : 10,
        {
          inverse: (x, y) => local.pixelToPoint(x, y, { continuousTime: true }),
          selectedId: current.selectedObject,
          market,
          hoveredId: current.hoveredDrawingId ?? null,
          measureText: annotationMeasureText,
          formatPrice: market.formatPrice ?? String
        }
      );
      if (hit)
        return {
          ...hit,
          ...(hit.controlPixel
            ? {
                controlPixel: {
                  x: hit.controlPixel.x + space.bounds.left,
                  y: hit.controlPixel.y + space.bounds.top
                }
              }
            : {})
        };
    }
  return null;
}
