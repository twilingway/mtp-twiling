import type { Chart, Indicator } from "klinecharts";
import type { PixelPoint } from "../model/types.js";
import type { ChartOptions, TechnicalPaneMetric } from "./adapter.js";
import { volumeAverageSettings } from "../model/volume-average.js";
import { drawingToolbarSettings } from "../model/drawing-toolbar.js";

/** Native conversion owns nonlinear scales and pane-local Y; the caller adds the current pane top. */
export function klineIndicatorPoint(
  chart: Chart,
  metric: TechnicalPaneMetric | undefined,
  index: number,
  value: number
): PixelPoint | null {
  if (!metric || typeof chart.convertToPixel !== "function") return null;
  const paneId =
    metric.key === "price"
      ? "candle_pane"
      : metric.key === "legacy:volume"
        ? "volume_pane"
        : `technical:${metric.key.slice(5)}`;
  if (metric.height <= 0 || !chart.getDom(paneId)) return null;
  const result = chart.convertToPixel({ dataIndex: index, value }, { paneId, absolute: false });
  const point = Array.isArray(result) ? result[0] : result;
  return typeof point?.x === "number" &&
    Number.isFinite(point.x) &&
    typeof point.y === "number" &&
    Number.isFinite(point.y)
    ? { x: point.x, y: metric.top + point.y }
    : null;
}

/** Read the existing VOL result only: no average calculation or nearest-candle substitution. */
export function klineLegacyVolumePoint(
  chart: Chart,
  options: ChartOptions,
  metrics: readonly TechnicalPaneMetric[],
  timestamp: number,
  outputId: string
): PixelPoint | null {
  if (
    !options.indicators.volume ||
    drawingToolbarSettings(options.settings).indicatorsHidden ||
    typeof chart.getIndicatorByPaneId !== "function"
  )
    return null;
  const average = volumeAverageSettings(options.settings),
    field =
      outputId === "VOL"
        ? "volume"
        : average.enabled && outputId === `SMA ${average.period}`
          ? "ma1"
          : null;
  if (!field || !Number.isFinite(timestamp)) return null;
  const indicator = chart.getIndicatorByPaneId("volume_pane", "VOL") as Indicator | null;
  if (!indicator || indicator.visible === false) return null;
  const bars = chart.getDataList();
  let left = 0,
    right = bars.length - 1;
  while (left <= right) {
    const index = Math.floor((left + right) / 2),
      time = bars[index]!.timestamp;
    if (time === timestamp) {
      const row: unknown = indicator.result[index];
      const value =
        row && typeof row === "object" ? (row as Record<string, unknown>)[field] : undefined;
      return typeof value === "number" && Number.isFinite(value)
        ? klineIndicatorPoint(
            chart,
            metrics.find((metric) => metric.key === "legacy:volume"),
            index,
            value
          )
        : null;
    }
    if (time < timestamp) left = index + 1;
    else right = index - 1;
  }
  return null;
}
