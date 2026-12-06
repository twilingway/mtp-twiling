import type { PixelPoint } from "../model/types.js";
import type { IndicatorCrosshairValue } from "../model/indicator-crosshair-values.js";

interface NativeIndicatorProjection {
  valuesAt(timestamp: number): readonly IndicatorCrosshairValue[];
  dataWindowValuesAt(timestamp: number): readonly IndicatorCrosshairValue[];
  pointAt(timestamp: number, instanceId: string, outputId: string): PixelPoint | null;
}

/** Forward only to the current native owner; never retain coordinates across chart lifecycles. */
export function indicatorPointReaders(
  current: () => { owner: NativeIndicatorProjection | undefined; retired: boolean | undefined }
) {
  return {
    getTechnicalIndicatorValues(timestamp: number) {
      const { owner, retired } = current();
      return !retired ? (owner?.valuesAt(timestamp) ?? []) : [];
    },
    getTechnicalDataWindowValues(timestamp: number) {
      const { owner, retired } = current();
      return !retired ? (owner?.dataWindowValuesAt(timestamp) ?? []) : [];
    },
    indicatorPointToPixel(timestamp: number, instanceId: string, outputId: string) {
      const { owner, retired } = current();
      return !retired ? (owner?.pointAt(timestamp, instanceId, outputId) ?? null) : null;
    }
  };
}
