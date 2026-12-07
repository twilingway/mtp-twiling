import type { HistoryRange, Timeframe } from "./types.js";
import { historyRequestWindow, shiftTimeframe } from "./intervals/calendar.js";

export interface HistoryTailRangeInput {
  readonly now: number;
  readonly anchor: number;
  readonly floor: number;
  readonly timeframe: Timeframe;
}

/** Two real calendar intervals overlap the last trusted boundary; no missing bars are invented. */
export function planHistoryTailRange(input: HistoryTailRangeInput): HistoryRange | null {
  const { now, anchor, floor, timeframe } = input;
  if (![now, anchor, floor].every(Number.isFinite) || now < 0 || floor > now) return null;
  const from = Math.max(0, floor, shiftTimeframe(Math.min(anchor, now), timeframe, -2));
  const range = historyRequestWindow({ from, to: now }, timeframe);
  return { from: Math.max(0, floor, range.from), to: now };
}
