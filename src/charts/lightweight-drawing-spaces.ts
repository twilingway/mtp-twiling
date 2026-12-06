import type { IChartApi, ISeriesApi, Logical, SeriesType } from "lightweight-charts";
import type { DrawingBinding, DrawingPoint } from "../model/types.js";
import type { DrawingSpace, TechnicalPaneMetric } from "./adapter.js";
import { logicalForTime } from "./adapter.js";
import { createDrawingInverse } from "./drawing-inverse-projection.js";
import { lightweightDrawingX } from "./lightweight-drawing-projection.js";
import type { ChartPriceFormat } from "./price-format.js";

export interface LightweightDrawingSource {
  binding?: DrawingBinding;
  key: string;
  series: ISeriesApi<SeriesType>;
  precision: number;
  minMove: number;
}

export function lightweightBaseDrawingSources(
  series: ISeriesApi<SeriesType>,
  format: ChartPriceFormat,
  volume?: ISeriesApi<SeriesType>
): LightweightDrawingSource[] {
  return [
    {
      key: "price",
      series,
      precision: format.precision,
      minMove: format.minMove ?? 10 ** -format.precision
    },
    ...(volume
      ? [
          {
            binding: { kind: "legacy-volume" as const },
            key: "price",
            series: volume,
            precision: 2,
            minMove: 0.01
          }
        ]
      : [])
  ];
}

/** Resolves arbitrary numeric values through the actual owner, never through an existing sample. */
export function lightweightDrawingSpaces(
  chart: IChartApi,
  data: () => readonly { timestamp: number }[],
  intervalMs: number | null,
  metrics: () => readonly TechnicalPaneMetric[],
  sources: () => readonly LightweightDrawingSource[]
) {
  let epoch = 0;
  const generations = new Map<string, { signature: string; source: object; generation: number }>();
  const id = (binding?: DrawingBinding) =>
    binding?.kind === "indicator"
      ? JSON.stringify([binding.instanceId, binding.outputId])
      : (binding?.kind ?? "price");
  function resolve(binding?: DrawingBinding): DrawingSpace | null {
    const identity = id(binding),
      source = sources().find((item) => id(item.binding) === identity),
      metric = source && metrics().find((item) => item.key === source.key);
    if (!source || !metric || metric.height <= 1 || metric.width <= 0) {
      generations.delete(identity);
      return null;
    }
    const midpoint = source.series.coordinateToPrice(metric.height / 2);
    if (midpoint == null || !Number.isFinite(midpoint)) return null;
    const signature = `${source.key}:${source.series.getPane().paneIndex()}`;
    let version = generations.get(identity);
    if (!version || version.signature !== signature || version.source !== source.series) {
      version = { signature, source: source.series, generation: ++epoch };
      generations.set(identity, version);
    }
    const bounds = { left: 0, top: metric.top, width: metric.width, height: metric.height };
    const inverse = createDrawingInverse(
      data,
      intervalMs,
      () => bounds,
      (x, y) => [chart.timeScale().coordinateToLogical(x), source.series.coordinateToPrice(y)],
      (index) => chart.timeScale().logicalToCoordinate(index as Logical)
    );
    return {
      ...(binding ? { binding } : {}),
      key: source.key,
      generation: version.generation,
      bounds,
      precision: source.precision,
      minMove: source.minMove,
      pointToPixel(point: DrawingPoint) {
        if (!Number.isFinite(point.value) || !Number.isFinite(point.timestamp)) return null;
        const x = lightweightDrawingX(
            chart.timeScale(),
            logicalForTime(data(), point.timestamp, intervalMs)
          ),
          y = source.series.priceToCoordinate(point.value);
        return x == null || y == null || !Number.isFinite(y)
          ? null
          : { x: bounds.left + x, y: bounds.top + y };
      },
      pixelToPoint: (x, y, options) => inverse(x - bounds.left, y - bounds.top, options)
    };
  }
  return {
    resolve,
    at(x: number, y: number) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      const metric = metrics().find(
        (item) => x >= 0 && x <= item.width && y >= item.top && y < item.top + item.height
      );
      if (!metric) return null;
      const source = sources().find((item) => item.key === metric.key);
      return source ? resolve(source.binding) : null;
    },
    refresh() {
      const active = new Map(sources().map((source) => [id(source.binding), source]));
      for (const [identity, version] of generations) {
        const source = active.get(identity);
        if (!source) generations.delete(identity);
        else {
          const signature = `${source.key}:${source.series.getPane().paneIndex()}`;
          if (signature !== version.signature || source.series !== version.source)
            generations.set(identity, { signature, source: source.series, generation: ++epoch });
        }
      }
    }
  };
}
