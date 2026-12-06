import type { TechnicalIndicatorInstance } from "./technical-indicators/types.js";
import { getTechnicalIndicatorDefinition } from "./technical-indicators/definitions.js";
import { drawingToolbarSettings } from "./drawing-toolbar.js";
import type { ChartSettings, IndicatorFlags, IndicatorKey, ChartEngine } from "./types.js";
import type { IndicatorCrosshairValue } from "./indicator-crosshair-values.js";

export interface IndicatorTooltipGroup {
  id: string;
  title: string;
  precision?: number;
  pricePrecision: boolean;
  values: readonly (IndicatorCrosshairValue & { title: string })[];
}

export function indicatorTooltipGroups(
  paneKey: string,
  engine: ChartEngine,
  instances: readonly TechnicalIndicatorInstance[],
  technical: readonly IndicatorCrosshairValue[],
  legacy: readonly IndicatorCrosshairValue[],
  flags: IndicatorFlags,
  settings: ChartSettings
): IndicatorTooltipGroup[] {
  if (drawingToolbarSettings(settings).indicatorsHidden) return [];
  const groups: IndicatorTooltipGroup[] = [];
  for (const instance of instances) {
    const pane = instance.pane.kind === "overlay" ? "price" : `pane:${instance.pane.id}`,
      definition = getTechnicalIndicatorDefinition(instance.definitionId),
      values = technical.filter((value) => value.instanceId === instance.id);
    if (
      pane !== paneKey ||
      !instance.visible ||
      instance.display?.crosshairValues === false ||
      definition?.status !== "computed" ||
      !values.length
    )
      continue;
    groups.push({
      id: instance.id,
      title: definition.shortTitle,
      ...(instance.display?.precision !== undefined
        ? { precision: instance.display.precision }
        : definition.presentation?.precisionPolicy === "legacy-fixed-6"
          ? { precision: 6 }
          : {}),
      pricePrecision:
        instance.definitionId === "atr" ||
        definition.presentation?.precisionPolicy === "native-price",
      values: values.map((value) => ({
        ...value,
        title:
          definition.outputs.find((output) => output.id === value.outputId)?.title ?? value.outputId
      }))
    });
  }
  const names: Record<IndicatorKey, string> = {
    ma: "MA",
    ema: "EMA",
    volume: "VOL",
    mtpAll: "MTP 0–640",
    mtp160: "MTP 0–160",
    mtp440: "MTP 160–440",
    mtp640: "MTP 440–640"
  };
  for (const key of Object.keys(names) as IndicatorKey[]) {
    const pane = key === "volume" && engine === "kline" ? "legacy:volume" : "price",
      values = legacy.filter((value) => value.instanceId === key);
    if (
      pane !== paneKey ||
      !flags[key] ||
      settings.indicatorOptions?.[key]?.crosshairValues === false ||
      (key === "mtpAll" && settings.mtpAllHidden) ||
      !values.length
    )
      continue;
    groups.push({
      id: key,
      title: names[key],
      pricePrecision: key !== "volume",
      values: values.map((value) => ({ ...value, title: value.outputId }))
    });
  }
  return groups;
}

/** Keep cards inside the active plot band, including small and collapsed panes. */
export function placeIndicatorTooltip(
  anchor: { x: number; y: number },
  pane: { top: number; width: number; height: number },
  card: { width: number; height: number }
) {
  const width = Math.min(card.width, pane.width),
    height = Math.min(card.height, pane.height),
    right = Math.max(0, pane.width - width),
    bottom = Math.max(pane.top, pane.top + pane.height - height);
  return {
    left: Math.max(
      0,
      Math.min(right, anchor.x + 12 <= right ? anchor.x + 12 : anchor.x - width - 12)
    ),
    top: Math.max(
      pane.top,
      Math.min(bottom, anchor.y - 12 >= pane.top + height ? anchor.y - height - 12 : anchor.y + 12)
    ),
    width,
    maxHeight: Math.max(0, Math.min(260, pane.height))
  };
}
