import type { ISeriesApi, ISeriesPrimitive, SeriesType, Time } from "lightweight-charts";
import type { ChartOptions, DrawingSpace } from "./adapter.js";
import type { LightweightDrawingSource } from "./lightweight-drawing-spaces.js";
import { lightweightBoundAxisFrame } from "./lightweight-bound-axis-labels.js";
import { paintDrawingPriceLabels, paintDrawingPriceTicks } from "./drawing-axis-labels.js";
import type { DrawingAxisLabels } from "./drawing-axis-labels.js";

/** A primitive on each physical pane follows native invalidation, including its own Y scale. */
export function lightweightDrawingLayers(
  options: ChartOptions,
  sources: () => readonly LightweightDrawingSource[],
  resolve: (source: LightweightDrawingSource) => DrawingSpace | null,
  calendar: {
    paintGrid(
      context: CanvasRenderingContext2D,
      width: number,
      height: number,
      ratio: number
    ): void;
    timeAxisPaneViews: NonNullable<ISeriesPrimitive<Time>["timeAxisPaneViews"]>;
    setRequestUpdate?(request: () => void): void;
  }
) {
  let axisLabels: DrawingAxisLabels | null = null;
  const axisFrame = (source: LightweightDrawingSource) => {
    if (!axisLabels?.prices.some((label) => label.binding)) return null;
    const space = resolve(source);
    return space
      ? lightweightBoundAxisFrame(
          axisLabels,
          space,
          (binding) => {
            const owner = sources().find((item) => {
              const own = item.binding;
              if (binding?.kind === "indicator")
                return (
                  own?.kind === "indicator" &&
                  own.instanceId === binding.instanceId &&
                  own.outputId === binding.outputId
                );
              return own?.kind === binding?.kind;
            });
            return owner ? resolve(owner) : null;
          },
          options.settings.scaleFontSize ?? 11
        )
      : null;
  };
  const layers = new Map<
    string,
    {
      source: LightweightDrawingSource;
      series: ISeriesApi<SeriesType>;
      primitive: ISeriesPrimitive<Time>;
      request: () => void;
    }
  >();
  function refresh() {
    const panes = new Map<string, LightweightDrawingSource>();
    for (const source of sources()) if (!panes.has(source.key)) panes.set(source.key, source);
    for (const [key, layer] of layers)
      if (panes.get(key)?.series !== layer.series) {
        layer.series.detachPrimitive(layer.primitive);
        layers.delete(key);
      }
    for (const [key, source] of panes) {
      const existing = layers.get(key);
      if (existing) {
        existing.source = source;
        continue;
      }
      const entry = {
        source,
        series: source.series,
        request: () => {},
        primitive: {} as ISeriesPrimitive<Time>
      };
      entry.primitive = {
        attached: ({ requestUpdate }) => {
          entry.request = requestUpdate;
        },
        detached: () => {
          entry.request = () => {};
        },
        ...(key === "price" ? { timeAxisPaneViews: () => calendar.timeAxisPaneViews() } : {}),
        priceAxisPaneViews: () => [
          {
            zOrder: () => "top",
            renderer: () => ({
              draw: (target) => {
                const frame = axisFrame(entry.source);
                if (frame)
                  target.useMediaCoordinateSpace(({ context, mediaSize }) =>
                    paintDrawingPriceLabels(context, frame, mediaSize.width)
                  );
              }
            })
          }
        ],
        paneViews: () =>
          (["back", "front"] as const).map((layer) => ({
            zOrder: () => (layer === "front" ? ("top" as const) : ("bottom" as const)),
            renderer: () => ({
              draw: (target) => {
                const space = resolve(entry.source);
                if (!space) return;
                target.useBitmapCoordinateSpace(
                  ({ context, horizontalPixelRatio: x, verticalPixelRatio: y, bitmapSize }) => {
                    context.save();
                    try {
                      context.scale(x, y);
                      const width = bitmapSize.width / x,
                        height = bitmapSize.height / y;
                      context.beginPath();
                      context.rect(0, 0, width, height);
                      context.clip();
                      if (key === "price" && layer === "back")
                        calendar.paintGrid(context, width, height, x);
                      options.paint(
                        context,
                        width,
                        height,
                        (point) => space.pointToPixel(point),
                        layer,
                        space
                      );
                      if (layer === "front") {
                        const frame = axisFrame(entry.source);
                        if (frame) paintDrawingPriceTicks(context, frame);
                      }
                    } finally {
                      context.restore();
                    }
                  }
                );
              }
            })
          }))
      };
      layers.set(key, entry);
      source.series.attachPrimitive(entry.primitive);
    }
    for (const entry of layers.values()) entry.request();
  }
  const redraw = () => {
    for (const entry of layers.values()) entry.request();
  };
  calendar.setRequestUpdate?.(redraw);
  return {
    refresh,
    setAxisLabels(next: DrawingAxisLabels | null) {
      axisLabels = next;
      for (const entry of layers.values()) entry.request();
    },
    releaseSeries(series: ISeriesApi<SeriesType>) {
      for (const [key, entry] of layers)
        if (entry.series === series) {
          entry.series.detachPrimitive(entry.primitive);
          layers.delete(key);
        }
    },
    redraw,
    dispose() {
      for (const entry of layers.values()) entry.series.detachPrimitive(entry.primitive);
      layers.clear();
    }
  };
}
