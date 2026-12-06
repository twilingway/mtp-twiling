import { ActionType, DomPosition } from "klinecharts";
import type { Chart } from "klinecharts";
import type { TechnicalRenderOutput } from "./technical-render-data.js";
import { lineColor } from "../model/candle-palette.js";
import { lastFinitePlotValue } from "../model/technical-indicators/last-finite-plot-value.js";

/** v9's built-in last-value switch is global, so individual studies own their axis labels. */
export function klineTechnicalLabels(chart: Chart, container: HTMLElement, alive: () => boolean) {
  // Controlled legacy SDK fixtures do not expose DOM or value projection.
  if (!container.ownerDocument || typeof chart.convertToPixel !== "function")
    return {
      update(outputs: readonly TechnicalRenderOutput[]) {
        void outputs;
      },
      refresh() {},
      dispose() {}
    };
  let outputs: readonly TechnicalRenderOutput[] = [],
    frame = 0,
    disposed = false;
  const labels = new Map<string, HTMLDivElement>();
  const refresh = () => {
    if (
      disposed ||
      !alive() ||
      typeof chart.convertToPixel !== "function" ||
      !container.ownerDocument
    )
      return;
    const active = new Set<string>();
    const range = typeof chart.getVisibleRange === "function" ? chart.getVisibleRange() : undefined;
    const right = range ? Math.ceil(range.realTo ?? range.to) - 1 : undefined;
    for (const output of outputs) {
      const value = lastFinitePlotValue(output.values, right);
      if (
        !output.style.visible ||
        !output.priceScaleLabels ||
        value == null ||
        !Number.isFinite(value)
      )
        continue;
      const paneId =
        output.paneKey === "price" ? "candle_pane" : `technical:${output.paneKey.slice(5)}`;
      const axis = chart.getDom(paneId, DomPosition.YAxis);
      if (!axis || axis.clientHeight <= 0) continue;
      const coordinate = chart.convertToPixel({ value }, { paneId });
      if (Array.isArray(coordinate)) continue;
      const y = coordinate.y;
      if (y === undefined || !Number.isFinite(y) || y < 0 || y > axis.clientHeight) continue;
      active.add(output.key);
      let label = labels.get(output.key);
      if (!label) {
        label = container.ownerDocument.createElement("div");
        label.dataset.technicalValueLabel = output.key;
        Object.assign(label.style, {
          position: "absolute",
          left: "0",
          right: "0",
          padding: "2px 3px",
          font: "11px sans-serif",
          lineHeight: "14px",
          textAlign: "right",
          whiteSpace: "nowrap",
          color: "#ffffff",
          pointerEvents: "none",
          zIndex: "3",
          transform: "translateY(-50%)"
        });
        labels.set(output.key, label);
      }
      if (label.parentElement !== axis) axis.append(label);
      label.style.top = `${y}px`;
      label.style.backgroundColor = lineColor(output.style.color, output.style.opacity);
      label.textContent = value.toFixed(
        output.precision ?? (output.presentation?.precisionPolicy === "fixed-2" ? 2 : 6)
      );
    }
    for (const [key, label] of labels)
      if (!active.has(key)) {
        label.remove();
        labels.delete(key);
      }
  };
  const schedule = () => {
    if (!disposed && !frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        refresh();
      });
  };
  const actions = [
    ActionType?.OnDataReady,
    ActionType?.OnVisibleRangeChange,
    ActionType?.OnZoom,
    ActionType?.OnScroll
  ].filter((action) => action !== undefined);
  if (typeof chart.subscribeAction === "function")
    for (const action of actions) chart.subscribeAction(action, schedule);
  container.addEventListener("pointermove", schedule);
  container.addEventListener("pointerup", schedule);
  return {
    update(next: readonly TechnicalRenderOutput[]) {
      outputs = next;
      schedule();
    },
    refresh,
    dispose() {
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      if (typeof chart.unsubscribeAction === "function")
        for (const action of actions) chart.unsubscribeAction(action, schedule);
      container.removeEventListener("pointermove", schedule);
      container.removeEventListener("pointerup", schedule);
      for (const label of labels.values()) label.remove();
      labels.clear();
      outputs = [];
    }
  };
}
