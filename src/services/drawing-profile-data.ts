import { shiftTimeframe } from "../model/intervals/calendar.js";
import { NATIVE_TIMEFRAME_CONFIG } from "../model/intervals/native-timeframes.js";
import { assertTechnicalBars } from "../model/technical-indicators/data.js";
import type { Candle, DrawingDraft, HistoryRange, Timeframe } from "../model/types.js";
import type { CandleOptions, CandleResult } from "./types.js";

export const MAX_DRAWING_PROFILE_BARS = 5_000;
const candidates: readonly Timeframe[] = ["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1d"];
export interface DrawingProfileRequest extends HistoryRange {
  timeframe: Timeframe;
  intervalMs: number;
}
export interface DrawingProfileReader {
  loadCandles(
    symbol: string,
    timeframe: Timeframe,
    range: HistoryRange,
    options: CandleOptions
  ): Promise<Pick<CandleResult, "symbol" | "timeframe" | "candles" | "requestedRangeCovered">>;
}
export interface DrawingProfileHistory {
  candles: readonly Candle[];
  timeframe: Timeframe;
  intervalMs: number;
  status: "ready" | "partial" | "unavailable";
}

/** Use the finest supported lower interval whose entire requested window stays bounded. */
export function drawingProfileInterval(
  timeframe: Timeframe,
  from: number,
  to: number
): { timeframe: Timeframe; intervalMs: number } | null {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from)
    return null;
  const chartMs = NATIVE_TIMEFRAME_CONFIG[timeframe].ms;
  for (const candidate of candidates) {
    const intervalMs = NATIVE_TIMEFRAME_CONFIG[candidate].ms;
    if (
      intervalMs !== null &&
      (chartMs === null || intervalMs < chartMs) &&
      Math.ceil((to - from + 1) / intervalMs) + 1 <= MAX_DRAWING_PROFILE_BARS
    )
      return { timeframe: candidate, intervalMs };
  }
  return null;
}

/** Include full chart bars, preserving calendar-month boundaries and exchange gaps. */
export function drawingProfileRequest(
  drawings: readonly DrawingDraft[],
  candles: readonly Candle[],
  timeframe: Timeframe,
  now: number
): DrawingProfileRequest | null {
  const latest = candles.at(-1)?.timestamp;
  if (latest === undefined || !Number.isFinite(now)) return null;
  const ranges = drawings
    .flatMap((drawing) => {
      if (drawing.visible === false) return [];
      const first = drawing.points[0]?.timestamp;
      if (first === undefined || !Number.isSafeInteger(first) || first < 0) return [];
      if (drawing.name === "anchoredVolumeProfile")
        return [{ from: first, to: Math.min(now, shiftTimeframe(latest, timeframe, 1) - 1) }];
      if (drawing.name !== "fixedRangeVolumeProfile" || !drawing.points[1]) return [];
      const second = drawing.points[1].timestamp;
      if (!Number.isSafeInteger(second) || second < 0) return [];
      const end = drawing.settings?.study?.profileExtendRight ? latest : Math.max(first, second);
      return [
        { from: Math.min(first, second), to: Math.min(now, shiftTimeframe(end, timeframe, 1) - 1) }
      ];
    })
    .filter(({ from, to }) => from <= to);
  if (!ranges.length) return null;
  const from = Math.min(...ranges.map((range) => range.from));
  const to = Math.max(...ranges.map((range) => range.to));
  const interval = drawingProfileInterval(timeframe, from, to);
  return interval ? { from, to, ...interval } : null;
}

/** Background reads never replace the chart's live stream or its ordinary candle history. */
export async function loadDrawingProfileData(
  reader: DrawingProfileReader,
  symbol: string,
  uid: string,
  request: DrawingProfileRequest,
  signal: AbortSignal
): Promise<DrawingProfileHistory> {
  signal.throwIfAborted();
  const checked = drawingProfileInterval("1M", request.from, request.to);
  if (
    !symbol ||
    !uid ||
    !checked ||
    NATIVE_TIMEFRAME_CONFIG[request.timeframe].ms !== request.intervalMs ||
    Math.ceil((request.to - request.from + 1) / request.intervalMs) + 1 > MAX_DRAWING_PROFILE_BARS
  )
    throw new RangeError("Invalid bounded drawing profile request");
  const response = await reader.loadCandles(
    symbol,
    request.timeframe,
    { from: request.from, to: request.to },
    { uid, signal }
  );
  signal.throwIfAborted();
  if (response.symbol !== symbol || response.timeframe !== request.timeframe)
    throw new RangeError("Drawing profile history does not match its instrument and interval");
  assertTechnicalBars(response.candles);
  const candles = response.candles.filter(
    ({ timestamp }) =>
      Number.isSafeInteger(timestamp) && timestamp >= request.from && timestamp <= request.to
  );
  if (candles.length > MAX_DRAWING_PROFILE_BARS)
    throw new RangeError("Drawing profile candle limit exceeded");
  return {
    candles,
    timeframe: request.timeframe,
    intervalMs: request.intervalMs,
    status: !candles.length
      ? "unavailable"
      : response.requestedRangeCovered === true
        ? "ready"
        : "partial"
  };
}
