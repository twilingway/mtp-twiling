import type { NumericSeries } from "./types.js";

/** Price decorations follow the last plotted sample; candle inspection keeps exact indexed nulls. */
export function lastFinitePlotValue(
  values: NumericSeries,
  rightIndex = values.length - 1
): number | undefined {
  for (let index = Math.min(values.length - 1, Math.floor(rightIndex)); index >= 0; index--) {
    const value = values[index];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return undefined;
}
