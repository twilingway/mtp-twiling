import type { ChartAdapter } from "../../charts/adapter.js";
import type { PixelPoint } from "../../model/types.js";

export interface NativePan {
  pointerId: number;
  chart: ChartAdapter;
  element: HTMLDivElement;
  start: PixelPoint;
  started: boolean;
}
export function finishNativePan(pan: { current: NativePan | null }) {
  if (!pan.current) return;
  const { chart, element, started } = pan.current;
  pan.current = null;
  if (started) chart.endPan?.();
  delete element.dataset.chartPan;
  delete element.dataset.objectCursor;
  element.style.removeProperty("--drawing-cursor");
}

export function bindNativePan(view: Window, pan: { current: NativePan | null }) {
  const finish = (event: PointerEvent) => {
    if (event.pointerId === pan.current?.pointerId) finishNativePan(pan);
  };
  const blur = () => finishNativePan(pan);
  view.addEventListener("pointerup", finish);
  view.addEventListener("pointercancel", finish);
  view.addEventListener("blur", blur);
  return () => {
    view.removeEventListener("pointerup", finish);
    view.removeEventListener("pointercancel", finish);
    view.removeEventListener("blur", blur);
    finishNativePan(pan);
  };
}
