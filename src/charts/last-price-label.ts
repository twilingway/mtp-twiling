import type { Candle } from "../model/types.js";

/** Tied to one candle so a delayed calendar response cannot label its successor. */
export interface CandleCountdownLabel {
  timestamp: number;
  text: string;
}

export function lastPriceBar(data: readonly Candle[]): Candle | undefined {
  const bar = data.at(-1);
  return Number.isFinite(bar?.close) ? bar : undefined;
}

export function matchingCountdown(
  countdown: CandleCountdownLabel | null,
  bar: Candle | undefined
): string | null {
  return bar && countdown?.timestamp === bar.timestamp && countdown.text ? countdown.text : null;
}

export interface LastPriceLabelPaint {
  y: number;
  width: number;
  height: number;
  price: string;
  countdown: string;
  fill: string;
  axisBackground: string;
  text: string;
  fontSize: number;
}

export const PRICE_LABEL_FONT =
  '-apple-system,BlinkMacSystemFont,"Trebuchet MS",Roboto,Ubuntu,sans-serif';
export const PRICE_LABEL_PADDING = 8;

/** Both rows share one background and one native price-axis coordinate. */
export function paintLastPriceLabel(
  ctx: CanvasRenderingContext2D,
  label: LastPriceLabelPaint
): void {
  if (!Number.isFinite(label.y) || label.y < 0 || label.y > label.height || label.width <= 0)
    return;
  const rowHeight = label.fontSize + 6;
  const top = Math.round(label.y - rowHeight / 2);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, label.width, label.height);
  ctx.clip();
  ctx.font = `${label.fontSize}px ${PRICE_LABEL_FONT}`;
  const width = Math.min(
    label.width,
    Math.ceil(
      Math.max(ctx.measureText(label.price).width, ctx.measureText(label.countdown).width) +
        PRICE_LABEL_PADDING
    )
  );
  ctx.fillStyle = label.fill;
  ctx.fillRect(0, top, width, rowHeight * 2);
  if (width < label.width) {
    // Cover any native tick text extending beyond the compact badge.
    ctx.fillStyle = label.axisBackground;
    ctx.fillRect(width, top, label.width - width, rowHeight * 2);
  }
  ctx.fillStyle = label.text;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const textWidth = Math.max(1, width - PRICE_LABEL_PADDING);
  ctx.fillText(label.price, width / 2, label.y, textWidth);
  ctx.fillText(label.countdown, width / 2, label.y + rowHeight, textWidth);
  ctx.restore();
}
