import { getTechnicalIndicatorDefinition } from "./definitions.js";
import { acceptsIndicatorInput, SCALAR_INPUT_INDICATOR_IDS } from "./scalar-input.js";
import { scalarMtpPeriods } from "./scalar-mtp.js";
import type { TechnicalIndicatorInstance } from "./types.js";

/** Reviewed causal kernels only; unreviewed catalog studies cannot supply historical values. */
export const CAUSAL_INDICATOR_SOURCE_IDS = Object.freeze([
  ...SCALAR_INPUT_INDICATOR_IDS,
  "atr",
  "stochastic",
  "vwma",
  "williams-r",
  "mfi",
  "obv",
  "adl",
  "pvt",
  "historical-volatility",
  "awesome-oscillator",
  "balance-of-power",
  "ultimate-oscillator",
  "trix",
  "aroon",
  "aroon-oscillator",
  "dmi",
  "adx",
  "vortex",
  "choppiness-index",
  "cmf",
  "chaikin-oscillator",
  "efi",
  "eom",
  "volume-oscillator",
  "nvi",
  "pvi",
  "tsi",
  "kst",
  "fisher-transform",
  "parabolic-sar",
  "supertrend",
  "alma",
  "chandelier-exit",
  "keltner-channels",
  "stochastic-rsi",
  "coppock-curve",
  "relative-vigor-index",
  "relative-volatility-index",
  "bull-bear-power",
  "open-interest",
  "dpo"
] as const);

export function isIndicatorOutputAvailable(
  instance: TechnicalIndicatorInstance,
  outputId: string
): boolean {
  const definition = getTechnicalIndicatorDefinition(instance.definitionId);
  return (
    CAUSAL_INDICATOR_SOURCE_IDS.some((id) => id === instance.definitionId) &&
    (instance.definitionId !== "dpo" || !instance.params.centered) &&
    definition?.status === "computed" &&
    definition.outputs.some((output) => output.id === outputId) &&
    (instance.definitionId !== "mtp" ||
      scalarMtpPeriods(instance.params.preset).some((period) => `sma-${period}` === outputId))
  );
}

/** Shape validation belongs to instances.ts; this pure check never imports that module. */
export function validateIndicatorGraph(instances: readonly TechnicalIndicatorInstance[]): boolean {
  const byId = new Map(instances.map((instance) => [instance.id, instance]));
  if (byId.size !== instances.length) return false;
  const complete = new Set<string>();
  const visiting = new Set<string>();
  function visit(instance: TechnicalIndicatorInstance): boolean {
    if (complete.has(instance.id)) return true;
    if (visiting.has(instance.id)) return false;
    visiting.add(instance.id);
    const input = instance.input;
    if (input) {
      if (!acceptsIndicatorInput(instance) || input.instanceId === instance.id) return false;
      const source = byId.get(input.instanceId);
      if (source) {
        const definition = getTechnicalIndicatorDefinition(source.definitionId);
        // An inactive MTP output remains a valid unresolved link after a preset change.
        if (
          definition?.status !== "computed" ||
          !definition.outputs.some((output) => output.id === input.outputId) ||
          !visit(source)
        )
          return false;
      }
    }
    visiting.delete(instance.id);
    complete.add(instance.id);
    return true;
  }
  return instances.every(visit);
}

function canonical(value: unknown): unknown {
  if (value !== null && typeof value === "object" && !Array.isArray(value))
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => [key, canonical(entry)])
    );
  return Array.isArray(value) ? value.map(canonical) : value;
}

/** Only calculation identity and transitive raw input; data/context revisions are caller-owned. */
export function indicatorCalculationKey(
  instance: TechnicalIndicatorInstance,
  instances: readonly TechnicalIndicatorInstance[]
): string {
  const byId = new Map(instances.map((entry) => [entry.id, entry]));
  const visiting = new Set<string>();
  function identity(entry: TechnicalIndicatorInstance): unknown {
    if (visiting.has(entry.id)) throw new RangeError("Cyclic indicator input graph");
    visiting.add(entry.id);
    const input = entry.input;
    const source = input ? byId.get(input.instanceId) : undefined;
    const key = [
      entry.definitionId,
      canonical(entry.params),
      input ?? null,
      source ? identity(source) : null
    ];
    visiting.delete(entry.id);
    return key;
  }
  return JSON.stringify(["indicator-input-v1", identity(instance)]);
}
