import { LineSeries } from "lightweight-charts";
import type {
  IChartApi,
  IPaneApi,
  IPrimitivePaneRenderer,
  ISeriesApi,
  ISeriesPrimitive,
  SeriesType,
  Time,
  UTCTimestamp
} from "lightweight-charts";
import { drawTechnicalMtpBatch, technicalMtpRange } from "./technical-mtp-batch.js";
import type { TechnicalMtpBatch } from "./technical-mtp-batch.js";
import { lineColor } from "../model/candle-palette.js";

/** One native numeric carrier and one raster primitive per MTP instance, regardless of MA count. */
export function lightweightTechnicalMtp(
  chart: IChartApi,
  alive: () => boolean,
  onSeriesRemoved?: (series: ISeriesApi<SeriesType>) => void
) {
  const owned = new Map<
    string,
    {
      series: ISeriesApi<"Line">;
      primitive: ISeriesPrimitive<Time>;
      update: (batch: TechnicalMtpBatch) => void;
      dispose: () => void;
    }
  >();
  return {
    series: (key: string) => owned.get(key)?.series,
    allSeries: () => [...owned.values()].map((entry) => entry.series),
    update(batches: readonly TechnicalMtpBatch[], paneFor: (key: string) => IPaneApi<Time>) {
      const active = new Set(batches.map((batch) => batch.key));
      for (const [key, entry] of owned)
        if (!active.has(key)) {
          entry.dispose();
          owned.delete(key);
        }
      for (const next of batches) {
        const pane = paneFor(next.paneKey);
        let entry = owned.get(next.key);
        if (!entry) {
          let batch = next,
            request = () => {},
            attached = false;
          const series = chart.addSeries(
            LineSeries,
            {
              color: "transparent",
              lineVisible: false,
              pointMarkersVisible: false,
              priceLineVisible: false,
              priceLineColor: "",
              lastValueVisible: false,
              crosshairMarkerVisible: false,
              priceScaleId: "right",
              priceFormat: {
                type: "price",
                precision: next.outputs[0]?.precision ?? 6,
                minMove: 10 ** -(next.outputs[0]?.precision ?? 6)
              },
              autoscaleInfoProvider: () => {
                if (!alive()) return null;
                const range = chart.timeScale().getVisibleLogicalRange();
                const priceRange = range && technicalMtpRange(batch, range.from, range.to);
                return priceRange ? { priceRange } : null;
              }
            },
            pane.paneIndex()
          );
          const renderer: IPrimitivePaneRenderer = {
            draw(target) {
              if (!attached || !alive()) return;
              const range = chart.timeScale().getVisibleLogicalRange();
              if (!range) return;
              target.useBitmapCoordinateSpace((scope) => {
                const ctx = scope.context,
                  hx = scope.horizontalPixelRatio,
                  vy = scope.verticalPixelRatio;
                ctx.save();
                try {
                  ctx.beginPath();
                  ctx.rect(0, 0, scope.bitmapSize.width, scope.bitmapSize.height);
                  ctx.clip();
                  drawTechnicalMtpBatch(ctx, batch, {
                    first: range.from,
                    last: range.to,
                    x: (_index, timestamp) =>
                      chart
                        .timeScale()
                        .timeToCoordinate(Math.floor(timestamp / 1000) as UTCTimestamp),
                    y: (value) => series.priceToCoordinate(value),
                    horizontalPixelRatio: hx,
                    verticalPixelRatio: vy,
                    width: scope.bitmapSize.width / hx,
                    barSpacing: chart.timeScale().options().barSpacing
                  });
                } finally {
                  ctx.restore();
                }
              });
            }
          };
          const primitive: ISeriesPrimitive<Time> = {
            attached: ({ requestUpdate }) => {
              request = requestUpdate;
              attached = true;
            },
            detached: () => {
              request = () => {};
              attached = false;
            },
            paneViews: () => [{ zOrder: () => "normal", renderer: () => renderer }],
            priceAxisViews: () => {
              if (!attached || !alive()) return [];
              return batch.outputs.flatMap((output) => {
                const value = output.values.at(-1);
                if (
                  !output.style.visible ||
                  !output.priceScaleLabels ||
                  value == null ||
                  !Number.isFinite(value)
                )
                  return [];
                const y = series.priceToCoordinate(value);
                if (y === null || !Number.isFinite(y)) return [];
                return [
                  {
                    coordinate: () => y,
                    text: () => value.toFixed(output.precision ?? 6),
                    textColor: () => "#ffffff",
                    backColor: () => lineColor(output.style.color, output.style.opacity)
                  }
                ];
              });
            }
          };
          series.attachPrimitive(primitive);
          entry = {
            series,
            primitive,
            update(next) {
              batch = next;
              const precision = next.outputs[0]?.precision ?? 6;
              series.applyOptions({
                priceFormat: { type: "price", precision, minMove: 10 ** -precision }
              });
              // A real finite envelope supplies native firstValue without inventing warm-up data.
              series.setData(
                batch.timestamps.map((timestamp, index) => ({
                  time: Math.floor(timestamp / 1000) as UTCTimestamp,
                  ...(batch.lower[index] != null ? { value: batch.lower[index] } : {})
                }))
              );
              request();
            },
            dispose() {
              onSeriesRemoved?.(series);
              series.detachPrimitive(primitive);
              chart.removeSeries(series);
            }
          };
          owned.set(next.key, entry);
        }
        if (entry.series.getPane() !== pane) entry.series.moveToPane(pane.paneIndex());
        entry.update(next);
      }
    },
    dispose() {
      for (const entry of owned.values()) entry.dispose();
      owned.clear();
    }
  };
}
