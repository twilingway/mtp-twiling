import { calendarAxisTicks, hasCalendarAxis } from "./axis-ticks.js";
import type { CalendarAxisTick } from "./axis-ticks.js";

type TickOptions = Parameters<typeof calendarAxisTicks>[2];
type Timeframe = Parameters<typeof calendarAxisTicks>[1];
type Options = TickOptions & {
  revision: number;
  /** Exact engine bar spacing avoids cancellation and integer-rounded native coordinates. */
  spacing?: number;
  /** KLine rounds each native X coordinate separately; project only the selected marks. */
  exactCoordinates?: boolean;
};
interface Atlas {
  revision: number;
  timeframe: Timeframe;
  display: TickOptions["display"];
  spacing: number;
  through: number;
  ticks: CalendarAxisTick[];
}
const sameSpacing = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, a, b) * 1e-10;
// Four priority tiers can propagate a new right-hand boundary leftwards by four label widths.
// Supported ru/en short calendar labels fit well within a 128 CSS pixel collision radius.
const priorityGuard = 4 * 128;
const lowerBound = (ticks: readonly CalendarAxisTick[], coord: number) => {
  let first = 0,
    end = ticks.length;
  while (first < end) {
    const middle = Math.floor((first + end) / 2);
    if (ticks[middle]!.coord < coord) first = middle + 1;
    else end = middle;
  }
  return first;
};

/** Canonical tick selection survives pan. Callers advance revision on every setData and timestamp
 * insertion/replacement; same-timestamp OHLC updates need no revision. The atlas never retains data.
 * Results include one viewport on either side, ready for a shared three-viewport axis/grid raster.
 */
export class CalendarAxisTicksCache {
  private atlas: Atlas | null = null;
  private frame: { key: readonly number[]; ticks: readonly CalendarAxisTick[] } | null = null;

  get(
    data: readonly { timestamp: number }[],
    timeframe: Timeframe,
    options: Options
  ): readonly CalendarAxisTick[] | null {
    const { revision, from, to, width, coordinate, display } = options;
    if (
      !hasCalendarAxis(timeframe) ||
      !data.length ||
      ![revision, from, to, width].every(Number.isFinite) ||
      width <= 0 ||
      from > to
    ) {
      this.clear();
      return calendarAxisTicks(data, timeframe, options);
    }
    const first = Math.max(0, Math.floor(from));
    const origin = coordinate(first);
    const measured = options.spacing ?? coordinate(first + 1) - origin;
    if (!Number.isFinite(origin) || !Number.isFinite(measured) || measured <= 0) {
      this.clear();
      return calendarAxisTicks(data, timeframe, options);
    }
    let atlas = this.atlas;
    if (
      atlas &&
      (atlas.revision !== revision ||
        atlas.timeframe !== timeframe ||
        atlas.display !== display ||
        !sameSpacing(atlas.spacing, measured))
    ) {
      this.clear();
      atlas = null;
    }
    const spacing = atlas?.spacing ?? measured;
    const outputThrough = first + (2 * width - origin) / spacing;
    const neededThrough = Math.ceil(outputThrough + priorityGuard / spacing);
    if (!atlas || neededThrough > atlas.through) {
      // Revisit only the unprotected tail on extension. The four-priority guard proves that
      // new right-hand boundaries cannot alter the accepted prefix before this cutoff.
      const through = Math.max(data.length - 1, neededThrough + Math.ceil(width / spacing));
      const cutoff = atlas ? Math.max(0, Math.floor(atlas.through - priorityGuard / spacing)) : 0;
      const cutoffCoord = cutoff * spacing;
      const ticks = atlas?.ticks ?? [];
      const prefixEnd = lowerBound(ticks, cutoffCoord);
      const seeds = ticks.slice(lowerBound(ticks, cutoffCoord - 128), prefixEnd);
      const suffix =
        calendarAxisTicks(data, timeframe, {
          from: cutoff,
          to: through,
          width: (through + 1) * spacing,
          coordinate: (index) => index * spacing,
          spacing,
          seedTicks: seeds,
          ...(display ? { display } : {})
        }) ?? [];
      ticks.length = prefixEnd;
      for (const tick of suffix) if (tick.coord >= cutoffCoord) ticks.push(tick);
      atlas = { revision, timeframe, display, spacing, through, ticks };
      this.atlas = atlas;
      this.frame = null;
    }
    const key = [from, to, width, first, origin, measured];
    if (
      !options.exactCoordinates &&
      this.frame &&
      key.every((value, index) => Object.is(value, this.frame!.key[index]))
    )
      return this.frame.ticks;
    const low = (first + (-width - origin - 1) / spacing) * spacing;
    const high = (first + (2 * width - origin + 1) / spacing) * spacing;
    const left = lowerBound(atlas.ticks, low);
    const ticks: CalendarAxisTick[] = [];
    for (let index = left; index < atlas.ticks.length; index++) {
      const tick = atlas.ticks[index]!;
      if (tick.coord > high) break;
      // Calendar candidates belong to integer real/projected slots. Undoing their canonical
      // multiplication must not feed 59.999999999 into KLine's native floor projection.
      const logical = Math.round(tick.coord / spacing);
      const coord = options.exactCoordinates
        ? coordinate(logical)
        : origin + (logical - first) * measured;
      if (Number.isFinite(coord) && coord >= -width && coord <= 2 * width)
        ticks.push({ ...tick, coord });
    }
    this.frame = { key, ticks };
    return ticks;
  }

  clear(): void {
    this.atlas = null;
    this.frame = null;
  }
}
