import { DomPosition } from "klinecharts";
import type { Chart, Coordinate, Point } from "klinecharts";
import type { Candle, DrawingBinding } from "../model/types.js";
import type { ChartOptions, DrawingSpace } from "./adapter.js";
import type { ChartPriceFormat } from "./price-format.js";
import type { TechnicalRenderOutput } from "./technical-render-data.js";
import { logicalForTime } from "./adapter.js";
import { createDrawingInverse } from "./drawing-inverse-projection.js";
import { TIMEFRAMES } from "../model/history-codec.js";
import { drawingToolbarSettings } from "../model/drawing-toolbar.js";

export const klineNativePaneId = (key: string) =>
  key === "price"
    ? "candle_pane"
    : key === "legacy:volume"
      ? "volume_pane"
      : `technical:${key.slice(5)}`;

/** Resolve a stable output to its current native scale; never substitute the main price scale. */
export function klineDrawingSpaces(
  chart: Chart,
  options: ChartOptions,
  data: () => readonly Candle[],
  outputs: () => readonly TechnicalRenderOutput[],
  priceFormat: () => ChartPriceFormat,
  alive: () => boolean
) {
  let signature = "",
    generation = 0;
  let previous: readonly TechnicalRenderOutput[] | undefined;
  function revision() {
    if (previous === outputs()) return generation;
    previous = outputs();
    const next = JSON.stringify(
      outputs().map((output) => [
        output.instanceId,
        output.outputId,
        output.paneKey,
        output.style.visible,
        output.precision
      ])
    );
    if (signature !== next) {
      signature = next;
      generation++;
    }
    return generation;
  }
  function resolve(binding?: DrawingBinding): DrawingSpace | null {
    if (!alive()) return null;
    const hidden = drawingToolbarSettings(options.settings).indicatorsHidden;
    const output =
      binding?.kind === "indicator"
        ? outputs().find(
            (item) => item.instanceId === binding.instanceId && item.outputId === binding.outputId
          )
        : undefined;
    if (
      binding &&
      (hidden ||
        (binding.kind === "indicator" && !output?.style.visible) ||
        (binding.kind === "legacy-volume" && !options.indicators.volume))
    )
      return null;
    const key = output?.paneKey ?? (binding?.kind === "legacy-volume" ? "legacy:volume" : "price");
    const paneId = klineNativePaneId(key),
      size = chart.getSize(paneId, DomPosition.Main),
      dom = chart.getDom(paneId, DomPosition.Main);
    if (!size || !dom || size.width <= 0 || size.height <= 0) return null;
    const rect = dom.getBoundingClientRect(),
      container = options.container.getBoundingClientRect(),
      bounds = {
        left: (rect.left ?? 0) - (container.left ?? 0),
        top: rect.top - container.top,
        width: size.width,
        height: size.height
      };
    const precision = binding
      ? (output?.precision ??
        (binding.kind === "legacy-volume"
          ? 0
          : output?.presentation?.precisionPolicy === "fixed-2"
            ? 2
            : 6))
      : priceFormat().precision;
    const toPixel = (point: Partial<Point>): Partial<Coordinate> => {
      const result = chart.convertToPixel([point], { paneId, absolute: false });
      return (Array.isArray(result) ? result[0] : result) ?? {};
    };
    const inverse = createDrawingInverse(
      data,
      TIMEFRAMES[options.timeframe].ms,
      () => size,
      (x, y) => {
        const result = chart.convertFromPixel([{ x, y }], { paneId, absolute: false });
        const point = Array.isArray(result) ? result[0] : result;
        return [point?.dataIndex, point?.value];
      },
      (index) => toPixel({ dataIndex: index }).x
    );
    return {
      ...(binding ? { binding } : {}),
      key,
      generation: revision(),
      bounds,
      precision,
      minMove: binding ? 10 ** -precision : (priceFormat().minMove ?? 10 ** -precision),
      pointToPixel(point) {
        if (!Number.isFinite(point.timestamp) || !Number.isFinite(point.value)) return null;
        const pixel = toPixel({
          dataIndex: logicalForTime(data(), point.timestamp, TIMEFRAMES[options.timeframe].ms),
          value: point.value
        });
        return typeof pixel.x === "number" &&
          Number.isFinite(pixel.x) &&
          typeof pixel.y === "number" &&
          Number.isFinite(pixel.y)
          ? { x: bounds.left + pixel.x, y: bounds.top + pixel.y }
          : null;
      },
      pixelToPoint: (x, y, settings) => inverse(x - bounds.left, y - bounds.top, settings)
    };
  }
  function all(): DrawingSpace[] {
    const spaces = new Map<string, DrawingSpace>();
    const main = resolve();
    if (main) spaces.set(main.key, main);
    if (options.indicators.volume) {
      const volume = resolve({ kind: "legacy-volume" });
      if (volume) spaces.set(volume.key, volume);
    }
    for (const output of outputs()) {
      if (spaces.has(output.paneKey)) continue;
      const space = resolve({
        kind: "indicator",
        instanceId: output.instanceId,
        outputId: output.outputId
      });
      if (space) spaces.set(space.key, space);
    }
    return [...spaces.values()];
  }
  return {
    resolve,
    all,
    at(x: number, y: number) {
      return (
        all().find(
          ({ bounds: b }) =>
            x >= b.left && x <= b.left + b.width && y >= b.top && y <= b.top + b.height
        ) ?? null
      );
    }
  };
}
