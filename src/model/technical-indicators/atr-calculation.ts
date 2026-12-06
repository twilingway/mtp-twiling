import type { NumericValue, TechnicalBar } from "./types.js";
import { atr, trueRange } from "./calculations.js";
import { ema, sma } from "./primitives.js";
import { wma } from "./averages/windows.js";

/** Additional ATR smoothing leaves the independently reviewed Wilder calculation unchanged. */
export function atrWithSmoothing(
  bars: readonly TechnicalBar[],
  length = 14,
  smoothing: "RMA" | "SMA" | "EMA" | "WMA" = "RMA"
): NumericValue[] {
  if (smoothing === "RMA") return atr(bars, length);
  const range = trueRange(bars);
  switch (smoothing) {
    case "SMA":
      return sma(range, length);
    case "EMA":
      return ema(range, length);
    case "WMA":
      return wma(range, length);
    default:
      throw new RangeError("Invalid ATR smoothing");
  }
}
