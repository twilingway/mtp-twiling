import type { Candle, DrawingPoint, PixelPoint } from "./types.js";
import type { DrawingStudySettings } from "./drawing-study-settings.js";
import { shiftUtcMonths } from "./intervals/calendar.js";
import {
  createStudyGeometry,
  type DrawingDataContext,
  type StudyGeometry,
  type StudyGeometryInput,
  type StudyLabel
} from "./drawing-study-geometry.js";
import { drawingRangeGeometry, studyNumber } from "./drawing-range-geometry.js";

export interface DrawingPositionMetrics {
  reward: number;
  risk: number;
  ratio: number | null;
  quantity: number | null;
  profit: number | null;
  loss: number | null;
  valid: boolean;
}
const positive = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value) && value > 0;
/** Monetary planning units are calculated only from an explicitly supplied contract value. */
export function drawingPositionMetrics(
  direction: "longPosition" | "shortPosition",
  entry: number,
  target: number,
  stop: number,
  settings: DrawingStudySettings = {}
): DrawingPositionMetrics {
  const sign = direction === "longPosition" ? 1 : -1;
  const reward = sign * (target - entry),
    risk = sign * (entry - stop);
  const valid =
    [entry, target, stop, reward, risk].every(Number.isFinite) && reward >= 0 && risk > 0;
  const rawMultiplier =
    positive(settings.pointValue) && positive(settings.lotSize)
      ? settings.pointValue * settings.lotSize
      : null;
  const multiplier =
    rawMultiplier !== null && Number.isFinite(rawMultiplier) ? rawMultiplier : null;
  let quantity: number | null = valid && positive(settings.quantity) ? settings.quantity : null;
  if (quantity === null && valid && multiplier !== null && positive(settings.riskAmount))
    quantity = settings.riskAmount / (risk * multiplier);
  const finite = (value: number | null) =>
    value !== null && Number.isFinite(value) ? value : null;
  quantity = finite(quantity);
  return {
    reward,
    risk,
    valid,
    ratio: valid ? finite(reward / risk) : null,
    quantity,
    profit:
      quantity !== null && multiplier !== null ? finite(reward * quantity * multiplier) : null,
    loss: quantity !== null && multiplier !== null ? finite(-risk * quantity * multiplier) : null
  };
}

export type DrawingForecastStatus = "achieved" | "missed" | "pending" | "partial" | "invalid";
const emptyCandles: readonly Candle[] = [];
const forecastCache = new WeakMap<readonly Candle[], Map<string, DrawingForecastStatus>>();
/** A forecast is a user-authored scenario, evaluated solely against supplied observed candles. */
export function drawingForecastStatus(
  source: DrawingPoint,
  target: DrawingPoint,
  context: DrawingDataContext
): DrawingForecastStatus {
  const candles = context.candles ?? emptyCandles;
  const key = [
    source.timestamp,
    source.value,
    target.timestamp,
    target.value,
    context.intervalMs,
    context.timeframe
  ].join("|");
  let cache = forecastCache.get(candles);
  const cached = cache?.get(key);
  if (cached) return cached;
  const result = calculateForecastStatus(source, target, context);
  if (!cache) {
    cache = new Map();
    forecastCache.set(candles, cache);
  }
  if (cache.size >= 256) cache.clear();
  cache.set(key, result);
  return result;
}
function calculateForecastStatus(
  source: DrawingPoint,
  target: DrawingPoint,
  context: DrawingDataContext
): DrawingForecastStatus {
  if (
    target.timestamp <= source.timestamp ||
    ![source.timestamp, target.timestamp, source.value, target.value].every(Number.isFinite)
  )
    return "invalid";
  const candles = context.candles ?? [],
    first = candles[0];
  const interval = context.intervalMs;
  const months = context.timeframe?.match(/^(1|3|6|12)M$/)?.[1];
  const barEnd = (bar: (typeof candles)[number]): number | null =>
    bar.closesAt ??
    (interval && interval > 0
      ? bar.timestamp + interval
      : months
        ? shiftUtcMonths(bar.timestamp, Number(months))
        : null);
  // An OHLC candle cannot establish when a target was touched inside a partial boundary bar.
  const subsequent = candles.filter((bar) => {
    const end = barEnd(bar);
    return (
      bar.timestamp >= source.timestamp &&
      bar.timestamp < target.timestamp &&
      end !== null &&
      end <= target.timestamp
    );
  });
  if (
    subsequent.some((bar) =>
      target.value >= source.value ? bar.high >= target.value : bar.low <= target.value
    )
  )
    return "achieved";
  if (!first || first.timestamp > source.timestamp) return "partial";
  const last = candles.at(-1);
  if (!last) return "partial";
  const end = barEnd(last);
  if (
    last.timestamp < target.timestamp &&
    (end === null || end < target.timestamp || last.confirmed !== true)
  )
    return "pending";
  if (
    candles.some((bar) => {
      const end = barEnd(bar);
      return (
        (bar.timestamp < target.timestamp && end === null) ||
        (end !== null &&
          ((bar.timestamp < source.timestamp && end > source.timestamp) ||
            (bar.timestamp < target.timestamp && end > target.timestamp)))
      );
    })
  )
    return "partial";
  return "missed";
}
function arrow(a: PixelPoint, b: PixelPoint): PixelPoint[] {
  const angle = Math.atan2(b.y - a.y, b.x - a.x),
    size = Math.min(12, Math.hypot(b.x - a.x, b.y - a.y) / 3);
  return [
    {
      x: b.x - Math.cos(angle - Math.PI / 6) * size,
      y: b.y - Math.sin(angle - Math.PI / 6) * size
    },
    b,
    { x: b.x - Math.cos(angle + Math.PI / 6) * size, y: b.y - Math.sin(angle + Math.PI / 6) * size }
  ];
}
function positionGeometry(input: StudyGeometryInput): StudyGeometry | null {
  const { points, drawing, style } = input,
    [a, b, c] = points;
  const [entry, target, stop] = drawing.points;
  if (!a || !b || !c || !entry || !target || !stop) return null;
  if (drawing.name !== "longPosition" && drawing.name !== "shortPosition") return null;
  const stats = drawingPositionMetrics(
    drawing.name,
    entry.value,
    target.value,
    stop.value,
    drawing.settings?.study
  );
  const left = Math.min(a.x, b.x),
    right = Math.max(a.x, b.x);
  const box = (y: number): PixelPoint[] => [
    { x: left, y: a.y },
    { x: right, y: a.y },
    { x: right, y },
    { x: left, y }
  ];
  const reward = box(b.y),
    risk = box(c.y);
  const green = "#089981",
    red = "#f23645";
  const formatPrice = input.context.formatPrice ?? studyNumber;
  const labels: StudyLabel[] = style.labels
    ? [
        {
          point: { x: (left + right) / 2, y: b.y },
          text: `Цель: ${formatPrice(target.value)} · Δ ${studyNumber(stats.reward)}`,
          color: green,
          align: "center",
          vertical: b.y < a.y ? "bottom" : "top"
        },
        {
          point: { x: (left + right) / 2, y: c.y },
          text: `Стоп: ${formatPrice(stop.value)} · Δ ${studyNumber(stats.risk)}`,
          color: red,
          align: "center",
          vertical: c.y < a.y ? "bottom" : "top"
        },
        {
          point: { x: (left + right) / 2, y: a.y },
          align: "center",
          text:
            `Вход: ${formatPrice(entry.value)} · R:R ${stats.ratio === null ? "—" : studyNumber(stats.ratio)}` +
            (stats.quantity === null ? "" : `\nКоличество: ${studyNumber(stats.quantity)}`) +
            (stats.profit === null || stats.loss === null
              ? ""
              : `\nПлан, ед.: +${studyNumber(stats.profit)} / ${studyNumber(stats.loss)}`)
        }
      ]
    : [];
  return createStudyGeometry(
    [
      { points: reward, closed: true, color: green },
      { points: risk, closed: true, color: red },
      {
        points: [
          { x: left, y: a.y },
          { x: right, y: a.y }
        ]
      }
    ],
    style.fill
      ? [
          { points: reward, color: green },
          { points: risk, color: red }
        ]
      : [],
    labels,
    [...reward, ...risk],
    stats.valid
      ? undefined
      : {
          kind: "unavailable",
          text: "Проверьте направление цели и стопа; риск должен быть больше нуля"
        }
  );
}

function forecastGeometry(input: StudyGeometryInput): StudyGeometry | null {
  const { points, drawing, context, style } = input,
    [a, b] = points,
    [source, target] = drawing.points;
  if (!a || !b || !source || !target) return null;
  const status = drawingForecastStatus(source, target, context);
  const names: Record<DrawingForecastStatus, string> = {
    achieved: "Цель достигнута",
    missed: "Цель не достигнута",
    pending: "Ожидает данных",
    partial: "Недостаточно истории",
    invalid: "Цель должна быть позже исходной точки"
  };
  const formatPrice = context.formatPrice ?? studyNumber;
  const labels: StudyLabel[] = style.labels
    ? [
        { point: a, text: `Сценарий: ${formatPrice(source.value)}`, vertical: "top" },
        { point: b, text: `${formatPrice(target.value)}\n${names[status]}`, vertical: "bottom" }
      ]
    : [];
  return createStudyGeometry(
    [{ points: [a, b] }, { points: arrow(a, b) }],
    [],
    labels,
    points,
    status === "partial"
      ? { kind: "partial", text: names[status] }
      : status === "invalid"
        ? { kind: "unavailable", text: names[status] }
        : undefined
  );
}

/** A genuine circular sector: anchor two sets radius; anchor three sets the signed sweep. */
function sectorGeometry(input: StudyGeometryInput): StudyGeometry | null {
  const { points, style } = input,
    [a, b, c] = points;
  if (!a || !b || !c) return null;
  const radius = Math.hypot(b.x - a.x, b.y - a.y),
    start = Math.atan2(b.y - a.y, b.x - a.x);
  let sweep = Math.atan2(c.y - a.y, c.x - a.x) - start;
  while (sweep > Math.PI) sweep -= 2 * Math.PI;
  while (sweep < -Math.PI) sweep += 2 * Math.PI;
  const count = Math.max(12, Math.min(256, Math.ceil((Math.abs(sweep) * radius) / 4)));
  const arc = Array.from({ length: count + 1 }, (_, index) => {
    const angle = start + (sweep * index) / count;
    return { x: a.x + radius * Math.cos(angle), y: a.y + radius * Math.sin(angle) };
  });
  const sector = [a, ...arc];
  return createStudyGeometry(
    [{ points: sector, closed: true }],
    style.fill ? [{ points: sector }] : [],
    style.labels ? [{ point: a, text: "Сценарий цены", vertical: "top" }] : [],
    sector
  );
}

export function drawingPlanningGeometry(input: StudyGeometryInput): StudyGeometry | null {
  if (
    !input.points.every((point) =>
      [point.x, point.y].every((value) => Number.isFinite(value) && Math.abs(value) <= 1e9)
    )
  )
    return null;
  if (!input.drawing.points.every((point) => [point.timestamp, point.value].every(Number.isFinite)))
    return null;
  if (input.drawing.name === "longPosition" || input.drawing.name === "shortPosition")
    return positionGeometry(input);
  if (input.drawing.name === "forecast") return forecastGeometry(input);
  if (input.drawing.name === "projection") return sectorGeometry(input);
  return drawingRangeGeometry(input);
}
