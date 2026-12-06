import type { Candle, ChartSettings, IndicatorFlags, IndicatorKey, MarketRow } from "./types.js";
import type { IndicatorCrosshairValue } from "./indicator-crosshair-values.js";
import type { TechnicalIndicatorInstance } from "./technical-indicators/types.js";
import type { TechnicalPanePreference } from "./technical-indicator-layout.js";
import { getTechnicalIndicatorDefinition } from "./technical-indicators/definitions.js";
import { scalarMtpPeriods } from "./technical-indicators/scalar-mtp.js";
import { technicalIndicatorVisibleOnInterval } from "./technical-indicators/display.js";
import { technicalIndicatorGroups } from "./technical-indicator-layout.js";
import { indicatorLegendKeys, indicatorShown } from "./indicator-legend.js";
import { drawingToolbarSettings } from "./drawing-toolbar.js";
import { MTP_COMBINED_PERIODS, MTP_DEFINITIONS } from "./mtp.js";
import { volumeAverageSettings } from "./volume-average.js";
import { ohlcCandleIndex } from "./ohlc-legend.js";

export interface DataWindowOutput {
  id: string;
  label: string;
  value: number | null;
  color: string;
}
export interface DataWindowGroup {
  id: string;
  legacyKey?: IndicatorKey;
  title: string;
  hidden: boolean;
  intervalFiltered?: boolean;
  digits: number;
  outputs: readonly DataWindowOutput[];
}
interface DataWindowOptions {
  settings: ChartSettings;
  flags: IndicatorFlags;
  instances: readonly TechnicalIndicatorInstance[];
  layout?: readonly TechnicalPanePreference[] | undefined;
  timeframe: string;
  priceDigits: number;
}

const finite = (value: number | null | undefined): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/** A missing selected bar must never silently become the latest bar. */
export function dataWindowSelection(candles: readonly Candle[], crosshair: number | null) {
  const timestamp = crosshair ?? candles.at(-1)?.timestamp;
  return {
    timestamp: timestamp !== undefined && Number.isFinite(timestamp) ? timestamp : null,
    index: timestamp === undefined ? -1 : ohlcCandleIndex(candles, timestamp)
  };
}

/** This comparison belongs to the latest quote, independently of the inspected candle. */
export function dataWindowDailyChange(row?: MarketRow) {
  if (!row || row.availability !== "available") return { change: null, percent: null };
  return { change: finite(row.change), percent: finite(row.changePercent) };
}

export function formatDataWindowNumber(
  value: number | null,
  digits: number,
  locale: string,
  signed = false
) {
  if (value === null || !Number.isFinite(value)) return "—";
  const precision = Math.min(20, Math.max(0, Math.floor(digits)));
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
    signDisplay: signed ? "exceptZero" : "auto"
  }).format(Object.is(value, -0) ? 0 : value);
}

/** Read already calculated outputs only; chart visibility does not discard configured headers. */
export function dataWindowIndicatorGroups(
  options: DataWindowOptions,
  technical: readonly IndicatorCrosshairValue[],
  legacy: readonly IndicatorCrosshairValue[]
): DataWindowGroup[] {
  const { settings, flags, instances, layout, timeframe, priceDigits } = options,
    globallyHidden = drawingToolbarSettings(settings).indicatorsHidden,
    values = new Map(
      [...technical, ...legacy].map((value) => [`${value.instanceId}/${value.outputId}`, value])
    ),
    output = (id: string, outputId: string, label: string, color: string): DataWindowOutput => {
      const sample = values.get(`${id}/${outputId}`);
      return { id: outputId, label, value: finite(sample?.value), color: sample?.color ?? color };
    },
    names: Record<IndicatorKey, string> = {
      ma: "SMA 20",
      ema: "EMA 50",
      volume: "Volume",
      mtpAll: "MTP 0–640",
      mtp160: "MTP 0–160",
      mtp440: "MTP 160–440",
      mtp640: "MTP 440–640"
    },
    groups: DataWindowGroup[] = indicatorLegendKeys(settings, flags).map((key) => {
      const hidden = globallyHidden || !indicatorShown(settings, flags, key),
        color =
          settings.indicatorOptions?.[key]?.color ??
          (key === "ma" ? "#ddad56" : key.startsWith("mtp") ? "#1e90ff" : "#7b8fff"),
        average = volumeAverageSettings(settings),
        ids =
          key === "volume"
            ? ["VOL", ...(average.enabled ? [`SMA ${average.period}`] : [])]
            : key === "ma" || key === "ema"
              ? [names[key]]
              : (key === "mtpAll" ? MTP_COMBINED_PERIODS : MTP_DEFINITIONS[key].periods).map(
                  (period) => `SMA ${period}`
                );
      return {
        id: key,
        legacyKey: key,
        title: names[key],
        hidden,
        digits: key === "volume" ? 2 : priceDigits,
        outputs: hidden ? [] : ids.map((id) => output(key, id, id === "VOL" ? "Volume" : id, color))
      };
    });
  for (const pane of technicalIndicatorGroups(instances, layout))
    for (const instance of pane.instances) {
      const definition = getTechnicalIndicatorDefinition(instance.definitionId);
      if (definition?.status !== "computed") continue;
      const input = instance.input;
      const activeOutputs =
        instance.definitionId === "mtp"
          ? new Set(scalarMtpPeriods(instance.params.preset).map((period) => `sma-${period}`))
          : null;
      const source = input && instances.find((item) => item.id === input.instanceId);
      const sourceDefinition = source && getTechnicalIndicatorDefinition(source.definitionId);
      const sourceTitle = input
        ? `${sourceDefinition?.status === "computed" ? sourceDefinition.shortTitle : "?"} [${input.instanceId.slice(0, 8)}] · ${input.outputId}`
        : "";
      const hidden = globallyHidden || !technicalIndicatorVisibleOnInterval(instance, timeframe),
        params =
          instance.definitionId === "atr"
            ? { length: instance.params.length, smoothing: instance.params.smoothing ?? "RMA" }
            : instance.params,
        inputs = [
          sourceTitle,
          ...Object.entries(params)
            .filter(([key]) => !input || key !== "source")
            .map(([, value]) => value)
            .filter((value) => typeof value === "number" || typeof value === "string")
        ]
          .filter((value) => value !== "")
          .join(", "),
        policy =
          definition.presentation?.precisionPolicy ??
          (instance.definitionId === "atr" ? "native-price" : undefined);
      groups.push({
        id: instance.id,
        title: [definition.shortTitle, inputs].filter(Boolean).join(" "),
        hidden,
        ...(instance.visible && !technicalIndicatorVisibleOnInterval(instance, timeframe)
          ? { intervalFiltered: true }
          : {}),
        digits:
          instance.display?.precision ??
          (policy === "native-price" ? priceDigits : policy === "legacy-fixed-6" ? 6 : 2),
        outputs: hidden
          ? []
          : definition.outputs
              .filter((item) => !activeOutputs || activeOutputs.has(item.id))
              .map((item) =>
                output(
                  instance.id,
                  item.id,
                  item.title,
                  instance.styles?.[item.id]?.color ?? item.color
                )
              )
      });
    }
  return groups;
}
