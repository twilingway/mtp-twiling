import type { PixelPoint } from "../model/types.js";
import type { LightweightMainSeries } from "./lightweight-main-series.js";

interface PixelApi {
  setCrosshairPositionByCoordinates(x: number, y: number, series: LightweightMainSeries): void;
}

function hasPixelApi(chart: object): chart is PixelApi {
  return (
    "setCrosshairPositionByCoordinates" in chart &&
    typeof chart.setCrosshairPositionByCoordinates === "function"
  );
}

/** The bundled native hook keeps future coordinates and suppresses synthetic hover callbacks. */
export function setLightweightInspectionCrosshair(
  chart: object,
  point: PixelPoint,
  series: LightweightMainSeries
): void {
  if (!hasPixelApi(chart))
    throw new Error("Lightweight Charts native pixel crosshair build hook is missing");
  chart.setCrosshairPositionByCoordinates(point.x, point.y, series);
}
