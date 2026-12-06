import type { Chart, Indicator } from "klinecharts";
import type { Candle } from "../model/types.js";

export function klineCrosshairCandle(event: unknown, data: readonly Candle[]): Candle | null {
  const index =
    event &&
    typeof event === "object" &&
    "realDataIndex" in event &&
    typeof event.realDataIndex === "number"
      ? event.realDataIndex
      : -1;
  return data[index] ?? null;
}

export function klineIndicatorValue(
  chart: Chart,
  key: "ma" | "ema" | "volumeAverage",
  index: number
): number | null {
  const pane = key === "volumeAverage" ? "volume_pane" : "candle_pane",
    name = key === "ma" ? "MA" : key === "ema" ? "EMA" : "VOL",
    indicator = chart.getIndicatorByPaneId(pane, name) as Indicator | null,
    sample: unknown = indicator?.result[index],
    field = key === "ema" ? "ema1" : "ma1";
  if (!sample || typeof sample !== "object" || !(field in sample)) return null;
  const value: unknown = (sample as Record<string, unknown>)[field];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export const klineValueReader =
  (chart: Chart) => (key: "ma" | "ema" | "volumeAverage", index: number) =>
    klineIndicatorValue(chart, key, index);
