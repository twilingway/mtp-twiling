import type { Candle } from "../model/types.js";
import { technicalCrosshairValues } from "../model/indicator-crosshair-values.js";
import { priceStepDecimals } from "./price-format.js";
import { technicalIndicatorGroups } from "../model/technical-indicator-layout.js";
import type { TechnicalPanePreference } from "../model/technical-indicator-layout.js";
import { calculateIndicatorGraph } from "../model/technical-indicators/graph-calculation.js";
import {
  indicatorCalculationKey,
  isIndicatorOutputAvailable
} from "../model/technical-indicators/input-graph.js";
import { isVolumeDeltaStudy } from "../model/technical-indicators/catalog-expansion/volume-delta.js";
import { getTechnicalIndicatorDefinition } from "../model/technical-indicators/definitions.js";
import { isTechnicalIndicatorInstance } from "../model/technical-indicators/instances.js";
import { compilePresentation } from "../model/technical-indicators/presentation.js";
import { technicalIndicatorVisibleOnInterval } from "../model/technical-indicators/display.js";
import type {
  CompiledPresentationFill,
  CompiledPresentationPlot
} from "../model/technical-indicators/presentation-types.js";
import type { CompiledReferenceLevel } from "../model/technical-indicators/presentation-types.js";
import { compileTechnicalPriceRegions } from "./technical-calendar-paint.js";
import type { RenderedPriceDecoration } from "./technical-calendar-paint.js";
import { technicalPlotData } from "./technical-plot-offsets.js";
import { compileTechnicalMtpBatches } from "./technical-mtp-batch.js";
import type { TechnicalSupplementalInputs } from "./adapter.js";
import type { VisibleAverageRange } from "../model/technical-indicators/ta-batch-anchored.js";
import type {
  OutputStyle,
  TechnicalCalculationContext,
  TechnicalIndicatorInstance,
  TechnicalIndicatorResult
} from "../model/technical-indicators/types.js";

export interface TechnicalRenderOutput {
  key: string;
  instanceId: string;
  paneKey: string;
  outputId: string;
  kind: "line" | "histogram";
  style: OutputStyle & { opacity: number; lineStyle: "solid" | "dashed" | "dotted" };
  order: number;
  levels: readonly number[];
  timestamps: readonly number[];
  values: readonly (number | null)[];
  presentation?: CompiledPresentationPlot;
  precision?: number;
  priceScaleLabels?: boolean;
  valueVisible?: boolean;
  /** One native carrier paints this instance's complete MTP batch. */
  rasterBatchKey?: string;
}
export interface TechnicalRenderFill extends CompiledPresentationFill {
  readonly key: string;
  readonly instanceId: string;
  readonly paneKey: string;
  readonly order: number;
  readonly timestamps: readonly number[];
  readonly scalePlotKey: string;
}
export interface TechnicalRenderReference extends CompiledReferenceLevel {
  readonly key: string;
  readonly instanceId: string;
  readonly paneKey: string;
  readonly order: number;
  readonly timestamps: readonly number[];
}

type SupplementalKey = keyof TechnicalSupplementalInputs;
const auxiliaryStudyInputs: Partial<Record<string, readonly SupplementalKey[]>> = {
  "correlation-coefficient": ["correlationHistory"],
  "pivot-points-standard": ["priceLevelPeriods"],
  "multi-time-period-charts": ["priceLevelPeriods"],
  "booker-intraday-pivots": ["bookerPivotPeriods"],
  "booker-missed-pivots": ["bookerPivotPeriods"],
  "booker-ziv-ghost-pivots": ["bookerPivotPeriods"],
  seasonality: ["seasonalityHistory"],
  "price-target": ["priceTarget"],
  "auto-key-levels": ["priceLevelPeriods", "autoKeyLevelTrades"],
  "advance-decline-line": ["marketBreadth"],
  "advance-decline-ratio": ["marketBreadth"],
  "cumulative-volume-index": ["marketBreadth"]
};
const auxiliaryKeys = new Set(Object.values(auxiliaryStudyInputs).flatMap((keys) => keys ?? []));
/** Per-adapter cache, keyed by the independent asynchronous and viewport inputs used by a study. */
export class TechnicalRenderData {
  private outputs: readonly TechnicalRenderOutput[] = [];
  private bars: readonly Candle[] = [];
  private readonly cache = new Map<string, TechnicalIndicatorResult>();
  private readonly context: TechnicalCalculationContext | undefined;
  private visibleRange: VisibleAverageRange | undefined;
  private supplemental: TechnicalSupplementalInputs = {};
  private openInterestRevision = 0;
  private volumeRevision = 0;
  private intrabarRevision = 0;
  private readonly supplementalRevisions = new Map<SupplementalKey, number>();
  constructor(context?: TechnicalCalculationContext) {
    this.context = context ? { ...context } : undefined;
  }
  setData(bars: readonly Candle[]): void {
    this.bars = bars;
    this.cache.clear();
  }
  setSupplementalInputs(
    inputs: TechnicalSupplementalInputs,
    instrumentUid: string | null
  ): boolean {
    const { openInterest, volumeStudies } = inputs;
    const {
      correlationHistory,
      priceLevelPeriods,
      bookerPivotPeriods,
      seasonalityHistory,
      priceTarget,
      autoKeyLevelTrades,
      marketBreadth
    } = inputs.instrumentUid === instrumentUid ? inputs : {};
    const { turnover24Hours, intrabarVolume, relativeVolumePeriods, netVolumeTrades } =
      volumeStudies ?? {};
    const scoped: TechnicalSupplementalInputs = {
      ...(openInterest?.instrumentKey === instrumentUid ? { openInterest } : {}),
      ...(correlationHistory?.primaryUid === instrumentUid ? { correlationHistory } : {}),
      ...(priceLevelPeriods ? { priceLevelPeriods } : {}),
      ...(bookerPivotPeriods ? { bookerPivotPeriods } : {}),
      ...(seasonalityHistory ? { seasonalityHistory } : {}),
      ...(priceTarget?.forecast.instrumentKey === instrumentUid ? { priceTarget } : {}),
      ...(autoKeyLevelTrades?.instrumentKey === instrumentUid ? { autoKeyLevelTrades } : {}),
      ...(marketBreadth ? { marketBreadth } : {}),
      ...(volumeStudies
        ? {
            volumeStudies: {
              ...(relativeVolumePeriods ? { relativeVolumePeriods } : {}),
              ...(turnover24Hours?.instrumentKey === instrumentUid ? { turnover24Hours } : {}),
              ...(netVolumeTrades?.instrumentKey === instrumentUid ? { netVolumeTrades } : {}),
              ...(intrabarVolume?.instrumentKey === instrumentUid ? { intrabarVolume } : {})
            }
          }
        : {})
    };
    const interestChanged = scoped.openInterest !== this.supplemental.openInterest;
    const previousVolume = this.supplemental.volumeStudies;
    const volumeChanged =
      scoped.volumeStudies?.turnover24Hours !== previousVolume?.turnover24Hours ||
      scoped.volumeStudies?.relativeVolumePeriods !== previousVolume?.relativeVolumePeriods ||
      scoped.volumeStudies?.netVolumeTrades !== previousVolume?.netVolumeTrades;
    const intrabarChanged = scoped.volumeStudies?.intrabarVolume !== previousVolume?.intrabarVolume;
    let supplementalChanged = false;
    for (const key of auxiliaryKeys) {
      if (scoped[key] === this.supplemental[key]) continue;
      supplementalChanged = true;
      this.supplementalRevisions.set(key, (this.supplementalRevisions.get(key) ?? 0) + 1);
    }
    if (interestChanged) this.openInterestRevision++;
    if (volumeChanged) this.volumeRevision++;
    if (intrabarChanged) this.intrabarRevision++;
    this.supplemental = scoped;
    return interestChanged || volumeChanged || intrabarChanged || supplementalChanged;
  }
  setVisibleBars(first: number, last: number): boolean {
    const from = this.bars[Math.max(0, Math.ceil(first))]?.timestamp;
    const to = this.bars[Math.min(this.bars.length - 1, Math.floor(last))]?.timestamp;
    const next = from !== undefined && to !== undefined && from <= to ? { from, to } : undefined;
    if (next?.from === this.visibleRange?.from && next?.to === this.visibleRange?.to) return false;
    this.visibleRange = next;
    return true;
  }
  private externalCalculationKey(instance: TechnicalIndicatorInstance): unknown {
    return instance.definitionId === "open-interest"
      ? this.openInterestRevision
      : instance.definitionId === "relative-volume-at-time" ||
          instance.definitionId === "volume-24-hours" ||
          instance.definitionId === "net-volume"
        ? this.volumeRevision
        : isVolumeDeltaStudy(instance.definitionId)
          ? this.intrabarRevision
          : (auxiliaryStudyInputs[instance.definitionId]?.map(
              (key) => this.supplementalRevisions.get(key) ?? 0
            ) ?? null);
  }
  compile(
    instances: readonly TechnicalIndicatorInstance[],
    layout: readonly TechnicalPanePreference[] = []
  ) {
    const seen = new Set<string>();
    const valid = instances.filter(isTechnicalIndicatorInstance);
    const groups = technicalIndicatorGroups(valid, layout);
    const byId = new Map(valid.map((instance) => [instance.id, instance]));
    const revisions = new Map<string, readonly unknown[]>();
    const revision = (instance: TechnicalIndicatorInstance): readonly unknown[] => {
      const cached = revisions.get(instance.id);
      if (cached !== undefined) return cached;
      const upstream = instance.input ? byId.get(instance.input.instanceId) : undefined;
      const key = [
        instance.definitionId === "visible-average-price" ? this.visibleRange : null,
        this.externalCalculationKey(instance),
        upstream ? revision(upstream) : null
      ];
      revisions.set(instance.id, key);
      return key;
    };
    const context = this.context
      ? {
          ...this.context,
          ...this.supplemental,
          ...(this.visibleRange ? { visibleRange: this.visibleRange } : {}),
          ...(this.bars.at(-1)?.confirmed === undefined
            ? {}
            : { lastBarClosed: this.bars.at(-1)!.confirmed! })
        }
      : undefined;
    const results = valid.length
      ? calculateIndicatorGraph(valid, this.bars, context, (instance, calculate) => {
          const key = JSON.stringify([
            instance.id,
            indicatorCalculationKey(instance, valid),
            revision(instance)
          ]);
          seen.add(key);
          let result = this.cache.get(key);
          if (!result) {
            result = calculate();
            this.cache.set(key, result);
          }
          return result;
        })
      : new Map<string, TechnicalIndicatorResult>();
    const outputs: TechnicalRenderOutput[] = [];
    const fills: TechnicalRenderFill[] = [];
    const references: TechnicalRenderReference[] = [];
    const priceRegions: RenderedPriceDecoration[] = [];
    let order = 0;
    for (const group of groups)
      for (const instance of group.instances) {
        const definition = getTechnicalIndicatorDefinition(instance.definitionId);
        if (definition?.status !== "computed") continue;
        const instanceVisible =
          instance.visible &&
          technicalIndicatorVisibleOnInterval(instance, this.context?.chartInterval ?? "1m");
        const result = results.get(instance.id);
        if (!result) continue;
        if (instanceVisible && group.key === "price" && result.priceRegions?.length)
          priceRegions.push(
            ...compileTechnicalPriceRegions(
              result.priceRegions,
              definition.priceRegionStyles ?? [],
              instance.styles
            )
          );
        const plotted = instanceVisible ? technicalPlotData(result, this.context) : result;
        const descriptor =
          definition.presentation ??
          (Object.values(instance.styles ?? {}).some((style) => style.plotStyle)
            ? {
                renderVersion: 2 as const,
                plots: definition.outputs.map((output) => ({
                  id: output.id,
                  seriesKey: output.id,
                  geometry:
                    output.kind === "histogram"
                      ? { kind: "columns" as const, base: 0 as const }
                      : { kind: "line" as const, gaps: "legacy" as const },
                  color: { kind: "solid" as const, color: output.color },
                  width: 1 as const
                })),
                fills: [],
                hiddenSeries: []
              }
            : undefined);
        const presentation = descriptor
          ? compilePresentation(descriptor, {
              timestamps: plotted.timestamps,
              series: plotted.series,
              ...(instance.styles ? { styles: instance.styles } : {}),
              visible: instanceVisible,
              collapsed: group.preference?.collapsed ?? false
            })
          : undefined;
        if (
          presentation &&
          (presentation.plots.length !== definition.outputs.length ||
            definition.outputs.some(
              (output) =>
                !presentation.plots.some(
                  (plot) =>
                    plot.id === output.id &&
                    (plot.geometry.kind === "plot-style" ||
                      (plot.geometry.kind === "columns") === (output.kind === "histogram"))
                )
            ))
        )
          throw new RangeError("TA presentation plots must match declared visible outputs");
        for (const output of definition.outputs) {
          const outputActive =
            instance.definitionId !== "mtp" || isIndicatorOutputAvailable(instance, output.id);
          const custom = instance.styles?.[output.id],
            plot = presentation?.plots.find((item) => item.id === output.id);
          outputs.push({
            key: `${instance.id}/${output.id}`,
            instanceId: instance.id,
            paneKey: group.key,
            outputId: output.id,
            ...(instance.definitionId === "mtp" ? { rasterBatchKey: instance.id } : {}),
            kind: plot?.geometry.kind === "plot-style" ? "line" : output.kind,
            ...(instance.display?.precision === undefined && instance.definitionId !== "atr"
              ? {}
              : {
                  precision:
                    instance.display?.precision ??
                    (this.context?.priceStep ? priceStepDecimals(this.context.priceStep) : 2)
                }),
            ...(instance.display?.priceScaleLabels === undefined
              ? {}
              : { priceScaleLabels: instance.display.priceScaleLabels }),
            ...(group.preference?.collapsed
              ? { valueVisible: outputActive && instanceVisible && (custom?.visible ?? true) }
              : {}),
            order: order++,
            levels: group.key === "price" ? [] : definition.levels,
            style: {
              color:
                plot?.color.kind === "solid" ? plot.color.color : (custom?.color ?? output.color),
              width: plot?.width ?? custom?.width ?? 1,
              opacity: plot?.opacity ?? custom?.opacity ?? 1,
              lineStyle: plot?.lineStyle ?? custom?.lineStyle ?? "solid",
              ...(custom?.plotStyle ? { plotStyle: custom.plotStyle } : {}),
              ...(custom?.priceLine === undefined ? {} : { priceLine: custom.priceLine }),
              ...(custom?.priceLineColor === undefined
                ? {}
                : { priceLineColor: custom.priceLineColor }),
              visible:
                outputActive &&
                (plot?.visible ??
                  (instanceVisible && (custom?.visible ?? true) && !group.preference?.collapsed))
            },
            timestamps: plotted.timestamps,
            values: plot?.values ?? plotted.series[output.id] ?? [],
            ...(plot ? { presentation: plot } : {})
          });
        }
        if (presentation?.fills.length) {
          for (const fill of presentation.fills) {
            const scalePlot =
              presentation.plots.find((plot) => plot.seriesKey === fill.toSeries) ??
              presentation.plots.find((plot) => plot.seriesKey === fill.fromSeries) ??
              presentation.plots[0];
            if (!scalePlot) throw new RangeError("TA fills require an owning plot scale");
            fills.push({
              ...fill,
              key: `${instance.id}/fill/${fill.id}`,
              instanceId: instance.id,
              paneKey: group.key,
              order: order++,
              timestamps: presentation.timestamps,
              scalePlotKey: `${instance.id}/${scalePlot.id}`
            });
          }
        }
        for (const level of presentation?.referenceLevels ?? [])
          references.push({
            ...level,
            key: `${instance.id}/reference/${level.id}`,
            instanceId: instance.id,
            paneKey: group.key,
            order: order++,
            timestamps: result.timestamps
          });
      }
    for (const key of this.cache.keys()) if (!seen.has(key)) this.cache.delete(key);
    this.outputs = outputs;
    return {
      groups,
      outputs,
      fills,
      references,
      priceRegions,
      mtpBatches: compileTechnicalMtpBatches(outputs)
    };
  }
  valuesAt(timestamp: number) {
    return technicalCrosshairValues(this.outputs, timestamp);
  }
  dataWindowValuesAt(timestamp: number) {
    return technicalCrosshairValues(this.outputs, timestamp, true);
  }
  sampleAt(timestamp: number, instanceId: string, outputId: string) {
    const output = this.outputs.find(
      (item) =>
        item.instanceId === instanceId &&
        item.outputId === outputId &&
        (item.valueVisible ?? item.style.visible)
    );
    if (!output || !Number.isFinite(timestamp)) return null;
    let left = 0,
      right = output.timestamps.length - 1;
    while (left <= right) {
      const index = Math.floor((left + right) / 2),
        time = output.timestamps[index]!;
      if (time === timestamp) {
        const value = output.values[index];
        return typeof value === "number" && Number.isFinite(value)
          ? { output, index, value }
          : null;
      }
      if (time < timestamp) left = index + 1;
      else right = index - 1;
    }
    return null;
  }
  dispose(): void {
    this.outputs = [];
    this.bars = [];
    this.cache.clear();
  }
}
