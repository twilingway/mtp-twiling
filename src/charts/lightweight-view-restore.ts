import type { ChartView } from "../model/types.js";
import { PendingChartView } from "./view-camera.js";

/** Own deferred restores so a newer explicit camera command can retire the entire request. */
export function lightweightViewRestore(ready: () => boolean, apply: (view: ChartView) => void) {
  const pending = new PendingChartView();
  let staged = false;
  let restoreFrame: number | null = null;
  let settleFrame: number | null = null;
  const cancel = () => {
    pending.take(true);
    staged = false;
    if (restoreFrame !== null) cancelAnimationFrame(restoreFrame);
    if (settleFrame !== null) cancelAnimationFrame(settleFrame);
    restoreFrame = settleFrame = null;
  };
  const schedule = () => {
    if (!staged || !ready() || restoreFrame !== null) return;
    // The preceding SDK frame commits the initial fit and price-axis width.
    restoreFrame = requestAnimationFrame(() => {
      restoreFrame = null;
      const view = pending.take(ready());
      if (!view) return;
      staged = false;
      apply(view);
      if (settleFrame !== null) cancelAnimationFrame(settleFrame);
      settleFrame = requestAnimationFrame(() => {
        settleFrame = null;
      });
    });
  };
  return {
    pending: () => staged || restoreFrame !== null || settleFrame !== null,
    stage(view: ChartView) {
      pending.stage(view);
      staged = true;
      schedule();
    },
    schedule,
    cancel
  };
}
