import { monthPosition } from "./calendar.js";

/** Inverts logicalForTime between bars without changing snapped drawing/calendar input. */
export function continuousTimeForLogical(
  data: readonly { readonly timestamp: number }[],
  index: number,
  intervalMs: number | null
): number | null {
  const first = data[0],
    last = data.at(-1);
  if (!first || !last || !Number.isFinite(index)) return null;
  const left = Math.floor(index);
  if (index >= 0 && index <= data.length - 1) {
    const before = data[left]!,
      after = data[Math.min(left + 1, data.length - 1)]!;
    const timestamp = before.timestamp + (after.timestamp - before.timestamp) * (index - left);
    return Number.isFinite(timestamp) ? timestamp : null;
  }
  const anchor = index < 0 ? first.timestamp : last.timestamp;
  const offset = index < 0 ? index : index - data.length + 1;
  if (intervalMs !== null) {
    const timestamp = anchor + offset * intervalMs;
    return intervalMs > 0 && Number.isFinite(timestamp) ? timestamp : null;
  }
  const position = monthPosition(anchor) + offset,
    whole = Math.floor(position),
    year = Math.floor(whole / 12),
    month = whole - year * 12,
    start = Date.UTC(year, month, 1),
    end = Date.UTC(year, month + 1, 1),
    timestamp = start + (position - whole) * (end - start);
  return Number.isFinite(timestamp) ? timestamp : null;
}
