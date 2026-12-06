import { getTechnicalIndicatorDefinition } from "./definitions.js";
import type {
  TechnicalBar,
  TechnicalIndicatorInstance,
  TechnicalIndicatorResult,
  TechnicalHistoryRequirement
} from "./types.js";

export function unavailableIndicatorInput(
  instance: TechnicalIndicatorInstance,
  bars: readonly TechnicalBar[],
  reason: NonNullable<TechnicalIndicatorResult["unavailableReason"]>,
  warmupBars: number | null,
  historyRequirement: TechnicalHistoryRequirement
): TechnicalIndicatorResult {
  const definition = getTechnicalIndicatorDefinition(instance.definitionId);
  const empty = Object.freeze(Array<null>(bars.length).fill(null));
  return {
    instanceId: instance.id,
    definitionId: instance.definitionId,
    status: "computed",
    timestamps: bars.map(({ timestamp }) => timestamp),
    warmupBars,
    historyRequirement,
    unavailableReason: reason,
    series: Object.fromEntries(
      definition?.status === "computed" ? definition.outputs.map(({ id }) => [id, empty]) : []
    )
  };
}
