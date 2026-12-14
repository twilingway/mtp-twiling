import type { CalendarDisplayParts } from "../../i18n/calendar-axis.js";

const MINUTE = 60_000;
const DAY = 1440;
type Parts = (timestamp: number) => CalendarDisplayParts;

export interface CalendarClockReference {
  readonly index: number;
  readonly value: number;
}
export interface CalendarClockPoint extends CalendarClockReference {
  readonly parts: CalendarDisplayParts;
  readonly wall: number;
  readonly offset: number;
}
interface Projection {
  readonly lastIndex: number;
  readonly end: number;
  timestamp(index: number): number | null;
}

export const calendarWallMinute = (parts: CalendarDisplayParts): number =>
  Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) / MINUTE;

export function calendarClockPoint(
  index: number,
  value: number,
  parts: CalendarDisplayParts
): CalendarClockPoint {
  const wall = calendarWallMinute(parts);
  // Discard the candle's seconds before measuring its zone offset. Its 06:55:30 phase must
  // never turn a canonical 07:00:00 reference into 07:00:30.
  return { index, value, parts, wall, offset: wall - Math.floor(value / MINUTE) };
}

/** Resolve both endpoint offsets and roundtrip every result. A repeated local hour keeps its
 * two distinct epochs, while a nonexistent DST hour cannot survive the parts check.
 */
function clockInstants(
  period: number,
  offsets: Iterable<number>,
  after: number,
  through: number,
  parts: Parts,
  wallDay?: number
): number[] {
  const instants = new Set<number>();
  for (const offset of new Set(offsets)) {
    const first = Math.max(
      Math.floor((after / MINUTE + offset) / period) * period + period,
      wallDay === undefined ? -Infinity : Math.ceil(wallDay / period) * period
    );
    const end = Math.min(
      through / MINUTE + offset,
      wallDay === undefined ? Infinity : wallDay + DAY - 1
    );
    for (let wall = first; wall <= end; wall += period) {
      const value = (wall - offset) * MINUTE;
      if (value <= after || value > through) continue;
      if (calendarWallMinute(parts(value)) === wall) instants.add(value);
    }
  }
  return [...instants].sort((a, b) => a - b);
}

/** References live in (left, right], never across a missing candle or an overnight gap. */
export function* loadedCalendarClocks(
  points: readonly CalendarClockPoint[],
  period: number,
  nativeMs: number,
  parts: Parts
): Generator<CalendarClockReference> {
  if (period >= DAY) return;
  let emitted = -Infinity;
  for (let index = 0; index < points.length; index++) {
    const right = points[index]!;
    const left = points[index - 1];
    if (!left || right.value - left.value > nativeMs) {
      if (right.value % MINUTE === 0 && right.wall % period === 0 && right.value > emitted) {
        emitted = right.value;
        yield { index: right.index, value: right.value };
      }
      continue;
    }
    if (right.value <= left.value) continue;
    if (
      left.offset === right.offset &&
      Math.floor(left.wall / period) === Math.floor(right.wall / period)
    )
      continue;
    const cachedParts = (value: number) =>
      value === right.value ? right.parts : value === left.value ? left.parts : parts(value);
    for (const value of clockInstants(
      period,
      [left.offset, right.offset],
      left.value,
      right.value,
      cachedParts
    )) {
      if (value <= emitted) continue;
      emitted = value;
      yield {
        index:
          value === right.value
            ? right.index
            : left.index + (value - left.value) / (right.value - left.value),
        value
      };
    }
  }
}

/** Enumerate only visible calendar dates and their clipped clock multiples. Projected native
 * slots remain arithmetic; the first real candle never supplies the phase of a clock grid.
 */
export function* projectedCalendarClocks(
  last: CalendarClockPoint,
  domain: Projection,
  dayEvents: readonly CalendarClockReference[],
  period: number,
  nativeMs: number,
  from: number,
  through: number,
  parts: Parts
): Generator<CalendarClockReference> {
  if (period >= DAY) return;
  const low = Math.max(last.index, from);
  const high = Math.min(domain.lastIndex, through);
  if (low > high) return;
  const after = Math.max(last.value, last.value + (low - last.index) * nativeMs - 1);
  const until = Math.min(domain.end, last.value + (high - last.index) * nativeMs);
  const starts = [last, ...dayEvents];
  const boundaries = new Set(dayEvents.map((event) => event.index));
  const guard = (period * MINUTE) / nativeMs;
  const sample = (index: number) => {
    if (index === last.index) return last;
    const value = domain.timestamp(index)!;
    return calendarClockPoint(index, value, parts(value));
  };
  let emitted = -Infinity;
  for (let day = 0; day < starts.length; day++) {
    const start = starts[day]!;
    const next = starts[day + 1]?.index ?? high + 1;
    // A midnight clock can lie between the previous native slot and the first slot of its
    // date. Include these neighbours even when the first slot is outside the visible window.
    if (next < low - guard || start.index > high + guard) continue;
    const before = sample(Math.max(0, start.index - 1));
    const end = sample(Math.min(domain.lastIndex, next));
    const current = start.index === last.index ? last : sample(start.index);
    const wallDay = current.wall - current.parts.hour * 60 - current.parts.minute;
    for (const value of clockInstants(
      period,
      [before.offset, current.offset, end.offset],
      after,
      until,
      parts,
      wallDay
    )) {
      if (value <= emitted) continue;
      const index = last.index + (value - last.value) / nativeMs;
      // The date separator owns the exact first native slot; clocks may still be fractional.
      if (boundaries.has(index)) continue;
      emitted = value;
      yield { index, value };
    }
  }
}
