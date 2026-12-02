import { hitDrawing } from "../../model/drawing-model.js";
import { annotationMeasureText } from "../../model/drawing-annotation-measure.js";
import type { PixelPoint } from "../../model/types.js";
import type { TerminalController } from "./controller.js";
import { visibleDrawings } from "./visible-drawings.js";
import { drawingMarketContext } from "./drawing-market-context.js";

/** Resolve semantic controls against the same market projection used for the contour. */
export function findChartDrawing(controller: TerminalController, pixel: PixelPoint, touch = false) {
  const chart = controller.chart;
  if (!chart) return null;
  const size = chart.plotSize();
  if (pixel.x < 0 || pixel.y < 0 || pixel.x > size.width || pixel.y > size.height) return null;
  const current = controller.getSnapshot(),
    market = drawingMarketContext(controller);
  return hitDrawing(
    visibleDrawings(current),
    pixel,
    (point) => chart.pointToPixel(point),
    size.width,
    size.height,
    touch ? 22 : 10,
    {
      inverse: (x, y) => chart.pixelToPoint(x, y, { continuousTime: true }),
      selectedId: current.selectedObject,
      market,
      hoveredId: current.hoveredDrawingId ?? null,
      measureText: annotationMeasureText,
      formatPrice: market.formatPrice ?? String
    }
  );
}
