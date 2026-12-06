import type { ChartAdapter, DrawingSpace } from "../../charts/adapter.js";
import type { DrawingBinding, PixelPoint } from "../../model/types.js";

/** Legacy adapters can project only main; missing indicator bindings never fall back to price. */
export function resolveDrawingSpace(
  chart: ChartAdapter,
  binding?: DrawingBinding
): DrawingSpace | null {
  if (chart.retired) return null;
  if (chart.drawingSpace) return chart.drawingSpace(binding);
  if (binding || !chart.plotSize) return null;
  return {
    key: "main",
    generation: 0,
    bounds: { left: 0, top: 0, ...chart.plotSize() },
    precision: 2,
    minMove: 0.01,
    pointToPixel: (point) => chart.pointToPixel(point),
    pixelToPoint: (x, y, options) => chart.pixelToPoint(x, y, options)
  };
}

export function drawingSpaceContains(space: DrawingSpace, pixel: PixelPoint): boolean {
  const { left, top, width, height } = space.bounds;
  return pixel.x >= left && pixel.x < left + width && pixel.y >= top && pixel.y < top + height;
}

export function drawingSpaceAt(chart: ChartAdapter, pixel: PixelPoint): DrawingSpace | null {
  if (chart.retired) return null;
  if (chart.drawingSpaceAt) return chart.drawingSpaceAt(pixel.x, pixel.y);
  const space = resolveDrawingSpace(chart);
  return space && drawingSpaceContains(space, pixel) ? space : null;
}

export function currentDrawingSpace(
  chart: ChartAdapter,
  locked: DrawingSpace
): DrawingSpace | null {
  const current = resolveDrawingSpace(chart, locked.binding);
  return current?.key === locked.key && current.generation === locked.generation ? current : null;
}

export function localDrawingPixel(space: DrawingSpace, pixel: PixelPoint): PixelPoint {
  return { x: pixel.x - space.bounds.left, y: pixel.y - space.bounds.top };
}

/** Geometry operates in a pane-local rectangle, while the adapter contract stays absolute. */
export function localDrawingChart(chart: ChartAdapter, space: DrawingSpace): ChartAdapter {
  return {
    ...chart,
    plotSize: () => ({ width: space.bounds.width, height: space.bounds.height }),
    pointToPixel: (point) => {
      const pixel = space.pointToPixel(point);
      return pixel && localDrawingPixel(space, pixel);
    },
    pixelToPoint: (x, y, options) =>
      space.pixelToPoint(x + space.bounds.left, y + space.bounds.top, options)
  };
}
