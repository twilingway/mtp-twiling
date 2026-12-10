import type { CalendarAxisDisplay, CalendarDisplayParts } from "../../i18n/calendar-axis.js";
import { hasCalendarAxis } from "./axis-ticks.js";
import type { CalendarAxisTick } from "./axis-ticks.js";
import { LogicalGridAnchor, logicalGridStride } from "./logical-grid.js";
import type { GridTimestamp } from "./logical-grid.js";
import { NATIVE_TIMEFRAME_CONFIG } from "./native-timeframes.js";
import type { NativeIntervalId } from "./registry.js";
import { projectedCalendarDomain } from "./projected-time.js";

interface UniformTickOptions {
  from: number;
  to: number;
  width: number;
  coordinate: (index: number) => number;
  revision: number;
  display?: CalendarAxisDisplay;
  spacing?: number;
  exactCoordinates?: boolean;
  fontSize?: number;
}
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

/** Formatting cannot add, suppress or move a lattice position. */
export function uniformGridLabel(
  timestamp: number,
  before: number | null,
  timeframe: NativeIntervalId,
  display?: CalendarAxisDisplay
): string {
  const date = display?.parts(timestamp) ?? utcParts(timestamp);
  const previous = before === null ? null : (display?.parts(before) ?? utcParts(before));
  if (!previous || date.year !== previous.year)
    return display?.year(timestamp) ?? String(date.year);
  if (timeframe === "1M") return display?.month(timestamp) ?? months[date.month - 1]!;
  const intraday = timeframe.endsWith("m") || timeframe.endsWith("h");
  if (!intraday || date.month !== previous.month || date.day !== previous.day)
    return display?.day(timestamp) ?? `${date.day} ${months[date.month - 1]}`;
  return (
    display?.clock(timestamp) ??
    `${String(date.hour).padStart(2, "0")}:${String(date.minute).padStart(2, "0")}`
  );
}

/** Bounded semantic marks plus one viewport of reserve on each side. The anchor survives clear(). */
export class UniformAxisTicksCache {
  private readonly anchor = new LogicalGridAnchor();
  private revision: number | null = null;
  private timeframe: NativeIntervalId | null = null;
  private domain: ReturnType<typeof projectedCalendarDomain> = null;
  private display: CalendarAxisDisplay | undefined;
  private stride = 0;
  private prepared: { from: number; to: number } | null = null;
  private readonly labels = new Map<number, { value: number; text: string }>();
  private frame: { key: readonly number[]; ticks: readonly CalendarAxisTick[] } | null = null;

  get geometryKey(): string {
    return `${this.stride}:${this.anchor.origin}`;
  }

  get(
    data: readonly GridTimestamp[],
    timeframe: NativeIntervalId,
    options: UniformTickOptions
  ): readonly CalendarAxisTick[] | null {
    const { revision, from, to, width, coordinate, display } = options;
    if (!hasCalendarAxis(timeframe)) return null;
    if (
      !data.length ||
      ![revision, from, to, width].every(Number.isFinite) ||
      from > to ||
      width <= 0
    ) {
      this.clear();
      return [];
    }
    if (this.timeframe !== timeframe) {
      this.dispose();
      this.timeframe = timeframe;
    }
    if (this.revision !== revision) {
      this.anchor.reconcile(data);
      this.domain = projectedCalendarDomain(data, NATIVE_TIMEFRAME_CONFIG[timeframe].ms);
      this.revision = revision;
      this.clear();
    }
    const first = Math.max(0, Math.floor(from));
    const origin = coordinate(first);
    const spacing = options.spacing ?? coordinate(first + 1) - origin;
    const fontSize = options.fontSize ?? 11;
    const stride = logicalGridStride(spacing, 80 * Math.max(1, fontSize / 11));
    const domain = this.domain;
    if (!domain || !Number.isFinite(origin) || stride === null) return [];
    if (this.stride !== stride || this.display !== display) {
      this.clear();
      this.stride = stride;
      this.display = display;
    }
    const key = [
      revision,
      from,
      to,
      width,
      first,
      origin,
      spacing,
      stride,
      Number(!!options.exactCoordinates)
    ];
    if (
      !options.exactCoordinates &&
      this.frame &&
      key.every((value, index) => Object.is(value, this.frame!.key[index]))
    )
      return this.frame.ticks;
    const low = Math.max(0, first + (-width - 1 - origin) / spacing);
    const high = Math.min(domain.lastIndex, first + (2 * width + 1 - origin) / spacing);
    if (low > high) return [];
    const phase = this.anchor.origin;
    if (!this.prepared || low < this.prepared.from || high > this.prepared.to) {
      // The same 128px text guard as the raster avoids formatting tiny edge advances each frame.
      const reserve = 128 / spacing;
      const prepared = {
        from: Math.max(0, Math.floor(low - reserve)),
        to: Math.min(domain.lastIndex, Math.ceil(high + reserve))
      };
      for (const index of this.labels.keys())
        if (index < prepared.from || index > prepared.to) this.labels.delete(index);
      const start = phase + Math.ceil((prepared.from - phase) / stride) * stride;
      for (let index = start; index <= prepared.to; index += stride) {
        if (this.labels.has(index)) continue;
        const timestamp = domain.timestamp(index);
        if (timestamp === null) continue;
        const previous = index - stride >= 0 ? domain.timestamp(index - stride) : null;
        this.labels.set(index, {
          value: timestamp,
          text: uniformGridLabel(timestamp, previous, timeframe, display)
        });
      }
      this.prepared = prepared;
    }
    const ticks: CalendarAxisTick[] = [];
    const start = phase + Math.ceil((low - phase) / stride) * stride;
    for (let index = start; index <= high; index += stride) {
      const label = this.labels.get(index);
      if (!label) continue;
      const coord = options.exactCoordinates
        ? coordinate(index)
        : origin + (index - first) * spacing;
      if (Number.isFinite(coord) && coord >= -width && coord <= 2 * width)
        ticks.push({ ...label, coord });
    }
    this.frame = { key, ticks };
    return ticks;
  }

  clear(): void {
    this.labels.clear();
    this.prepared = null;
    this.frame = null;
  }

  dispose(): void {
    this.clear();
    this.anchor.dispose();
    this.domain = null;
    this.revision = null;
    this.timeframe = null;
    this.display = undefined;
    this.stride = 0;
  }
}
