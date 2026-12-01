import { DomPosition } from "klinecharts";
import type { Chart } from "klinecharts";
import { priceAxisWidthLimit } from "./price-axis-layout.js";
import { attachPriceAxisResize } from "./price-axis-resize.js";

type AxisSize = number | "auto";

export function attachKlinePriceAxisLayout(
  chart: Chart,
  container: HTMLElement,
  label: string,
  onResize: () => void
) {
  const width = () => chart.getSize("candle_pane", DomPosition.YAxis)?.width ?? 0;
  const limit = () => priceAxisWidthLimit(container.clientWidth);
  let automaticWidth = width();
  let manualWidth: number | null = null;
  let labelWidth = 0;
  let size: AxisSize = "auto";
  let frame = 0;
  let rangeShape = "";

  const update = (measureNative: boolean, redraw = false) => {
    let style = chart.getStyles?.().yAxis.size ?? size;
    // Compact crosshair and the canvas repair may temporarily hold an auto axis.
    // Read that width for the divider without turning it into our own setting.
    if (
      style !== size &&
      size === "auto" &&
      !redraw &&
      manualWidth === null &&
      labelWidth <= width() &&
      width() <= limit()
    ) {
      handle.refresh();
      return;
    }
    if (measureNative && style !== "auto") {
      chart.setStyles({ yAxis: { size: "auto" } });
      style = "auto";
    }
    if (style === "auto") automaticWidth = width();
    const minimumWidth = Math.max(labelWidth, manualWidth ?? 0);
    const maximumWidth = limit();
    const preferredWidth = Math.max(automaticWidth, minimumWidth);
    size =
      maximumWidth > 0 && (minimumWidth > automaticWidth || preferredWidth > maximumWidth)
        ? Math.min(preferredWidth, maximumWidth)
        : "auto";
    if (redraw || style !== size) chart.setStyles({ yAxis: { size } });
    handle.refresh();
    if (measureNative || style !== size) onResize();
  };
  const handle = attachPriceAxisResize(
    container,
    "right",
    () => ({
      width: width(),
      height:
        container.clientHeight - (chart.getSize("x_axis_pane", DomPosition.Main)?.height ?? 28)
    }),
    (requested) => {
      manualWidth = requested;
      update(requested === null);
    },
    label
  );
  const refresh = (redraw = false) => {
    if (redraw) {
      update(true, true);
      return;
    }
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (size === "auto" && manualWidth === null && labelWidth <= width() && width() <= limit()) {
        handle.refresh();
        return;
      }
      update(true);
    });
  };
  return {
    size: () => size,
    width,
    reposition: () => handle.refresh(),
    reserve: (next: number) => {
      if (next === labelWidth) return;
      labelWidth = next;
      update(false);
    },
    refresh,
    refreshRange(precision: number, height: number) {
      if (!height) return;
      const points = chart.convertFromPixel([{ y: 1 }, { y: height - 1 }], {
        paneId: "candle_pane",
        absolute: true
      });
      if (!Array.isArray(points)) return;
      const shape = points.map(({ value }) => value?.toFixed(precision).length).join("/");
      if (shape === rangeShape) return;
      rangeShape = shape;
      refresh();
    },
    dispose() {
      if (frame) cancelAnimationFrame(frame);
      handle.dispose();
    }
  };
}
