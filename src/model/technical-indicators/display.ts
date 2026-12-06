import type { TechnicalIndicatorInstance, TechnicalPlotStyle } from "./types.js";

export const TECHNICAL_PLOT_STYLES: readonly TechnicalPlotStyle[] = [
  "line",
  "line-breaks",
  "step-line",
  "step-line-breaks",
  "step-line-diamonds",
  "histogram",
  "cross",
  "area",
  "area-breaks",
  "columns",
  "circles",
  "horizontal-segments"
];

/** Display filters never alter the calculation or persisted visible toggle. */
export function technicalIndicatorVisibleOnInterval(
  instance: TechnicalIndicatorInstance,
  timeframe: string
): boolean {
  const unit = timeframe.endsWith("M")
    ? "months"
    : timeframe.endsWith("m")
      ? "minutes"
      : timeframe.endsWith("h")
        ? "hours"
        : timeframe.endsWith("d")
          ? "days"
          : timeframe.endsWith("w")
            ? "weeks"
            : timeframe.endsWith("s")
              ? "seconds"
              : timeframe.endsWith("R")
                ? "ranges"
                : undefined;
  if (!instance.visible || (unit !== undefined && instance.visibility?.[unit] === false))
    return false;
  const range = unit === undefined ? undefined : instance.visibilityRanges?.[unit];
  const count = Number.parseInt(timeframe, 10);
  return (
    range === undefined || (Number.isFinite(count) && count >= range.min && count <= range.max)
  );
}

export function technicalIndicatorPrecision(
  instance: TechnicalIndicatorInstance,
  fallback = 6
): number {
  return instance.display?.precision ?? fallback;
}
