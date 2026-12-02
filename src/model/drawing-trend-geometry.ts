import type { Candle, DrawingPoint, PixelPoint } from "./types.js";
import type { DrawingPriceSource } from "./drawing-study-settings.js";
import {
  createStudyGeometry,
  type StudyFill,
  type StudyGeometry,
  type StudyGeometryInput,
  type StudyLabel,
  type StudyStroke
} from "./drawing-study-geometry.js";
import { pitchforkConstruction, type PitchforkKind } from "./drawing-pitchfork-geometry.js";
import { logicalForTime } from "./intervals/projected-time.js";
import { continuousTimeForLogical } from "./intervals/continuous-time.js";

const tools: readonly string[] = [
  "infoLine",
  "trendAngle",
  "crossLine",
  "parallelChannel",
  "regressionTrend",
  "flatTopBottom",
  "disjointChannel",
  "pitchfork",
  "schiffPitchfork",
  "modifiedSchiffPitchfork",
  "insidePitchfork"
];
const midpoint = (a: PixelPoint, b: PixelPoint): PixelPoint => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2
});
const finitePoint = (p: PixelPoint) => Number.isFinite(p.x) && Number.isFinite(p.y);
const numberText = (value: number) => Number(value.toPrecision(6)).toString();

/** Clip finite lines and extensions before painting or hit testing, including vertical lines. */
export function clipTrendLine(
  a: PixelPoint,
  b: PixelPoint,
  width: number,
  height: number,
  left = false,
  right = false
): PixelPoint[] {
  if (![a, b].every(finitePoint) || ![width, height].every((v) => Number.isFinite(v) && v >= 0))
    return [];
  if (a.x > b.x || (a.x === b.x && a.y > b.y)) [a, b] = [b, a];
  const dx = b.x - a.x,
    dy = b.y - a.y;
  if (Math.abs(dx) + Math.abs(dy) < 1e-10)
    return a.x >= 0 && a.x <= width && a.y >= 0 && a.y <= height ? [a, b] : [];
  let start = left ? -Infinity : 0,
    end = right ? Infinity : 1;
  for (const [origin, delta, limit] of [
    [a.x, dx, width],
    [a.y, dy, height]
  ]) {
    if (Math.abs(delta!) < 1e-12) {
      if (origin! < 0 || origin! > limit!) return [];
    } else {
      const lo = -origin! / delta!,
        hi = (limit! - origin!) / delta!;
      start = Math.max(start, Math.min(lo, hi));
      end = Math.min(end, Math.max(lo, hi));
    }
  }
  return start <= end && Number.isFinite(start) && Number.isFinite(end)
    ? [
        { x: a.x + dx * start, y: a.y + dy * start },
        { x: a.x + dx * end, y: a.y + dy * end }
      ]
    : [];
}

export interface RegressionStatistics {
  count: number;
  intercept: number;
  slope: number;
  deviation: number;
  correlation: number;
}
function price(candle: Candle, source: DrawingPriceSource): number {
  if (source === "hl2") return (candle.high + candle.low) / 2;
  if (source === "hlc3") return (candle.high + candle.low + candle.close) / 3;
  if (source === "ohlc4") return (candle.open + candle.high + candle.low + candle.close) / 4;
  return candle[source];
}
/** OLS on actual bar indices. Bands use population RMS of the fitted residuals. */
export function regressionStatistics(
  candles: readonly Candle[],
  source: DrawingPriceSource = "close"
): RegressionStatistics | null {
  const n = candles.length;
  if (n < 2) return null;
  const values = candles.map((candle) => price(candle, source));
  if (!values.every(Number.isFinite)) return null;
  const average = values.reduce((sum, value) => sum + value, 0) / n,
    center = (n - 1) / 2;
  let xx = 0,
    yy = 0,
    xy = 0;
  for (let index = 0; index < n; index++) {
    const dx = index - center,
      dy = values[index]! - average;
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }
  const slope = xy / xx,
    intercept = average - slope * center;
  let residual = 0;
  for (let index = 0; index < n; index++)
    residual += (values[index]! - intercept - slope * index) ** 2;
  const result = {
    count: n,
    intercept,
    slope,
    deviation: Math.sqrt(residual / n),
    correlation: yy > 0 ? Math.max(-1, Math.min(1, xy / Math.sqrt(xx * yy))) : 0
  };
  return Object.values(result).every(Number.isFinite) ? result : null;
}

function candleRange(candles: readonly Candle[], a: number, b: number): readonly Candle[] | null {
  const low = Math.min(a, b),
    high = Math.max(a, b);
  if (!candles.length || low < candles[0]!.timestamp || high > candles.at(-1)!.timestamp)
    return null;
  const first = candles.findIndex((candle) => candle.timestamp >= low);
  if (first < 0) return null;
  let last = first;
  while (last + 1 < candles.length && candles[last + 1]!.timestamp <= high) last++;
  const selected = candles.slice(first, last + 1);
  return selected.length >= 2 &&
    selected.every(
      (candle, index) =>
        Number.isFinite(candle.timestamp) &&
        (!index || candle.timestamp > selected[index - 1]!.timestamp)
    )
    ? selected
    : null;
}
const regressionCache = new WeakMap<
  readonly Candle[],
  Map<
    string,
    {
      bars: readonly Candle[];
      stats: RegressionStatistics;
    }
  >
>();
function regressionData(input: StudyGeometryInput) {
  const [a, b] = input.drawing.points,
    candles = input.context.candles;
  if (!a || !b || !candles) return null;
  const source = input.drawing.settings?.study?.source ?? "close";
  const key = `${Math.min(a.timestamp, b.timestamp)}:${Math.max(a.timestamp, b.timestamp)}:${source}`;
  let cache = regressionCache.get(candles);
  if (!cache) {
    cache = new Map();
    regressionCache.set(candles, cache);
  }
  const stored = cache.get(key);
  if (stored) return stored;
  const bars = candleRange(candles, a.timestamp, b.timestamp);
  const stats = bars && regressionStatistics(bars, source);
  if (!bars || !stats) return null;
  if (cache.size >= 32) cache.clear();
  const result = { bars, stats };
  cache.set(key, result);
  return result;
}

function domain(input: StudyGeometryInput) {
  const candles = input.context.candles ?? [];
  const interval = input.context.intervalMs;
  const logical =
    candles.length > 0 && (interval === null || (interval !== undefined && interval > 0));
  const anchors = input.drawing.points.map((point) => ({
    x: logical ? logicalForTime(candles, point.timestamp, interval) : point.timestamp,
    y: point.value
  }));
  const project = (point: PixelPoint) => {
    const timestamp = logical ? continuousTimeForLogical(candles, point.x, interval) : point.x;
    return timestamp === null ? null : input.project({ timestamp, value: point.y });
  };
  return { anchors, project };
}

function duration(milliseconds: number): string {
  if (!Number.isFinite(milliseconds)) return "—";
  const seconds = Math.abs(milliseconds) / 1000;
  if (seconds < 60) return `${numberText(seconds)} с`;
  if (seconds < 3600) return `${numberText(seconds / 60)} мин`;
  if (seconds < 86400) return `${numberText(seconds / 3600)} ч`;
  return `${numberText(seconds / 86400)} дн`;
}

/** All geometry is shared by the two chart engines, picking and marquee selection. */
export function drawingTrendGeometry(input: StudyGeometryInput): StudyGeometry | null {
  const { drawing, points, width, height, style, context } = input,
    tool = drawing.name,
    study = drawing.settings?.study;
  if (
    !tools.includes(tool) ||
    !points[0] ||
    drawing.points.length !== points.length ||
    !points.every(finitePoint) ||
    ![width, height].every((n) => Number.isFinite(n) && n >= 0 && n <= 1e7) ||
    !drawing.points.every((p) => Number.isFinite(p.timestamp) && Number.isFinite(p.value))
  )
    return null;
  const strokes: StudyStroke[] = [],
    fills: StudyFill[] = [],
    labels: StudyLabel[] = [];
  const finish = (status?: StudyGeometry["status"]) =>
    createStudyGeometry(strokes, fills, labels, points, status);
  const add = (a: PixelPoint, b: PixelPoint, median = false) => {
    const clipped = clipTrendLine(a, b, width, height, style.extendLeft, style.extendRight);
    if (clipped.length === 2)
      strokes.push({ points: clipped, ...(median ? { lineStyle: "dashed" as const } : {}) });
    return clipped;
  };
  const band = (one: PixelPoint[], two: PixelPoint[]) => {
    if (style.fill && one.length === 2 && two.length === 2)
      fills.push({ points: [...one, ...two.toReversed()] });
  };
  const [a, b] = points;
  if (tool === "crossLine") {
    strokes.push(
      {
        points: [
          { x: 0, y: a.y },
          { x: width, y: a.y }
        ]
      },
      {
        points: [
          { x: a.x, y: 0 },
          { x: a.x, y: height }
        ]
      }
    );
    if (style.labels) {
      const anchor = drawing.points[0]!,
        date = new Date(anchor.timestamp);
      labels.push({
        point: a,
        text: `${context.formatPrice?.(anchor.value) ?? numberText(anchor.value)} · ${context.formatTime?.(anchor.timestamp) ?? (Number.isFinite(date.getTime()) ? date.toISOString() : numberText(anchor.timestamp))}`
      });
    }
    return finish();
  }
  if (!a || !b) return finish();
  if (tool === "infoLine" || tool === "trendAngle") {
    add(a, b);
    const angle = (Math.atan2(a.y - b.y, b.x - a.x) * 180) / Math.PI;
    if (tool === "trendAngle" && Math.hypot(b.x - a.x, b.y - a.y) > 1e-8) {
      const radius = Math.min(28, Math.hypot(b.x - a.x, b.y - a.y) / 3);
      const sweep = (-angle * Math.PI) / 180;
      strokes.push({
        points: Array.from({ length: 25 }, (_, index) => ({
          x: a.x + radius * Math.cos((sweep * index) / 24),
          y: a.y + radius * Math.sin((sweep * index) / 24)
        }))
      });
    }
    if (style.labels) {
      const [one, two] = drawing.points as [DrawingPoint, DrawingPoint];
      const delta = two.value - one.value;
      if (!Number.isFinite(delta)) return null;
      const stats = [`Δ ${context.formatPrice?.(delta) ?? numberText(delta)}`];
      const percent = (delta / Math.abs(one.value)) * 100;
      if (Number.isFinite(percent)) stats.push(`${numberText(percent)}%`);
      if (context.priceStep && context.priceStep > 0 && Number.isFinite(delta / context.priceStep))
        stats.push(`${numberText(delta / context.priceStep)} тик.`);
      if (context.candles?.length && context.intervalMs !== undefined)
        stats.push(
          `${numberText(
            Math.abs(
              logicalForTime(context.candles, two.timestamp, context.intervalMs) -
                logicalForTime(context.candles, one.timestamp, context.intervalMs)
            )
          )} бар.`
        );
      stats.push(duration(two.timestamp - one.timestamp), `${numberText(angle)}°`);
      labels.push({
        point: midpoint(a, b),
        text: tool === "trendAngle" ? stats.at(-1)! : stats.join(" · "),
        align: "center",
        vertical: "top"
      });
    }
    return finish();
  }
  if (tool === "regressionTrend") {
    const result = regressionData(input);
    if (!result) {
      const text = "Недостаточно свечей для регрессии";
      labels.push({ point: midpoint(a, b), text, align: "center" });
      return finish({ kind: "unavailable", text });
    }
    const { bars, stats } = result;
    const line = (offset: number) => {
      const from = input.project({
        timestamp: bars[0]!.timestamp,
        value: stats.intercept + offset
      });
      const to = input.project({
        timestamp: bars.at(-1)!.timestamp,
        value: stats.intercept + stats.slope * (stats.count - 1) + offset
      });
      return from && to ? add(from, to) : [];
    };
    const upper = study?.upperDeviation ?? 2,
      lower = study?.lowerDeviation ?? 2;
    if (![upper, lower].every((n) => Number.isFinite(n) && n >= 0)) return null;
    const up = line(stats.deviation * upper),
      down = line(-stats.deviation * lower);
    band(up, down);
    if (study?.showMedian !== false) line(0);
    const center = input.project({
      timestamp: bars[Math.floor((stats.count - 1) / 2)]!.timestamp,
      value: stats.intercept + stats.slope * Math.floor((stats.count - 1) / 2)
    });
    if (style.labels && center && finitePoint(center))
      labels.push({
        point: center,
        text: `R ${numberText(stats.correlation)} · n=${stats.count}`,
        align: "center"
      });
    return finish();
  }
  const model = domain(input),
    [one, two, three] = model.anchors;
  if (!one || !two || !three) return finish();
  const projected = (line: [PixelPoint, PixelPoint], median = false) => {
    const from = model.project(line[0]),
      to = model.project(line[1]);
    return from && to ? add(from, to, median) : [];
  };
  if (tool.endsWith("Pitchfork") || tool === "pitchfork") {
    const fork = pitchforkConstruction(tool as PitchforkKind, model.anchors);
    if (!fork) return finish();
    const lower = projected(fork.sides[0]),
      upper = projected(fork.sides[1]);
    band(lower, upper);
    if (study?.showMedian !== false) projected(fork.median, true);
  } else {
    let other: [PixelPoint, PixelPoint];
    if (tool === "flatTopBottom")
      other = [
        { x: one.x, y: three.y },
        { x: two.x, y: three.y }
      ];
    else if (tool === "disjointChannel")
      other = [three, { x: three.x + two.x - one.x, y: three.y + two.y - one.y }];
    else if (Math.abs(two.x - one.x) > 1e-10) {
      const offset = three.y - one.y - ((two.y - one.y) * (three.x - one.x)) / (two.x - one.x);
      other = [
        { x: one.x, y: one.y + offset },
        { x: two.x, y: two.y + offset }
      ];
    } else
      other = [
        { x: three.x, y: one.y },
        { x: three.x, y: two.y }
      ];
    const base = projected([one, two]),
      counterpart = projected(other);
    band(base, counterpart);
    if (study?.showMedian !== false)
      projected([midpoint(one, other[0]), midpoint(two, other[1])], true);
  }
  return finish();
}
