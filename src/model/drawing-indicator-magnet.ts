import type { Candle, DrawingPoint, PixelPoint } from "./types.js";
import type { MagnetMode } from "./drawing-toolbar.js";

type TimedSample = { readonly timestamp: number };

function lowerBound(data: readonly TimedSample[], timestamp: number): number {
  let low = 0,
    high = data.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (data[middle]!.timestamp < timestamp) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function drawingVolumeSample(data: readonly Candle[], timestamp: number): number | null {
  const bar = data[lowerBound(data, timestamp)];
  return bar?.timestamp === timestamp && Number.isFinite(bar.volume) ? bar.volume : null;
}

/** Read the selected plotted output only. Exact null gaps never borrow a neighbouring sample. */
export function snapIndicatorDrawingPoint(
  raw: DrawingPoint,
  pixel: PixelPoint,
  data: readonly TimedSample[],
  sampleAt: (timestamp: number) => number | null | undefined,
  project: (point: DrawingPoint) => PixelPoint | null,
  mode: MagnetMode,
  threshold = 10
): DrawingPoint {
  if (mode === "off") return raw;
  let timestamp = raw.timestamp,
    value = sampleAt(timestamp);
  if (value == null || !Number.isFinite(value)) {
    const index = lowerBound(data, timestamp);
    // Future plotted offsets are read at their exact timestamp above, never at the last candle.
    if (!index || index === data.length || data[index]?.timestamp === timestamp) return raw;
    const left = data[index - 1]!,
      right = data[index]!;
    timestamp =
      timestamp - left.timestamp < right.timestamp - timestamp ? left.timestamp : right.timestamp;
    value = sampleAt(timestamp);
  }
  if (value == null || !Number.isFinite(value)) return raw;
  const point = { timestamp, value },
    mapped = project(point);
  if (!mapped || !Number.isFinite(mapped.x) || !Number.isFinite(mapped.y)) return raw;
  return mode === "strong" || Math.hypot(mapped.x - pixel.x, mapped.y - pixel.y) <= threshold
    ? point
    : raw;
}
