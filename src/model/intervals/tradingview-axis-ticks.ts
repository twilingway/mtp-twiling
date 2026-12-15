import type { CalendarAxisDisplay, CalendarDisplayParts } from "../../i18n/calendar-axis.js";
import { hasCalendarAxis } from "./axis-ticks.js";
import type { CalendarAxisTick } from "./axis-ticks.js";
import { NATIVE_TIMEFRAME_CONFIG } from "./native-timeframes.js";
import { projectedCalendarDomain } from "./projected-time.js";
import { intradayGridStep } from "./intraday-grid-step.js";
import { dailyCalendarStep } from "./daily-calendar-step.js";
import {
  calendarClockPoint,
  calendarWallMinute as wallMinutes,
  loadedCalendarClocks,
  projectedCalendarClocks
} from "./calendar-clock-grid.js";
import type { CalendarClockPoint } from "./calendar-clock-grid.js";
import type { GridTimestamp } from "./logical-grid.js";
import type { NativeIntervalId } from "./registry.js";

interface TradingViewTickOptions {
  revision: number;
  from: number;
  to: number;
  width: number;
  coordinate: (index: number) => number;
  display?: CalendarAxisDisplay;
  spacing?: number;
  exactCoordinates?: boolean;
  fontSize?: number;
}
interface Mark {
  index: number;
  value: number;
  weight: number;
}
const tiers = [70, 60, 50, 33, 32, 31, 30, 22, 21, 20] as const;
const periods = [720, 360, 180, 60, 30, 5, 1] as const;
const months = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const utcParts = (timestamp: number): CalendarDisplayParts => {
  const date = new Date(timestamp);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes()
  };
};
const marketWeek = (date: CalendarDisplayParts) => {
  const day = Date.UTC(date.year, date.month - 1, date.day);
  return day - ((new Date(day).getUTCDay() + 6) % 7) * 86_400_000;
};

/** LC 5.0.9's weights, applied to the same display zone used by the labels. */
export function tradingViewTimeWeight(
  date: CalendarDisplayParts,
  before: CalendarDisplayParts
): number {
  if (date.year !== before.year) return 70;
  if (date.month !== before.month) return 60;
  if (date.day !== before.day) return 50;
  const now = wallMinutes(date),
    previous = wallMinutes(before);
  for (let index = 0; index < periods.length; index++)
    if (Math.floor(now / periods[index]!) !== Math.floor(previous / periods[index]!))
      return tiers[index + 3]!;
  return 0;
}

const lowerBound = (marks: readonly Mark[], index: number): number => {
  let low = 0,
    high = marks.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (marks[middle]!.index < index) low = middle + 1;
    else high = middle;
  }
  return low;
};

/** Merge a lower weight in chronological order, respecting both neighbouring higher weights. */
function mergeTier(higher: readonly Mark[], candidates: Iterable<Mark>, distance: number): Mark[] {
  const result: Mark[] = [];
  let right = 0;
  let previous = -Infinity;
  for (const mark of candidates) {
    while (right < higher.length && higher[right]!.index < mark.index) {
      const higherMark = higher[right++]!;
      result.push(higherMark);
      previous = higherMark.index;
    }
    if (mark.index - previous < distance - 1e-8) continue;
    if (right < higher.length && higher[right]!.index - mark.index < distance - 1e-8) continue;
    result.push(mark);
    previous = mark.index;
  }
  while (right < higher.length) result.push(higher[right++]!);
  return result;
}

/** The real atlas is canonical before viewport clipping; future detail is generated lazily.
 * Callers advance revision on timestamp insertion/replacement, but not on an OHLC-only update.
 * A snapshot avoids retaining a mutable source array and guarantees zero source reads on pan.
 */
export class TradingViewAxisTicksCache {
  private revision: number | null = null;
  private timeframe: NativeIntervalId | null = null;
  private display: CalendarAxisDisplay | undefined;
  private points: GridTimestamp[] = [];
  private domain: ReturnType<typeof projectedCalendarDomain> = null;
  private real = new Map<number, Mark[]>();
  private realMarks: Mark[] = [];
  private clockPoints: CalendarClockPoint[] = [];
  private weeks: Mark[] = [];
  private dailyMonths: { key: number; mark: Mark }[] = [];
  private marks: Mark[] = [];
  private labels = new Map<number, { weight: number; text: string }>();
  private prepared: { from: number; to: number } | null = null;
  private frame: { key: readonly number[]; ticks: readonly CalendarAxisTick[] } | null = null;
  private distance = 0;
  private clockStep = 0;
  private monthStep = 0;
  private detailed = false;
  private generation = 0;

  get geometryKey(): string {
    return `calendar:${this.generation}:${this.distance}:${this.clockStep}:${Number(this.detailed)}:${this.monthStep}`;
  }

  private parts(timestamp: number): CalendarDisplayParts {
    return this.display?.parts(timestamp) ?? utcParts(timestamp);
  }

  private label(mark: Mark): string {
    const cached = this.labels.get(mark.index);
    if (cached?.weight === mark.weight) return cached.text;
    const date = this.parts(mark.value);
    const text =
      mark.weight === 70
        ? (this.display?.year(mark.value) ?? String(date.year))
        : mark.weight === 60
          ? (this.display?.month(mark.value) ?? months[date.month - 1]!)
          : mark.weight === 50
            ? (this.display?.day(mark.value) ?? `${date.day} ${months[date.month - 1]}`)
            : (this.display?.clock(mark.value) ??
              `${String(date.hour).padStart(2, "0")}:${String(date.minute).padStart(2, "0")}`);
    this.labels.set(mark.index, { weight: mark.weight, text });
    return text;
  }

  private readReal(): void {
    this.real.clear();
    this.realMarks = [];
    this.clockPoints = [];
    this.weeks = [];
    this.dailyMonths = [];
    const parts =
      this.display?.partsForData?.(this.points) ?? ((value: number) => this.parts(value));
    const first = this.points[0]!,
      last = this.points.at(-1)!;
    // LC estimates the first point's predecessor from the average actual interval.
    const average =
      this.points.length > 1
        ? Math.ceil((last.timestamp - first.timestamp) / (this.points.length - 1))
        : (NATIVE_TIMEFRAME_CONFIG[this.timeframe!].ms ?? 31 * 86_400_000);
    let before = this.parts(first.timestamp - average);
    for (let index = 0; index < this.points.length; index++) {
      const value = this.points[index]!.timestamp;
      const date = parts(value, index);
      const weight = tradingViewTimeWeight(date, before);
      const mark = { index, value, weight };
      this.realMarks.push(mark);
      this.clockPoints.push(calendarClockPoint(index, value, date));
      if (this.timeframe === "4h" && (index === 0 || marketWeek(date) !== marketWeek(before)))
        this.weeks.push({ index, value, weight: 50 });
      if (
        this.timeframe === "1d" &&
        (index === 0 ? date.day === 1 : date.year !== before.year || date.month !== before.month)
      )
        this.dailyMonths.push({
          key: date.year * 12 + date.month - 1,
          mark: { index, value, weight: date.month === 1 ? 70 : 60 }
        });
      if (weight) {
        const bucket = this.real.get(weight) ?? [];
        bucket.push(mark);
        this.real.set(weight, bucket);
      }
      before = date;
    }
  }

  private mark(index: number): Mark {
    const value = this.domain!.timestamp(index)!;
    const previous = this.domain!.timestamp(index - 1)!;
    return { index, value, weight: tradingViewTimeWeight(this.parts(value), this.parts(previous)) };
  }

  /** Seek crossed wall-clock buckets with logarithmic searches. The projected domain stays lazy,
   * including distant 1m windows and local midnight across a 23/25-hour DST day.
   */
  private *future(from: number, through: number, period: number): Generator<Mark> {
    const domain = this.domain!;
    let cursor = Math.max(this.points.length, Math.ceil(from));
    if (cursor > through) return;
    yield this.mark(cursor);
    const interval = NATIVE_TIMEFRAME_CONFIG[this.timeframe!].ms;
    while (cursor < through) {
      if (interval === null) {
        cursor++;
      } else {
        const current = this.parts(domain.timestamp(cursor)!);
        const bucket = Math.floor(wallMinutes(current) / period);
        const remainder = ((wallMinutes(current) % period) + period) % period;
        let high = Math.min(
          through,
          cursor + Math.max(1, Math.ceil(((period - remainder) * 60_000) / interval))
        );
        const key = (index: number) =>
          Math.floor(wallMinutes(this.parts(domain.timestamp(index)!)) / period);
        while (high < through && key(high) === bucket)
          high = Math.min(through, high + Math.max(1, Math.ceil(3_600_000 / interval)));
        if (key(high) === bucket) return;
        let low = cursor + 1;
        while (low < high) {
          const middle = Math.floor((low + high) / 2);
          if (key(middle) === bucket) low = middle + 1;
          else high = middle;
        }
        cursor = low;
      }
      yield this.mark(cursor);
    }
  }

  private *loadedClocks(): Generator<Mark> {
    const nativeMs = NATIVE_TIMEFRAME_CONFIG[this.timeframe!].ms!;
    for (const reference of loadedCalendarClocks(
      this.clockPoints,
      this.clockStep,
      nativeMs,
      (value) => this.parts(value)
    ))
      if (!Number.isInteger(reference.index) || this.realMarks[reference.index]!.weight < 50)
        yield { ...reference, weight: 30 };
  }

  private *futureClocks(calendar: readonly Mark[], from: number, through: number): Generator<Mark> {
    const nativeMs = NATIVE_TIMEFRAME_CONFIG[this.timeframe!].ms!;
    const days = calendar.filter((mark) => mark.weight >= 50);
    for (const reference of projectedCalendarClocks(
      this.clockPoints.at(-1)!,
      this.domain!,
      days,
      this.clockStep,
      nativeMs,
      from,
      through,
      (value) => this.parts(value)
    ))
      yield { ...reference, weight: 30 };
  }

  private prepare(low: number, high: number, spacing: number): void {
    const domain = this.domain!;
    const reserve = Math.ceil(128 / spacing);
    const from = Math.max(0, Math.floor(low - reserve));
    const to = Math.min(domain.lastIndex, Math.ceil(high + reserve));
    // One spacing radius per weight protects earlier detail against higher marks on the right.
    const through = Math.min(
      domain.lastIndex,
      Math.max(this.points.length - 1, to) + tiers.length * this.distance
    );
    const calendar = [...this.future(this.points.length, through, 1440)];
    let selected: Mark[] = [];
    if (this.monthStep) {
      // January changes only the text on an existing period boundary. No greedy collision
      // pass may remove a selected month or backfill another month into an empty period.
      selected = this.dailyMonths
        .filter(({ key }) => key % this.monthStep === 0)
        .map(({ mark }) => mark);
      for (const mark of calendar) {
        if (mark.weight < 60) continue;
        const date = this.parts(mark.value);
        if ((date.year * 12 + date.month - 1) % this.monthStep === 0)
          selected.push({ ...mark, weight: date.month === 1 ? 70 : 60 });
      }
    } else if (this.timeframe === "4h") {
      const projected = calendar
        .filter(
          (mark) =>
            marketWeek(this.parts(mark.value)) !==
            marketWeek(this.parts(domain.timestamp(mark.index - 1)!))
        )
        .map((mark) => ({ ...mark, weight: 50 }));
      selected = mergeTier(mergeTier([], this.weeks, this.distance), projected, this.distance);
    } else
      for (let tier = 0; tier < 3; tier++) {
        const weight = tiers[tier]!;
        if ((this.timeframe === "1M" || this.timeframe === "1w") && weight < 60) continue;
        if (this.timeframe === "1d" && weight < (this.detailed ? 50 : 60)) continue;
        const higher = mergeTier(selected, this.real.get(weight) ?? [], this.distance);
        function* candidates() {
          for (const mark of calendar) if (mark.weight === weight) yield mark;
        }
        selected = mergeTier(higher, candidates(), this.distance);
      }
    if (this.clockStep) {
      const higher = mergeTier(selected, this.loadedClocks(), this.distance);
      selected = mergeTier(
        higher,
        this.futureClocks(calendar, from - this.distance, through),
        this.distance
      );
    }
    this.marks = selected;
    this.prepared = {
      from: from < this.points.length ? 0 : from,
      to: Math.max(this.points.length - 1, to)
    };
    // Format the prepared reserve once, never during a warm projection-only pan.
    for (let index = lowerBound(selected, this.prepared.from); index < selected.length; index++) {
      const mark = selected[index]!;
      if (mark.index > this.prepared.to) break;
      this.label(mark);
    }
    this.frame = null;
  }

  get(
    data: readonly GridTimestamp[],
    timeframe: NativeIntervalId,
    options: TradingViewTickOptions
  ): readonly CalendarAxisTick[] | null {
    if (!hasCalendarAxis(timeframe)) return null;
    const { revision, from, to, width, coordinate, display } = options;
    const fontSize = options.fontSize ?? 11;
    if (
      !data.length ||
      ![revision, from, to, width, fontSize].every(Number.isFinite) ||
      from > to ||
      width <= 0 ||
      fontSize <= 0
    ) {
      this.clear();
      return [];
    }
    const first = Math.max(0, Math.floor(from));
    const origin = coordinate(first);
    const spacing = options.spacing ?? coordinate(first + 1) - origin;
    if (!Number.isFinite(origin) || !Number.isFinite(spacing) || spacing <= 0) return [];
    const interval = NATIVE_TIMEFRAME_CONFIG[timeframe].ms;
    const intraday = timeframe !== "4h" && (timeframe.endsWith("m") || timeframe.endsWith("h"));
    const step =
      intraday && interval !== null ? intradayGridStep(interval, spacing, fontSize) : null;
    const distance =
      step?.bars ?? Math.max(1, Math.ceil((80 * Math.max(1, fontSize / 11)) / spacing));
    const clockStep = step?.minutes ?? 0;
    const detailed = timeframe === "1d" && spacing >= 24;
    const monthStep = timeframe === "1d" && !detailed ? dailyCalendarStep(spacing, fontSize) : 0;
    const changed =
      this.revision !== revision ||
      this.timeframe !== timeframe ||
      this.points.length !== data.length;
    const displayChanged = this.display !== display;
    if (changed || displayChanged) {
      this.clear();
      this.revision = revision;
      this.timeframe = timeframe;
      this.display = display;
      if (changed) this.points = Array.from(data, (point) => ({ timestamp: point.timestamp }));
      this.domain = projectedCalendarDomain(this.points, NATIVE_TIMEFRAME_CONFIG[timeframe].ms);
      this.readReal();
      this.generation++;
    }
    if (
      this.distance !== distance ||
      this.detailed !== detailed ||
      this.clockStep !== clockStep ||
      this.monthStep !== monthStep
    ) {
      this.clear();
      this.distance = distance;
      this.clockStep = clockStep;
      this.monthStep = monthStep;
      this.detailed = detailed;
    }
    const domain = this.domain;
    if (!domain) return [];
    const low = Math.max(0, first + (-width - 1 - origin) / spacing);
    const high = Math.min(domain.lastIndex, first + (2 * width + 1 - origin) / spacing);
    if (low > high) return [];
    if (!this.prepared || low < this.prepared.from || high > this.prepared.to)
      this.prepare(low, high, spacing);
    const key = [
      revision,
      from,
      to,
      width,
      first,
      origin,
      spacing,
      distance,
      monthStep,
      Number(!!options.exactCoordinates)
    ];
    if (
      !options.exactCoordinates &&
      this.frame &&
      key.every((value, index) => Object.is(value, this.frame!.key[index]))
    )
      return this.frame.ticks;
    const ticks: CalendarAxisTick[] = [];
    for (let index = lowerBound(this.marks, low); index < this.marks.length; index++) {
      const mark = this.marks[index]!;
      if (mark.index > high) break;
      let coord = origin + (mark.index - first) * spacing;
      if (options.exactCoordinates) {
        const left = Math.floor(mark.index);
        const x = coordinate(left);
        coord = left === mark.index ? x : x + (coordinate(left + 1) - x) * (mark.index - left);
      }
      if (Number.isFinite(coord) && coord >= -width && coord <= 2 * width)
        ticks.push({ coord, value: mark.value, text: this.labels.get(mark.index)!.text });
    }
    this.frame = { key, ticks };
    return ticks;
  }

  clear(): void {
    this.marks = [];
    this.labels.clear();
    this.prepared = null;
    this.frame = null;
  }

  dispose(): void {
    this.clear();
    this.points = [];
    this.domain = null;
    this.real.clear();
    this.realMarks = [];
    this.clockPoints = [];
    this.weeks = [];
    this.dailyMonths = [];
    this.revision = null;
    this.timeframe = null;
    this.display = undefined;
    this.distance = 0;
    this.clockStep = 0;
    this.monthStep = 0;
    this.detailed = false;
  }
}
