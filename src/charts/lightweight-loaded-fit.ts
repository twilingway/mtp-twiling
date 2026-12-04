import type { ITimeScaleApi, Time } from "lightweight-charts";

type Scale = Pick<
  ITimeScaleApi<Time>,
  | "width"
  | "options"
  | "applyOptions"
  | "setVisibleLogicalRange"
  | "subscribeVisibleLogicalRangeChange"
  | "subscribeSizeChange"
>;

export function lightweightLoadedFit(
  scale: Scale,
  count: () => number,
  nearStart: () => void,
  nativeChanged: () => void
) {
  const normalMinimum = scale.options().minBarSpacing || 0.5;
  let minimum = normalMinimum;
  let fitting = false;
  let requested: { bars: number; width: number } | null = null;
  let fitFrame: number | null = null;
  const dispose = () => {
    if (fitFrame !== null) cancelAnimationFrame(fitFrame);
    fitFrame = null;
    fitting = false;
    requested = null;
  };
  const updateMinimum = () => {
    const width = scale.width();
    const bars = count();
    const next = width > 0 && bars > 0 ? Math.min(normalMinimum, width / bars) : normalMinimum;
    if (next !== minimum) {
      minimum = next;
      scale.applyOptions({ minBarSpacing: next });
    }
  };
  const refresh = () => {
    updateMinimum();
    const bars = count(),
      width = scale.width();
    if (!fitting || !bars || width <= 0) return;
    // Price ticks and unchanged size notifications must not postpone the SDK settle frames.
    if (requested?.bars === bars && requested.width === width) return;
    requested = { bars, width };
    if (fitFrame !== null) cancelAnimationFrame(fitFrame);
    scale.setVisibleLogicalRange({ from: 0, to: bars - 1 });
    // Each data/size change may queue a new SDK commit followed by a price-axis reflow.
    fitFrame = requestAnimationFrame(() => {
      fitFrame = requestAnimationFrame(() => {
        fitFrame = null;
        fitting = false;
      });
    });
  };
  scale.subscribeSizeChange(refresh);
  scale.subscribeVisibleLogicalRangeChange((range) => {
    if (!fitting && range && range.from < 80) nearStart();
    nativeChanged();
  });
  return {
    updateMinimum,
    refresh,
    pending: () => fitting,
    cancel: dispose,
    fit() {
      const bars = count();
      if (!bars || scale.width() <= 0) return;
      dispose();
      fitting = true;
      refresh();
    },
    dispose
  };
}
