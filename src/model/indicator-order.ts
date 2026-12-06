import type { ChartSettings, IndicatorKey } from "./types.js";

/** Back to front; absent custom order retains the original legend and renderer paths. */
export const DEFAULT_LEGACY_INDICATOR_ORDER: readonly IndicatorKey[] = [
  "volume",
  "mtpAll",
  "mtp640",
  "mtp440",
  "mtp160",
  "ma",
  "ema"
];

export function isLegacyIndicatorOrder(value: unknown): value is IndicatorKey[] {
  return (
    Array.isArray(value) &&
    value.length <= DEFAULT_LEGACY_INDICATOR_ORDER.length &&
    value.every((key: unknown) => DEFAULT_LEGACY_INDICATOR_ORDER.includes(key as IndicatorKey)) &&
    new Set(value).size === value.length
  );
}

/** Partial saved lists are completed so a later enabled indicator has a stable position. */
export function orderedLegacyIndicators(settings: ChartSettings): IndicatorKey[] {
  const saved = settings.indicatorOrder ?? [];
  return [...saved, ...DEFAULT_LEGACY_INDICATOR_ORDER.filter((key) => !saved.includes(key))];
}

export function reorderLegacyIndicators(
  settings: ChartSettings,
  moved: IndicatorKey,
  target: IndicatorKey,
  placement: "before" | "after" = "before"
): ChartSettings {
  if (moved === target) return settings;
  const previous = orderedLegacyIndicators(settings),
    next = previous.filter((key) => key !== moved),
    position = next.indexOf(target);
  if (position < 0 || !previous.includes(moved)) return settings;
  next.splice(position + (placement === "after" ? 1 : 0), 0, moved);
  return next.every((key, index) => previous[index] === key)
    ? settings
    : { ...settings, indicatorOrder: next };
}

/** Negative SDK levels keep legacy overlays underneath the primary price series. */
export function legacyIndicatorZLevel(settings: ChartSettings, key: IndicatorKey): number {
  return -100 + orderedLegacyIndicators(settings).indexOf(key);
}
