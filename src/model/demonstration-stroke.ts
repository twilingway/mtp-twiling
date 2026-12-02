import type { DrawingPoint, PixelPoint } from "./types.js";

export function demonstrationAnchor(
  point: PixelPoint,
  unproject: (x: number, y: number) => DrawingPoint | null
): DrawingPoint | null {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  const anchor = unproject(point.x, point.y);
  return anchor && Number.isFinite(anchor.timestamp) && Number.isFinite(anchor.value)
    ? { timestamp: anchor.timestamp, value: anchor.value }
    : null;
}

/** Missing projections break a stroke rather than joining unrelated visible fragments. */
export function projectDemonstrationStroke(
  points: readonly DrawingPoint[],
  project: (point: DrawingPoint) => PixelPoint | null
): PixelPoint[][] {
  const segments: PixelPoint[][] = [];
  let segment: PixelPoint[] | undefined;
  for (const point of points) {
    const pixel = project(point);
    if (!pixel || !Number.isFinite(pixel.x) || !Number.isFinite(pixel.y)) {
      segment = undefined;
      continue;
    }
    if (!segment) {
      segment = [];
      segments.push(segment);
    }
    segment.push({ x: pixel.x, y: pixel.y });
  }
  return segments;
}
