import { shiftUtcMonths } from "../intervals/calendar.js";
import { NATIVE_TIMEFRAME_CONFIG } from "../intervals/native-timeframes.js";
import { getInterval, isIntervalId } from "../intervals/registry.js";
import type { IntervalId } from "../intervals/registry.js";
import { atrWithSmoothing as atr } from "./atr-calculation.js";
import { assertTechnicalBars } from "./data.js";
import type { NumericValue, TechnicalBar } from "./types.js";

export interface AtrTimeframeParameters {
  readonly length: number;
  readonly smoothing: "RMA" | "SMA" | "EMA" | "WMA";
  readonly timeframe?: "chart" | IntervalId;
  readonly waitForTimeframeCloses?: boolean;
}
export interface AtrTimeframeContext {
  readonly chartInterval?: IntervalId;
  readonly exchangeTimeZone?: string;
  readonly continuousSession?: boolean;
  readonly lastBarClosed?: boolean;
}
export interface AtrTimeframeResult {
  readonly status: "available" | "unavailable";
  readonly values: NumericValue[];
  readonly reason?: string;
}

const DAY = 86_400_000;
interface Period {
  start: number;
  end: number;
}
interface Group extends Period {
  first: number;
  last: number;
  sourceEnd: number;
  valid: boolean;
  bar: TechnicalBar;
  closed: boolean;
  developing: boolean;
  calculationIndex: number;
}

function months(interval: IntervalId): number | null {
  return interval.endsWith("M") ? Number.parseInt(interval, 10) : null;
}
function milliseconds(interval: IntervalId): number | null {
  const definition = getInterval(interval);
  if (definition.kind === "native") return NATIVE_TIMEFRAME_CONFIG[definition.id].ms;
  return definition.minutes ? definition.minutes * 60_000 : null;
}
function period(timestamp: number, interval: IntervalId): Period {
  const count = months(interval);
  if (count !== null) {
    const date = new Date(timestamp);
    const start = Date.UTC(
      date.getUTCFullYear(),
      Math.floor(date.getUTCMonth() / count) * count,
      1
    );
    return { start, end: shiftUtcMonths(start, count) };
  }
  if (interval === "1w") {
    const date = new Date(timestamp);
    const start = Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate() - ((date.getUTCDay() + 6) % 7)
    );
    return { start, end: start + 7 * DAY };
  }
  const duration = milliseconds(interval)!;
  const start = Math.floor(timestamp / duration) * duration;
  return { start, end: start + duration };
}
function compatibility(chart: IntervalId, target: IntervalId): string | null {
  const sourceMonths = months(chart),
    targetMonths = months(target),
    sourceMs = milliseconds(chart),
    targetMs = milliseconds(target);
  if (
    (sourceMonths !== null && targetMonths === null) ||
    (sourceMonths !== null && targetMonths !== null && targetMonths < sourceMonths) ||
    (sourceMs !== null && targetMs !== null && targetMs < sourceMs)
  )
    return "Для младшего расчётного интервала нужны исходные младшие свечи.";
  if (sourceMonths !== null && targetMonths !== null)
    return targetMonths % sourceMonths === 0
      ? null
      : "Расчётный интервал нельзя точно собрать из свечей графика.";
  if (sourceMs === null) return "Расчётный интервал нельзя точно собрать из свечей графика.";
  // Weeks cannot be split at month boundaries; months use their actual UTC calendar length.
  if (targetMonths !== null || target === "1w")
    return sourceMs <= DAY && DAY % sourceMs === 0
      ? null
      : "Календарный интервал нельзя точно собрать из свечей графика.";
  return targetMs !== null && targetMs % sourceMs === 0
    ? null
    : "Расчётный интервал нельзя точно собрать из свечей графика.";
}
function missingBar(timestamp: number): TechnicalBar {
  return { timestamp, open: null, high: null, low: null, close: null, volume: null };
}
function hasPrices(bar: TechnicalBar): boolean {
  return bar.open !== null && bar.high !== null && bar.low !== null && bar.close !== null;
}

/**
 * Local MTF ATR from supplied chart candles only. Higher intervals require an explicit continuous
 * UTC venue; exchange sessions and lower-interval candles are never inferred or fetched here.
 */
export function calculateAtrTimeframe(
  bars: readonly TechnicalBar[],
  parameters: AtrTimeframeParameters,
  context?: AtrTimeframeContext
): AtrTimeframeResult {
  assertTechnicalBars(bars);
  // Validate smoothing and length even when the requested interval is unavailable or history empty.
  atr([], parameters.length, parameters.smoothing);
  const target = parameters.timeframe ?? "chart";
  if (target !== "chart" && !isIntervalId(target)) throw new RangeError("Invalid ATR timeframe");
  if (
    parameters.waitForTimeframeCloses !== undefined &&
    typeof parameters.waitForTimeframeCloses !== "boolean"
  )
    throw new RangeError("Invalid ATR close policy");
  if (target === "chart" || target === context?.chartInterval)
    return {
      status: "available",
      values: atr(bars, parameters.length, parameters.smoothing)
    };
  const unavailable = (reason: string): AtrTimeframeResult => ({
    status: "unavailable",
    values: bars.map(() => null),
    reason
  });
  const chart = context?.chartInterval;
  if (!chart || !isIntervalId(chart))
    return unavailable("Для расчётного интервала нужен известный интервал графика.");
  const incompatible = compatibility(chart, target);
  if (incompatible) return unavailable(incompatible);
  if (!context.continuousSession || context.exchangeTimeZone !== "UTC")
    return unavailable(
      "Для этого рынка нужны подтверждённые границы биржевой сессии. Сейчас доступен интервал графика."
    );

  const groups: Group[] = [];
  for (let index = 0; index < bars.length; index++) {
    const source = bars[index]!,
      bucket = period(source.timestamp, target),
      sourcePeriod = period(source.timestamp, chart);
    if (sourcePeriod.start !== source.timestamp || sourcePeriod.end > bucket.end)
      return unavailable("Свечи графика не выровнены по выбранному расчётному интервалу.");
    let group = groups.at(-1);
    if (!group || group.start !== bucket.start) {
      group = {
        ...bucket,
        first: index,
        last: index,
        sourceEnd: source.timestamp,
        valid: source.timestamp === bucket.start,
        bar: { ...source, timestamp: bucket.start, volume: null },
        closed: false,
        developing: false,
        calculationIndex: -1
      };
      groups.push(group);
    }
    group.valid &&= source.timestamp === group.sourceEnd && hasPrices(source);
    group.bar = {
      timestamp: group.start,
      open: group.bar.open,
      high:
        group.bar.high === null || source.high === null
          ? null
          : Math.max(group.bar.high, source.high),
      low:
        group.bar.low === null || source.low === null ? null : Math.min(group.bar.low, source.low),
      close: source.close,
      volume: null
    };
    group.last = index;
    group.sourceEnd = sourcePeriod.end;
  }

  const calculationBars: TechnicalBar[] = [];
  let previous: Group | undefined;
  for (const group of groups) {
    const lastSourceClosed = group.last < bars.length - 1 || context.lastBarClosed === true;
    group.closed = group.valid && group.sourceEnd === group.end && lastSourceClosed;
    group.developing = group.valid && group.last === bars.length - 1 && !group.closed;
    // A wholly absent period explicitly breaks the preceding-close link, without inventing prices.
    if (previous && previous.end !== group.start) calculationBars.push(missingBar(previous.end));
    group.calculationIndex = calculationBars.length;
    calculationBars.push(group.closed || group.developing ? group.bar : missingBar(group.start));
    previous = group;
  }
  const calculated = atr(calculationBars, parameters.length, parameters.smoothing),
    values: NumericValue[] = bars.map(() => null),
    wait = parameters.waitForTimeframeCloses ?? true;
  let lastConfirmed: NumericValue = null;
  for (const group of groups) {
    if (!wait)
      for (let index = group.first; index <= group.last; index++) values[index] = lastConfirmed;
    if (group.closed) {
      lastConfirmed = calculated[group.calculationIndex] ?? null;
      values[group.last] = lastConfirmed;
    } else if (!wait && group.developing) {
      // Only the latest chart bar is live; historical child bars retain the previous closed value.
      values[group.last] = calculated[group.calculationIndex] ?? null;
    }
  }
  return { status: "available", values };
}
