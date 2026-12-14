import type { CalendarAxisDisplay, CalendarDisplayParts } from "../../i18n/calendar-axis.js";
import { hasCalendarAxis } from "./axis-ticks.js";
import type { CalendarAxisTick } from "./axis-ticks.js";
import { NATIVE_TIMEFRAME_CONFIG } from "./native-timeframes.js";
import { projectedCalendarDomain } from "./projected-time.js";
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
const wallMinutes = (date: CalendarDisplayParts) =>
  Date.UTC(date.year, date.month - 1, date.day, date.hour, date.minute) / 60_000;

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
    if (mark.index - previous < distance) continue;
    if (right < higher.length && higher[right]!.index - mark.index < distance) continue;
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
  private marks: Mark[] = [];
  private labels = new Map<number, { weight: number; text: string }>();
  private prepared: { from: number; to: number } | null = null;
  private frame: { key: readonly number[]; ticks: readonly CalendarAxisTick[] } | null = null;
  private distance = 0;
  private detailed = false;
  private generation = 0;

  get geometryKey(): string {
    return `calendar:${this.generation}:${this.distance}:${Number(this.detailed)}`;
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
      if (weight) {
        const bucket = this.real.get(weight) ?? [];
        bucket.push({ index, value, weight });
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

  private *futureTier(
    higher: readonly Mark[],
    from: number,
    through: number,
    period: number,
    weight: number
  ): Generator<Mark> {
    let seek = from;
    while (seek <= through) {
      let resume: number | null = null;
      for (const mark of this.future(seek, through, period)) {
        if (mark.weight !== weight) continue;
        const right = lowerBound(higher, mark.index);
        const leftIndex = higher[right - 1]?.index ?? -Infinity;
        if (mark.index - leftIndex < this.distance) {
          resume = leftIndex + this.distance;
        } else if (right < higher.length && higher[right]!.index - mark.index < this.distance) {
          resume = higher[right]!.index + this.distance;
        } else {
          yield mark;
          resume = mark.index + this.distance;
        }
        // A rejected minute cannot become eligible inside a known collision interval. Seek
        // directly past it, even when a zoomed-out viewport spans the entire future horizon.
        break;
      }
      if (resume === null) return;
      seek = resume;
    }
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
    for (let tier = 0; tier < tiers.length; tier++) {
      const weight = tiers[tier]!;
      if ((this.timeframe === "1M" || this.timeframe === "1w") && weight < 60) continue;
      if (this.timeframe === "1d" && weight < (this.detailed ? 50 : 60)) continue;
      const higher = mergeTier(selected, this.real.get(weight) ?? [], this.distance);
      let projected: Iterable<Mark>;
      if (weight >= 50) {
        projected = calendar;
      } else {
        // A higher mark resets lower-tier greedy phase. Begin at a canonical higher anchor,
        // with one radius per remaining tier; never enumerate an entire future minute horizon.
        const needed = Math.max(
          this.points.length - 1,
          from - (tiers.length - tier) * this.distance
        );
        const anchor = higher[lowerBound(higher, needed) - 1]?.index ?? this.points.length - 1;
        projected = this.futureTier(
          higher,
          Math.max(this.points.length, anchor),
          through,
          periods[tier - 3]!,
          weight
        );
      }
      function* candidates() {
        for (const mark of projected) if (mark.weight === weight) yield mark;
      }
      selected = mergeTier(higher, candidates(), this.distance);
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
    const distance = Math.max(1, Math.ceil((80 * Math.max(1, fontSize / 11)) / spacing));
    const detailed = timeframe === "1d" && spacing >= 24;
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
    if (this.distance !== distance || this.detailed !== detailed) {
      this.clear();
      this.distance = distance;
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
      const coord = options.exactCoordinates
        ? coordinate(mark.index)
        : origin + (mark.index - first) * spacing;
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
    this.revision = null;
    this.timeframe = null;
    this.display = undefined;
    this.distance = 0;
    this.detailed = false;
  }
}
