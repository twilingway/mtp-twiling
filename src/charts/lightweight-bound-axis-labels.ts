import type { DrawingBinding, DrawingPoint, PixelPoint } from "../model/types.js";
import type { DrawingSpace } from "./adapter.js";
import type { DrawingAxisFrame, DrawingAxisLabels } from "./drawing-axis-labels.js";

/** Prepare one physical pane using each label's own numeric owner and local axis coordinates. */
export function lightweightBoundAxisFrame(
  labels: DrawingAxisLabels | null,
  pane: DrawingSpace,
  resolve: (binding?: DrawingBinding) => DrawingSpace | null,
  fontSize: number
): DrawingAxisFrame {
  const pixels = new Map<DrawingPoint, PixelPoint>();
  const prices = (labels?.prices ?? []).flatMap((label) => {
    if (!label.binding) return [];
    const source = resolve(label.binding);
    if (!source || source.key !== pane.key) return [];
    const pixel = source.pointToPixel(label.point);
    if (!pixel) return [];
    const point = { ...label.point };
    pixels.set(point, { x: pixel.x - pane.bounds.left, y: pixel.y - pane.bounds.top });
    return [{ ...label, point }];
  });
  return {
    labels: labels ? { ...labels, prices, times: [] } : null,
    project: (point) => pixels.get(point) ?? null,
    projectTime: () => null,
    plotWidth: pane.bounds.width,
    plotHeight: pane.bounds.height,
    occupied: [],
    fontSize
  };
}
