import { utils } from "klinecharts";
import type { Chart } from "klinecharts";
import type {
  Candle,
  ChartSettings,
  DrawingPoint,
  DrawingBinding,
  PixelPoint,
  PriceAxisLabelColors
} from "../model/types.js";
import type { ChartPriceFormat } from "./price-format.js";
import type { CandleCountdownLabel } from "./last-price-label.js";
import { lastPriceBar, matchingCountdown } from "./last-price-label.js";
import type { DrawingAxisLabels } from "./drawing-axis-labels.js";
import { klineLastPriceLabel } from "./kline-last-price-label.js";
import { klineDrawingAxisLabels } from "./kline-drawing-axis-labels.js";
import type { klineLastPrice } from "./kline-last-price.js";
import { chartBackground } from "../model/theme.js";
import type { DrawingSpace } from "./adapter.js";
import type { DrawingAxisFrame } from "./drawing-axis-labels.js";
import { klineNativePaneId } from "./kline-drawing-spaces.js";

export function klineAxisLabels(
  chart: Chart,
  lastPrice: ReturnType<typeof klineLastPrice>,
  settings: ChartSettings,
  getData: () => readonly Candle[],
  format: () => ChartPriceFormat,
  project: (point: DrawingPoint) => PixelPoint | null,
  projectTime: (timestamp: number) => number | null,
  size: () => { width: number; height: number },
  paintFront: () => void,
  measure: (texts: readonly string[]) => number = () => 0,
  reserveWidth: (width: number) => void = () => {},
  drawingSpace?: (binding?: DrawingBinding) => DrawingSpace | null
) {
  let countdown: CandleCountdownLabel | null = null;
  let drawings: DrawingAxisLabels | null = null;
  const fontSize = settings.scaleFontSize ?? 11;
  const axisBackground = chartBackground(settings);
  const getLastPriceBar = () => lastPriceBar(getData());
  const reserveLabels = (price = "", timer = "") =>
    reserveWidth(measure([price, timer, ...(drawings?.prices.map(({ text }) => text) ?? [])]));
  const reserveCurrent = () => {
    const bar = getLastPriceBar();
    const timer = matchingCountdown(countdown, bar);
    const price = bar?.close.toFixed(format().precision) ?? "";
    reserveLabels(
      timer || !price ? price : (utils?.formatThousands(price, ",") ?? price),
      timer ?? ""
    );
  };
  const composite = klineLastPriceLabel(chart);
  const frame = (): DrawingAxisFrame => {
    const dimensions = size();
    const bar = getLastPriceBar();
    const y = bar ? project({ timestamp: bar.timestamp, value: bar.close })?.y : undefined;
    return {
      labels: drawings,
      project,
      projectTime,
      plotWidth: dimensions.width,
      plotHeight: dimensions.height,
      occupied:
        y === undefined || !Number.isFinite(y) || y < 0 || y > dimensions.height
          ? []
          : [y, ...(matchingCountdown(countdown, bar) ? [y + fontSize + 6] : [])],
      fontSize
    };
  };
  const drawingAxis = klineDrawingAxisLabels(
    chart,
    frame,
    drawingSpace
      ? () => {
          const groups = new Map<string, DrawingSpace>();
          const main = drawingSpace();
          if (main) groups.set(main.key, main);
          for (const label of drawings?.prices ?? []) {
            const space = drawingSpace(label.binding);
            if (space) groups.set(space.key, space);
          }
          return [...groups.values()].map((space) => ({
            paneId: klineNativePaneId(space.key),
            frame: () => {
              const base = frame(),
                current = drawingSpace(space.binding);
              if (!current) return { ...base, labels: null };
              const b = current.bounds;
              return {
                ...base,
                plotWidth: b.width,
                plotHeight: b.height,
                occupied: space.key === "price" ? base.occupied : [],
                project: (point: DrawingPoint) => {
                  const pixel = current.pointToPixel(point);
                  return pixel ? { x: pixel.x - b.left, y: pixel.y - b.top } : null;
                },
                labels: drawings
                  ? {
                      ...drawings,
                      prices: drawings.prices.filter(
                        (label) => drawingSpace(label.binding)?.key === space.key
                      ),
                      times: space.key === "price" ? drawings.times : []
                    }
                  : null
              };
            }
          }));
        }
      : undefined
  );
  const refresh = () => {
    const bar = getLastPriceBar();
    const timer = matchingCountdown(countdown, bar);
    reserveCurrent();
    lastPrice.update(chart, bar);
    const style = lastPrice.direction(bar);
    const enabled = composite.update(
      bar && timer
        ? {
            timestamp: bar.timestamp,
            value: bar.close,
            price: bar.close.toFixed(format().precision),
            countdown: timer,
            fill: style.fill,
            axisBackground,
            text: style.text,
            lineColor: style.color,
            lineVisible: settings.priceLine !== false,
            fontSize
          }
        : null
    );
    if (lastPrice.setComposite(chart, enabled)) paintFront();
  };
  return {
    refresh,
    refreshDrawings: () => drawingAxis.update(),
    clearLowerDrawings: () => drawingAxis.clearLower(),
    setCountdown(next: CandleCountdownLabel | null) {
      if (next?.timestamp === countdown?.timestamp && next?.text === countdown?.text) return;
      countdown = next;
      refresh();
    },
    setColors(colors: PriceAxisLabelColors | null) {
      if (!lastPrice.configure(chart, colors, getLastPriceBar())) return;
      refresh();
      paintFront();
    },
    setDrawings(next: DrawingAxisLabels | null) {
      if (drawings === next) return;
      drawings = next;
      reserveCurrent();
      drawingAxis.update();
    },
    dispose() {
      composite.dispose();
      drawingAxis.dispose();
    }
  };
}
