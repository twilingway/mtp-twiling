import type { Candle, DrawingPoint } from "./types.js";
import {
  createStudyGeometry,
  type DrawingDataContext,
  type StudyGeometry,
  type StudyGeometryInput,
  type StudyLabel
} from "./drawing-study-geometry.js";

export interface DrawingRangeMetrics {
  price: number;
  percent: number | null;
  ticks: number | null;
  elapsedMs: number;
  bars: number | null;
  volume: number | null;
  partial: boolean;
}
const positive = (value: number | null | undefined): value is number =>
  value !== null && value !== undefined && Number.isFinite(value) && value > 0;
export const studyNumber = (value: number): string =>
  Number.isFinite(value) ? Number(value.toPrecision(8)).toLocaleString("ru-RU") : "—";
const emptyCandles: readonly Candle[] = [];
const metricCache = new WeakMap<readonly Candle[], Map<string, DrawingRangeMetrics>>();

/** Time gaps between sessions occupy one logical bar, rather than many absent candles. */
function logicalIndex(timestamp: number, bars: readonly Candle[], interval?: number | null) {
  const first = bars[0],
    last = bars.at(-1);
  if (!first || !last) return null;
  if (timestamp < first.timestamp)
    return positive(interval) ? (timestamp - first.timestamp) / interval : null;
  if (timestamp > last.timestamp)
    return positive(interval) ? bars.length - 1 + (timestamp - last.timestamp) / interval : null;
  let low = 0,
    high = bars.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (bars[middle]!.timestamp < timestamp) low = middle + 1;
    else high = middle;
  }
  const right = bars[low]!;
  if (right.timestamp === timestamp || low === 0) return low;
  const left = bars[low - 1]!;
  return low - 1 + (timestamp - left.timestamp) / (right.timestamp - left.timestamp);
}

export function drawingRangeMetrics(
  a: DrawingPoint,
  b: DrawingPoint,
  context: DrawingDataContext = {}
): DrawingRangeMetrics {
  const candles = context.candles ?? emptyCandles;
  const key = [
    a.timestamp,
    a.value,
    b.timestamp,
    b.value,
    context.intervalMs,
    context.priceStep
  ].join("|");
  let cache = metricCache.get(candles);
  const cached = cache?.get(key);
  if (cached) return cached;
  const price = b.value - a.value;
  const from = Math.min(a.timestamp, b.timestamp),
    to = Math.max(a.timestamp, b.timestamp);
  const first = candles[0],
    last = candles.at(-1);
  const left = logicalIndex(from, candles, context.intervalMs);
  const right = logicalIndex(to, candles, context.intervalMs);
  const selected = candles.filter((bar) => bar.timestamp >= from && bar.timestamp <= to);
  const result: DrawingRangeMetrics = {
    price,
    percent: a.value === 0 ? null : (price / Math.abs(a.value)) * 100,
    ticks: positive(context.priceStep) ? price / context.priceStep : null,
    elapsedMs: to - from,
    bars: left === null || right === null ? null : Math.abs(right - left),
    volume: selected.length ? selected.reduce((total, bar) => total + bar.volume, 0) : null,
    partial: !first || !last || from < first.timestamp || to > last.timestamp
  };
  if (!cache) {
    cache = new Map();
    metricCache.set(candles, cache);
  }
  if (cache.size >= 256) cache.clear();
  cache.set(key, result);
  return result;
}
export function studyDuration(milliseconds: number): string {
  const seconds = Math.floor(Math.abs(milliseconds) / 1000);
  const days = Math.floor(seconds / 86400),
    hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60),
    remainder = seconds % 60;
  return [
    days && `${days} д`,
    hours && `${hours} ч`,
    minutes && `${minutes} мин`,
    (remainder || seconds === 0) && `${remainder} с`
  ]
    .filter(Boolean)
    .join(" ");
}

export function drawingRangeGeometry(input: StudyGeometryInput): StudyGeometry | null {
  const { drawing, points, context, style, width, height } = input;
  if (!["priceRange", "dateRange", "dateAndPriceRange"].includes(drawing.name)) return null;
  const [a, b] = points,
    [source, target] = drawing.points;
  if (!a || !b || !source || !target) return null;
  const price = drawing.name !== "dateRange",
    time = drawing.name !== "priceRange";
  const stats = drawingRangeMetrics(source, target, context);
  const left = style.extendLeft && !time ? 0 : Math.min(a.x, b.x);
  const right = style.extendRight && !time ? width : Math.max(a.x, b.x);
  const top = style.extendLeft && !price ? 0 : Math.min(a.y, b.y);
  const bottom = style.extendRight && !price ? height : Math.max(a.y, b.y);
  const box = [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom }
  ];
  const texts: string[] = [];
  if (price)
    texts.push(
      `Δ ${studyNumber(stats.price)} (${stats.percent === null ? "—" : studyNumber(stats.percent)}%)`,
      `Тики: ${stats.ticks === null ? "—" : studyNumber(stats.ticks)}`
    );
  if (time)
    texts.push(
      `${studyDuration(stats.elapsedMs)} · ${stats.bars === null ? "—" : studyNumber(stats.bars)} бар.`,
      `Объём: ${stats.volume === null ? "нет данных" : studyNumber(stats.volume)}${stats.partial ? " · неполные данные" : ""}`
    );
  const labels: StudyLabel[] = style.labels
    ? [
        {
          point: { x: (left + right) / 2, y: top - 8 },
          text: texts.join("\n"),
          align: "center",
          vertical: "bottom"
        }
      ]
    : [];
  const strokes = [
    { points: box, closed: true },
    {
      points: price
        ? [
            { x: a.x, y: a.y },
            { x: a.x, y: b.y }
          ]
        : [
            { x: a.x, y: a.y },
            { x: b.x, y: a.y }
          ]
    }
  ];
  return createStudyGeometry(
    strokes,
    style.fill ? [{ points: box }] : [],
    labels,
    box,
    time && stats.partial ? { kind: "partial", text: "Статистика по доступным свечам" } : undefined
  );
}
