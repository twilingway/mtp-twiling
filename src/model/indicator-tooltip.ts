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
    if (key.startsWith("mtp")) continue;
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

/** Estimate a compact values-only bubble without a fixed card width. */
export function indicatorTooltipSize(values: readonly string[], availableWidth: number) {
  const widths = values.map((value) => Math.max(12, value.length * 7)),
    width = Math.min(
      Math.max(0, availableWidth - 8),
      14 + widths.reduce((a, b) => a + b, 0) + Math.max(0, widths.length - 1) * 6
    ),
    contentWidth = Math.max(0, width - 14);
  let rows = 1,
    used = 0;
  for (const item of widths) {
    const next = used ? used + 6 + item : item;
    if (used && next > contentWidth) {
      rows++;
      used = item;
    } else used = next;
  }
  return { width, height: 10 + rows * 16 + (rows - 1) * 2 };
}

/** Keep bubbles inside the active plot band, including collapsed panes. */
export function placeIndicatorTooltip(
  anchor: { x: number; y: number },
  pane: { top: number; width: number; height: number },
  card: { width: number; height: number },
  occupied: readonly { left: number; top: number; width: number; maxHeight: number }[] = []
) {
  const width = Math.min(card.width, pane.width),
    height = Math.min(card.height, pane.height),
    right = Math.max(0, pane.width - width),
    bottom = Math.max(pane.top, pane.top + pane.height - height),
    top = Math.max(pane.top, Math.min(bottom, anchor.y - height / 2)),
    preferred = Math.max(
      0,
      Math.min(right, anchor.x + 12 <= right ? anchor.x + 12 : anchor.x - width - 12)
    ),
    overlaps = (left: number) =>
      occupied.some(
        (other) =>
          top < other.top + other.maxHeight + 4 &&
          top + height + 4 > other.top &&
          left < other.left + other.width + 6 &&
          left + width + 6 > other.left
      ),
    candidates = [
      preferred,
      anchor.x - width - 12,
      ...occupied.flatMap((other) => [other.left + other.width + 6, other.left - width - 6]),
      0,
      right
    ],
    left =
      candidates.find(
        (candidate) => candidate >= 0 && candidate <= right && !overlaps(candidate)
      ) ?? preferred;
  return {
    left,
    top,
    width,
    maxHeight: Math.max(0, height)
  };
}

interface TooltipBox {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
}

const nearY = (a: TooltipBox, b: TooltipBox) =>
  a.top < b.top + b.maxHeight + 4 && a.top + a.maxHeight + 4 > b.top;

function tooltipRows(boxes: readonly TooltipBox[]): number[][] {
  const rows: number[][] = [],
    pending = new Set(boxes.map((_, index) => index));
  while (pending.size) {
    const seed = pending.values().next().value!;
    const cluster = [seed];
    pending.delete(seed);
    for (let cursor = 0; cursor < cluster.length; cursor++)
      for (const index of pending)
        if (nearY(boxes[cluster[cursor]!]!, boxes[index]!)) {
          cluster.push(index);
          pending.delete(index);
        }
    cluster.sort((a, b) => a - b);
    rows.push(cluster);
  }
  return rows;
}

/** Includes nearby non-colliding boxes so widening a merged strip cannot obscure a neighbor. */
export function indicatorTooltipCollisionRows(boxes: readonly TooltipBox[]): number[][] {
  return tooltipRows(boxes).filter((cluster) =>
    cluster.some((index, i) =>
      cluster.slice(i + 1).some((other) => {
        const a = boxes[index]!,
          b = boxes[other]!;
        return nearY(a, b) && a.left < b.left + b.width + 6 && a.left + a.width + 6 > b.left;
      })
    )
  );
}

/** Repack a colliding row as a whole; a greedy first placement can strand usable space. */
export function separateIndicatorTooltips(
  width: number,
  boxes: readonly TooltipBox[]
): TooltipBox[] {
  const result = boxes.map((box) => ({ ...box }));
  for (const cluster of indicatorTooltipCollisionRows(boxes)) {
    const total =
      cluster.reduce((sum, index) => sum + result[index]!.width, 0) + (cluster.length - 1) * 6;
    if (total > width) continue;
    let left = Math.max(
      0,
      Math.min(width - total, Math.min(...cluster.map((index) => result[index]!.left)))
    );
    for (const index of cluster) {
      result[index]!.left = left;
      left += result[index]!.width + 6;
    }
  }
  return result;
}
