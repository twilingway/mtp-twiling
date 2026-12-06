import type { IPriceLine, ISeriesApi, SeriesType } from "lightweight-charts";
import type { TechnicalRenderOutput } from "./technical-render-data.js";
import { lineColor } from "../model/candle-palette.js";

/** A separate horizontal keeps the native last-value label in the plot's own color. */
export function lightweightTechnicalPriceLine(series: ISeriesApi<SeriesType>) {
  let line: IPriceLine | undefined,
    previous = "";
  return {
    update(output: TechnicalRenderOutput) {
      const price = output.values.at(-1),
        visible =
          output.style.visible && output.style.priceLine && price != null && Number.isFinite(price);
      const options = visible
        ? {
            price,
            color: lineColor(
              output.style.priceLineColor ?? output.style.color,
              output.style.opacity
            ),
            lineWidth: 1 as const,
            lineStyle: 2 as const,
            axisLabelVisible: false,
            title: ""
          }
        : undefined;
      const key = options ? JSON.stringify(options) : "";
      if (key === previous) return;
      if (line) series.removePriceLine(line);
      line = options ? series.createPriceLine(options) : undefined;
      previous = key;
    },
    dispose() {
      if (line) series.removePriceLine(line);
      line = undefined;
      previous = "";
    }
  };
}
