import { splitRanges, subtractRanges } from "../model/history-codec.js";
import { shiftTimeframe } from "../model/intervals/calendar.js";
import type { HistoryRange, Timeframe } from "../model/types.js";

function validRange(range: HistoryRange): boolean {
  return (
    Number.isFinite(range.from) &&
    Number.isFinite(range.to) &&
    range.from >= 0 &&
    range.to >= range.from
  );
}

/** Ordinary requests retain the existing provider-specific cache and recent-tail policy. */
export function planHistoryRangeRequests(
  range: HistoryRange,
  timeframe: Timeframe,
  coverage: readonly HistoryRange[],
  now: number,
  provider: "bank" | "public",
  revalidateRange?: true
): HistoryRange[] {
  if (revalidateRange === true) {
    if (!validRange(range)) throw new RangeError("Invalid bounded history revalidation range");
    const complete = { from: range.from, to: range.to };
    return provider === "bank" && range.from < range.to
      ? splitRanges([complete], timeframe)
      : [complete];
  }
  const closed = Math.min(range.to, shiftTimeframe(now, timeframe, -2));
  const closedTo = provider === "bank" ? closed : Math.max(range.from, closed);
  const gaps = subtractRanges(range.from, Math.max(range.from, closedTo), coverage);
  const recent =
    provider === "bank" &&
    coverage.some(
      (covered) =>
        covered.from <= closedTo &&
        covered.to >= shiftTimeframe(range.to, timeframe, -1) &&
        now - (covered.fetchedAt ?? 0) < 15000
    );
  if (closedTo < range.to && !recent)
    gaps.push({ from: Math.max(range.from, closedTo), to: range.to });
  return provider === "bank" ? splitRanges(gaps, timeframe) : gaps;
}

/** Use only completed REST ranges; normal reads may also retain valid persisted provider coverage. */
export function historyRangeCovered(
  range: HistoryRange,
  completed: readonly HistoryRange[],
  coverage: readonly HistoryRange[] = []
): boolean {
  if (!validRange(range) || !completed.every(validRange)) return false;
  let cursor = range.from;
  const confirmed = [...coverage.filter(validRange), ...completed].sort((a, b) => a.from - b.from);
  for (const part of confirmed) {
    if (part.to < cursor) continue;
    if (part.from > cursor) return false;
    cursor = Math.max(cursor, part.to);
    if (cursor >= range.to) return true;
  }
  return false;
}
