import type { DrawingDataContext } from "./drawing-study-geometry.js";
import type { DrawingPoint, PixelPoint } from "./types.js";
import { logicalForTime } from "./intervals/projected-time.js";
import { continuousTimeForLogical } from "./intervals/continuous-time.js";

/** Price and continuous logical bars; calendar gaps never introduce synthetic market bars. */
export function drawingAnchorDomain(context: DrawingDataContext = {}) {
  const candles = context.candles ?? [];
  const interval = context.intervalMs;
  const logical =
    candles.length > 0 &&
    (interval === null || (interval !== undefined && Number.isFinite(interval) && interval > 0));
  return {
    toDomain: (point: DrawingPoint): PixelPoint => {
      return {
        x: logical ? logicalForTime(candles, point.timestamp, interval) : point.timestamp,
        y: point.value
      };
    },
    fromDomain: (point: PixelPoint): DrawingPoint | null => {
      const timestamp = logical ? continuousTimeForLogical(candles, point.x, interval) : point.x;
      return timestamp !== null && Number.isFinite(timestamp) && Number.isFinite(point.y)
        ? { timestamp, value: point.y }
        : null;
    }
  };
}
