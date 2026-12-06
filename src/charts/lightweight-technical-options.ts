import type { AutoscaleInfoProvider } from "lightweight-charts";
import type { TechnicalRenderOutput } from "./technical-render-data.js";
import type { LightweightMainSeries } from "./lightweight-main-series.js";
import type { lightweightReferenceContext } from "./lightweight-reference-context.js";
import { lineColor } from "../model/candle-palette.js";

export const primitiveTechnicalPlot = (output: TechnicalRenderOutput) =>
  output.presentation?.geometry.kind === "plot-style" ||
  output.presentation?.precisionPolicy === "fixed-2" ||
  output.presentation?.geometry.kind === "cross" ||
  output.presentation?.geometry.kind === "range-bars" ||
  output.presentation?.geometry.kind === "candles" ||
  output.presentation?.geometry.kind === "marker" ||
  (output.presentation?.geometry.kind === "line" && output.presentation.geometry.gaps === "break");
export function lightweightTechnicalOutputOptions(
  output: TechnicalRenderOutput,
  fillCarrier: boolean,
  primary: (() => LightweightMainSeries) | undefined,
  referenceContext: ReturnType<typeof lightweightReferenceContext>,
  alive: () => boolean
) {
  const policy = output.presentation?.precisionPolicy;
  const original: AutoscaleInfoProvider = (original) =>
    alive() && output.style.visible ? original() : null;
  const autoscaleInfoProvider =
    policy === "fixed-2"
      ? referenceContext.autoscale(
          output.instanceId,
          output.paneKey,
          () => referenceContext.first(output.values, output.timestamps, false),
          null,
          original
        )
      : original;
  return {
    ...(output.precision !== undefined
      ? {
          priceFormat: {
            type: "price" as const,
            precision: output.precision,
            minMove: 10 ** -output.precision
          }
        }
      : policy === "fixed-2"
        ? { priceFormat: { type: "price" as const, precision: 2, minMove: 0.01 } }
        : policy === "compact-number" && output.paneKey !== "price"
          ? { priceFormat: { type: "volume" as const, precision: 2, minMove: 0.01 } }
          : (policy === "native-price" || policy === "compact-number") && primary
            ? { priceFormat: primary().options().priceFormat }
            : {}),
    color: lineColor(output.style.color, output.style.opacity),
    visible: output.style.visible || fillCarrier,
    priceScaleId: "right",
    lastValueVisible: output.style.visible && (output.priceScaleLabels ?? false),
    priceLineVisible: output.style.visible && (output.style.priceLine ?? false),
    ...(output.presentation ? { autoscaleInfoProvider } : {}),
    ...(output.kind === "line"
      ? {
          lineWidth: output.style.width as 1 | 2 | 3 | 4,
          crosshairMarkerVisible: false,
          ...(output.presentation
            ? {
                lineVisible: output.style.visible && !primitiveTechnicalPlot(output),
                pointMarkersVisible: false,
                lastPriceAnimation: 0
              }
            : {}),
          lineStyle:
            output.style.lineStyle === "dashed" ? 2 : output.style.lineStyle === "dotted" ? 1 : 0
        }
      : {
          base: 0,
          ...(output.presentation && !output.style.visible ? { color: "transparent" } : {})
        })
  };
}
