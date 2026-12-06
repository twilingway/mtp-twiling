import type { Candle, IndicatorFlags, ChartSettings, IndicatorKey } from "../model/types.js";
import type { IndicatorCrosshairValue } from "../model/indicator-crosshair-values.js";
import { MTP_DEFINITIONS } from "../model/mtp.js";
import type { MtpModel } from "../model/mtp.js";
import { ohlcCandleIndex } from "../model/ohlc-legend.js";
import { volumeAverageSettings } from "../model/volume-average.js";

/** Read the engine's existing series and MTP prefix cache; never recalculate history on hover. */
export function legacyCrosshairValues(
  data: readonly Candle[],
  timestamp: number,
  flags: IndicatorFlags,
  settings: ChartSettings,
  model: MtpModel,
  native: (key: "ma" | "ema" | "volumeAverage", index: number) => number | null
): IndicatorCrosshairValue[] {
  const index = ohlcCandleIndex(data, timestamp),
    values: IndicatorCrosshairValue[] = [];
  const add = (key: IndicatorKey, outputId: string, value: number | null, color: string) =>
    values.push({
      instanceId: key,
      outputId,
      value: value !== null && Number.isFinite(value) ? value : null,
      color: settings.indicatorOptions?.[key]?.color ?? color
    });
  for (const [key, color] of [
    ["ma", "#ddad56"],
    ["ema", "#7b8fff"]
  ] as const)
    if (flags[key])
      add(key, key === "ma" ? "SMA 20" : "EMA 50", index < 0 ? null : native(key, index), color);
  if (flags.volume) {
    add("volume", "VOL", data[index]?.volume ?? null, "#7b8fff");
    const average = volumeAverageSettings(settings);
    if (average.enabled)
      add(
        "volume",
        `SMA ${average.period}`,
        index < 0 ? null : native("volumeAverage", index),
        "#7b8fff"
      );
  }
  for (const [key, definition] of Object.entries(MTP_DEFINITIONS) as [
    keyof typeof MTP_DEFINITIONS,
    (typeof MTP_DEFINITIONS)[keyof typeof MTP_DEFINITIONS]
  ][])
    if (flags.mtpAll || flags[key])
      for (const period of definition.periods)
        add(
          flags.mtpAll ? "mtpAll" : key,
          `SMA ${period}`,
          index < 0 ? null : model.sma(index, period),
          definition.color
        );
  return values;
}
