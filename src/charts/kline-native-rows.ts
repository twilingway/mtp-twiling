import { registerFigure } from "klinecharts";
import type { TechnicalMtpBatch } from "./technical-mtp-batch.js";
import type { TechnicalRenderOutput } from "./technical-render-data.js";
import { klineTechnicalIndex, klineReferenceFigures } from "./kline-technical-geometry.js";
import type { KlineTechnicalContext } from "./kline-technical-geometry.js";

const envelopeType = "mtp-ta-batch-envelope";
let registered = false;
/** Two invisible autoscale figures replace hundreds of native MTP line figures. */
export function klineMtpEnvelopeFigures(
  batch: TechnicalMtpBatch | undefined,
  outputs: readonly TechnicalRenderOutput[]
) {
  if (!batch) return [];
  if (!registered) {
    registered = true;
    registerFigure({ name: envelopeType, draw: () => {}, checkEventOn: () => false });
  }
  return (["lower", "upper"] as const).map((side) => {
    let key = `__mtpBatch_${side}`;
    while (outputs.some((output) => output.outputId === key)) key += "_";
    return { key, type: envelopeType, values: batch[side] };
  });
}

export function klineNativeRows(context: KlineTechnicalContext) {
  const outputs = context.outputs,
    batch = context.mtpBatch,
    envelopes = klineMtpEnvelopeFigures(batch, outputs);
  return (batch?.timestamps ?? outputs[0]?.timestamps ?? []).map((_timestamp, index) => {
    const row = Object.assign(
      Object.fromEntries(
        batch
          ? envelopes.map((item) => [item.key, item.values[index] ?? undefined])
          : outputs.map((output) => [output.outputId, output.values[index] ?? undefined])
      ),
      { [klineTechnicalIndex]: index }
    );
    const base = context.columnsBase;
    for (const reference of klineReferenceFigures(context.references ?? [], outputs))
      Object.defineProperty(row, reference.key, {
        value: reference.level.value,
        enumerable: false
      });
    if (base && base.plots.some((output) => Number.isFinite(output.values[index])))
      Object.defineProperty(row, base.key, { value: base.value, enumerable: false });
    for (const anchor of context.rangeAnchors ?? []) {
      const value = anchor.values[index];
      if (value != null) Object.defineProperty(row, anchor.key, { value, enumerable: false });
    }
    return row;
  });
}
