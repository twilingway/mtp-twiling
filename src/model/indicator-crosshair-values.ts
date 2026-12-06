export interface IndicatorCrosshairValue {
  instanceId: string;
  outputId: string;
  value: number | null;
  color: string;
}

interface CrosshairOutput {
  instanceId: string;
  outputId: string;
  timestamps: readonly number[];
  values: readonly (number | null)[];
  style: { visible: boolean; color: string };
  valueVisible?: boolean;
}

/** Exact plotted timestamps preserve offsets, gaps and warmup without a last-value fallback. */
export function technicalCrosshairValues(
  outputs: readonly CrosshairOutput[],
  timestamp: number
): IndicatorCrosshairValue[] {
  return outputs
    .filter((output) => output.valueVisible ?? output.style.visible)
    .map((output) => {
      let low = 0,
        high = output.timestamps.length - 1,
        value: number | null = null;
      while (low <= high) {
        const index = Math.floor((low + high) / 2),
          time = output.timestamps[index]!;
        if (time === timestamp) {
          const sample = output.values[index];
          value =
            sample !== null && sample !== undefined && Number.isFinite(sample) ? sample : null;
          break;
        }
        if (time < timestamp) low = index + 1;
        else high = index - 1;
      }
      return {
        instanceId: output.instanceId,
        outputId: output.outputId,
        value,
        color: output.style.color
      };
    });
}
