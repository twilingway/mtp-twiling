import { DomPosition } from "klinecharts";
import type { Chart } from "klinecharts";
import type { DrawingPoint, PixelPoint } from "../model/types.js";
import { focusRange } from "./navigation.js";
import { freezeKlinePriceScale } from "./kline-price-scale.js";

export function focusKlineDrawingPoints(
  chart: Chart,
  points: readonly DrawingPoint[],
  project: (point: DrawingPoint) => PixelPoint | null,
  paint: () => void
): void {
  const size = chart.getSize("candle_pane", DomPosition.Main);
  if (!size || !points.length) return;
  const pixels = points.flatMap((point) => {
    const pixel = project(point);
    return pixel ? [pixel.x] : [];
  });
  const target = focusRange(pixels, { from: 0, to: size.width });
  if (target) {
    freezeKlinePriceScale(chart);
    chart.scrollByDistance(-target.from, 0);
    paint();
  }
}
