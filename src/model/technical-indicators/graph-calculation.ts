import { assertTechnicalBars } from "./data.js";
import { isTechnicalIndicatorInstanceList } from "./instances.js";
import { isIndicatorOutputAvailable } from "./input-graph.js";
import { unavailableIndicatorInput } from "./input-result.js";
import { calculateScalarIndicator } from "./scalar-input.js";
import {
  calculateTechnicalIndicator,
  technicalIndicatorHistoryRequirement,
  technicalIndicatorWarmup
} from "./runtime.js";
import type {
  NumericSeries,
  TechnicalBar,
  TechnicalCalculationContext,
  TechnicalHistoryRequirement,
  TechnicalIndicatorInstance,
  TechnicalIndicatorResult
} from "./types.js";

export type IndicatorCalculationResolver = (
  instance: TechnicalIndicatorInstance,
  calculate: () => TechnicalIndicatorResult
) => TechnicalIndicatorResult;

/** Matches exact timestamps only. A source from another timeline never carries into a missing bar. */
function alignedSource(
  result: TechnicalIndicatorResult,
  outputId: string,
  bars: readonly TechnicalBar[]
): NumericSeries {
  const values = result.series[outputId];
  if (!values) return bars.map(() => null);
  if (
    result.timestamps.length === bars.length &&
    result.timestamps.every((timestamp, index) => timestamp === bars[index]!.timestamp)
  )
    return values;
  const byTime = new Map(
    result.timestamps.map((timestamp, index) => [timestamp, values[index] ?? null])
  );
  return bars.map(({ timestamp }) => byTime.get(timestamp) ?? null);
}

function chainHistory(
  source: TechnicalHistoryRequirement,
  own: TechnicalHistoryRequirement
): TechnicalHistoryRequirement {
  if (source.kind === "finite" && own.kind === "finite")
    return { ...own, lookbackBars: source.lookbackBars + own.lookbackBars - 1 };
  // Keep both reviewed policies intact, including nullable seeds and cumulative/sparse history.
  return {
    kind: "indicator-chain",
    lookbackBars: null,
    source,
    transform: own,
    convergence: "full-input-dependent"
  };
}

/** Pure DAG evaluation: every node is evaluated once, including hidden source instances. */
export function calculateIndicatorGraph(
  instances: readonly TechnicalIndicatorInstance[],
  bars: readonly TechnicalBar[],
  context?: TechnicalCalculationContext,
  resolve?: IndicatorCalculationResolver
): ReadonlyMap<string, TechnicalIndicatorResult> {
  if (!isTechnicalIndicatorInstanceList(instances))
    throw new RangeError("Invalid indicator input graph");
  assertTechnicalBars(bars);
  const byId = new Map(instances.map((instance) => [instance.id, instance]));
  const results = new Map<string, TechnicalIndicatorResult>();
  function visit(instance: TechnicalIndicatorInstance): TechnicalIndicatorResult {
    const cached = results.get(instance.id);
    if (cached) return cached;
    const input = instance.input;
    const sourceInstance = input ? byId.get(input.instanceId) : undefined;
    const upstream = sourceInstance ? visit(sourceInstance) : undefined;
    const calculate = (): TechnicalIndicatorResult => {
      if (!input) return calculateTechnicalIndicator(instance, bars, context);
      const localWarmup = technicalIndicatorWarmup(instance);
      const localHistory = technicalIndicatorHistoryRequirement(instance);
      if (
        !sourceInstance ||
        !upstream ||
        upstream.unavailableReason ||
        !isIndicatorOutputAvailable(sourceInstance, input.outputId)
      )
        return unavailableIndicatorInput(
          instance,
          bars,
          "indicator-source-unavailable",
          localWarmup,
          localHistory
        );
      const sourceWarmup =
        sourceInstance.definitionId === "mtp"
          ? upstream.warmupBars === null
            ? null
            : upstream.warmupBars +
              Number(input.outputId.slice(4)) -
              technicalIndicatorWarmup(sourceInstance)!
          : upstream.warmupBars;
      const warmupBars =
        localWarmup === null || sourceWarmup === null ? null : localWarmup + sourceWarmup - 1;
      return {
        instanceId: instance.id,
        definitionId: instance.definitionId,
        status: "computed",
        timestamps: bars.map(({ timestamp }) => timestamp),
        series: calculateScalarIndicator(instance, alignedSource(upstream, input.outputId, bars)),
        warmupBars,
        ...(warmupBars === null ? { alwaysUndefined: true as const } : {}),
        historyRequirement: chainHistory(upstream.historyRequirement, localHistory)
      };
    };
    const result = resolve ? resolve(instance, calculate) : calculate();
    results.set(instance.id, result);
    return result;
  }
  instances.forEach(visit);
  return results;
}
