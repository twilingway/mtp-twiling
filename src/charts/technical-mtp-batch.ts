import type { NumericSeries } from "../model/technical-indicators/types.js";
import { lineColor } from "../model/candle-palette.js";
import type { TechnicalRenderOutput } from "./technical-render-data.js";
import { drawTechnicalPlotStyle, plotStyleUsesZero } from "./technical-plot-style-paint.js";

/** Numeric outputs stay public; only the native paint/carrier count is batched. */
export interface TechnicalMtpBatch {
  readonly key: string;
  readonly instanceId: string;
  readonly paneKey: string;
  readonly order: number;
  readonly timestamps: readonly number[];
  readonly outputs: readonly TechnicalRenderOutput[];
  readonly lower: NumericSeries;
  readonly upper: NumericSeries;
}
export interface TechnicalMtpProjection {
  readonly first: number;
  readonly last: number;
  readonly x: (index: number, timestamp: number) => number | null;
  readonly y: (value: number) => number | null;
  readonly horizontalPixelRatio?: number;
  readonly verticalPixelRatio?: number;
  readonly barSpacing?: number;
  readonly width?: number;
}

export function compileTechnicalMtpBatches(
  outputs: readonly TechnicalRenderOutput[]
): readonly TechnicalMtpBatch[] {
  const grouped = new Map<string, TechnicalRenderOutput[]>();
  for (const output of outputs) {
    if (!output.rasterBatchKey) continue;
    const plots = grouped.get(output.rasterBatchKey) ?? [];
    plots.push(output);
    grouped.set(output.rasterBatchKey, plots);
  }
  return [...grouped].map(([key, plots]) => {
    const first = plots[0]!;
    const lower = new Array<number | null>(first.timestamps.length).fill(null),
      upper = new Array<number | null>(first.timestamps.length).fill(null);
    for (const output of plots) {
      if (!output.style.visible) continue;
      const zero = plotStyleUsesZero(output.style.plotStyle ?? "line-breaks");
      for (let index = 0; index < lower.length; index++) {
        const value = output.values[index];
        if (value == null || !Number.isFinite(value)) continue;
        const low = zero ? Math.min(value, 0) : value,
          high = zero ? Math.max(value, 0) : value;
        lower[index] = lower[index] === null ? low : Math.min(lower[index]!, low);
        upper[index] = upper[index] === null ? high : Math.max(upper[index]!, high);
      }
    }
    return {
      key,
      instanceId: first.instanceId,
      paneKey: first.paneKey,
      order: first.order,
      timestamps: first.timestamps,
      outputs: plots,
      lower,
      upper
    };
  });
}

/** Inclusive visible-index envelope; hidden/null outputs never create a numeric domain. */
export function technicalMtpRange(
  batch: TechnicalMtpBatch,
  first: number,
  last: number
): { minValue: number; maxValue: number } | null {
  if (!Number.isFinite(first) || !Number.isFinite(last) || last < first) return null;
  let minValue = Infinity,
    maxValue = -Infinity;
  const end = Math.min(batch.timestamps.length - 1, Math.floor(last));
  for (let index = Math.max(0, Math.ceil(first)); index <= end; index++) {
    const low = batch.lower[index],
      high = batch.upper[index];
    if (low == null || high == null) continue;
    minValue = Math.min(minValue, low);
    maxValue = Math.max(maxValue, high);
  }
  return Number.isFinite(minValue) ? { minValue, maxValue } : null;
}

/** Both SDKs paint one batch on their own canvas, clipping to their own pane. */
export function drawTechnicalMtpBatch(
  context: CanvasRenderingContext2D,
  batch: TechnicalMtpBatch,
  projection: TechnicalMtpProjection
): void {
  const { first, last } = projection;
  if (!Number.isFinite(first) || !Number.isFinite(last) || last < first) return;
  const start = Math.max(0, Math.floor(first)),
    end = Math.min(batch.timestamps.length - 1, Math.ceil(last));
  if (end < start) return;
  const hx = projection.horizontalPixelRatio ?? 1,
    vy = projection.verticalPixelRatio ?? 1;
  context.save();
  try {
    context.globalAlpha = 1;
    context.globalCompositeOperation = "source-over";
    for (const output of batch.outputs) {
      if (!output.style.visible) continue;
      drawTechnicalPlotStyle(
        context,
        output.style.plotStyle ?? "line-breaks",
        output.style,
        start,
        end,
        (index) => {
          const value = output.values[index];
          if (value == null || !Number.isFinite(value)) return null;
          const x = projection.x(index, batch.timestamps[index]!),
            y = projection.y(value);
          return x !== null && y !== null && Number.isFinite(x) && Number.isFinite(y)
            ? { x, y }
            : null;
        },
        () => output.style.color,
        projection.barSpacing ?? 1,
        plotStyleUsesZero(output.style.plotStyle ?? "line-breaks") ? projection.y(0) : null,
        hx,
        vy
      );
      const value = output.values[batch.timestamps.length - 1],
        width = projection.width;
      if (!output.style.priceLine || value == null || !Number.isFinite(value) || !width) continue;
      const y = projection.y(value);
      if (y === null || !Number.isFinite(y)) continue;
      context.strokeStyle = lineColor(
        output.style.priceLineColor ?? output.style.color,
        output.style.opacity
      );
      context.lineWidth = hx;
      context.setLineDash([6 * hx, 4 * hx]);
      context.beginPath();
      context.moveTo(0, y * vy);
      context.lineTo(width * hx, y * vy);
      context.stroke();
    }
  } finally {
    context.restore();
  }
}
