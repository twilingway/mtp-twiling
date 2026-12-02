import type { DrawingPoint } from "../model/types.js";
import { timeForLogical } from "../model/intervals/projected-time.js";
import { continuousTimeForLogical } from "../model/intervals/continuous-time.js";

export interface DrawingInverseOptions {
  continuousTime?: boolean;
}

export function createDrawingInverse(
  data: () => readonly { readonly timestamp: number }[],
  intervalMs: number | null,
  size: () => { width: number; height: number } | null | undefined,
  native: (x: number, y: number) => [number | null | undefined, number | null | undefined],
  coordinate: (index: number) => number | null | undefined
): (x: number, y: number, options?: DrawingInverseOptions) => DrawingPoint | null {
  return (x, y, options) => {
    const plot = size();
    if (
      !plot ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      x < 0 ||
      x > plot.width ||
      y < 0 ||
      y > plot.height
    )
      return null;
    const [nativeIndex, value] = native(x, y);
    let index = nativeIndex;
    if (index == null || value == null || !Number.isFinite(index) || !Number.isFinite(value))
      return null;
    if (options?.continuousTime) {
      // Both SDKs round inverse X to a bar. Recover its fractional position from native centers.
      const base = Math.round(index),
        center = coordinate(base);
      if (center == null || !Number.isFinite(center)) return null;
      let step = 1,
        adjacent = coordinate(base + step);
      if (adjacent == null || !Number.isFinite(adjacent) || adjacent === center) {
        step = -1;
        adjacent = coordinate(base + step);
      }
      if (adjacent == null || !Number.isFinite(adjacent) || adjacent === center) return null;
      index = base + ((x - center) * step) / (adjacent - center);
    }
    const timestamp = options?.continuousTime
      ? continuousTimeForLogical(data(), index, intervalMs)
      : timeForLogical(data(), index, intervalMs);
    return timestamp == null ? null : { timestamp, value };
  };
}
