import type { Candle, DrawingPoint } from "./types.js";
import type { DrawingPriceSource } from "./drawing-study-settings.js";

export const MAX_VOLUME_CANDLES = 100_000;
export const MAX_PROFILE_ROWS = 200;
export type VolumeStatus = "ready" | "partial" | "unavailable";
export interface VolumeSelection {
  status: VolumeStatus;
  reason?: "no-data" | "no-volume" | "invalid-data" | "limit" | "history";
  candles: readonly Candle[];
}
export interface VolumeRange {
  from: number;
  to?: number;
  intervalMs?: number | null;
}
export interface VwapCalculation extends VolumeSelection {
  provenance: "ohlcv-hlc3" | "ohlcv-source";
  points: DrawingPoint[];
  totalVolume: number;
}
export interface ProfileRow {
  low: number;
  high: number;
  volume: number;
  upVolume: number;
  downVolume: number;
}
export interface ProfileCalculation extends VolumeSelection {
  provenance: "ohlcv-uniform";
  rows: ProfileRow[];
  totalVolume: number;
  poc?: number;
  vah?: number;
  val?: number;
  pocIndex?: number;
  valueAreaVolume: number;
}
export interface ProfileCalculationOptions extends VolumeRange {
  rows?: number;
  valueAreaPercent?: number;
  priceStep?: number | null;
}
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const finiteOr = (value: number | undefined, fallback: number) =>
  value !== undefined && Number.isFinite(value) ? value : fallback;

/** Inputs are the normalized, chronological real candle sequence, never projected bars. */
export function selectVolumeCandles(data: readonly Candle[], range: VolumeRange): VolumeSelection {
  if (!Number.isFinite(range.from) || (range.to !== undefined && !Number.isFinite(range.to)))
    return { status: "unavailable", reason: "invalid-data", candles: [] };
  const to = range.to ?? Infinity;
  if (to < range.from) return { status: "unavailable", reason: "invalid-data", candles: [] };
  let start = 0,
    end = data.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (data[middle]!.timestamp < range.from) start = middle + 1;
    else end = middle;
  }
  const first = start;
  end = data.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (data[middle]!.timestamp <= to) start = middle + 1;
    else end = middle;
  }
  if (start - first > MAX_VOLUME_CANDLES)
    return { status: "unavailable", reason: "limit", candles: [] };
  const candles = data.slice(first, start);
  if (!candles.length) return { status: "unavailable", reason: "no-data", candles };
  let previous = -Infinity;
  for (const candle of candles) {
    if (
      ![candle.timestamp, candle.open, candle.high, candle.low, candle.close, candle.volume].every(
        Number.isFinite
      ) ||
      candle.timestamp <= previous ||
      candle.low > Math.min(candle.open, candle.close) ||
      candle.high < Math.max(candle.open, candle.close) ||
      candle.high < candle.low ||
      candle.volume < 0
    )
      return { status: "unavailable", reason: "invalid-data", candles: [] };
    previous = candle.timestamp;
  }
  const duration = Math.max(0, range.intervalMs ?? 0);
  const partial =
    range.from < data[0]!.timestamp ||
    (range.to !== undefined &&
      range.to > data.at(-1)!.timestamp + Math.max(0, duration - 1) &&
      start === data.length);
  return {
    status: partial ? "partial" : "ready",
    ...(partial && { reason: "history" as const }),
    candles
  };
}

function price(candle: Candle, source: DrawingPriceSource): number {
  if (source === "hl2") return candle.high / 2 + candle.low / 2;
  if (source === "hlc3") return candle.high / 3 + candle.low / 3 + candle.close / 3;
  if (source === "ohlc4")
    return candle.open / 4 + candle.high / 4 + candle.low / 4 + candle.close / 4;
  return candle[source];
}

export function calculateAnchoredVwap(
  data: readonly Candle[],
  range: VolumeRange,
  source: DrawingPriceSource = "hlc3"
): VwapCalculation {
  const selected = selectVolumeCandles(data, range);
  const result: VwapCalculation = {
    ...selected,
    provenance: source === "hlc3" ? "ohlcv-hlc3" : "ohlcv-source",
    points: [],
    totalVolume: 0
  };
  if (selected.status === "unavailable") return result;
  let average = 0;
  for (const candle of selected.candles) {
    const next = result.totalVolume + candle.volume;
    if (!Number.isFinite(next))
      return { ...result, status: "unavailable", reason: "invalid-data", points: [] };
    if (candle.volume > 0) {
      average += (price(candle, source) - average) * (candle.volume / next);
      if (!Number.isFinite(average))
        return { ...result, status: "unavailable", reason: "invalid-data", points: [] };
      result.totalVolume = next;
    }
    if (result.totalVolume > 0) result.points.push({ timestamp: candle.timestamp, value: average });
  }
  if (!result.totalVolume) return { ...result, status: "unavailable", reason: "no-volume" };
  return result;
}

function grid(low: number, high: number, requested: number, step?: number | null) {
  if (step && Number.isFinite(step) && step > 0) {
    const minimum = Math.floor(low / step),
      maximum = Math.ceil(high / step);
    const ticks = Math.max(1, maximum - minimum);
    if (
      Number.isSafeInteger(minimum) &&
      Number.isSafeInteger(maximum) &&
      Number.isSafeInteger(ticks)
    ) {
      const lower = Math.max(1, Math.floor(ticks / requested));
      const upper = Math.max(1, Math.ceil(ticks / requested));
      const rowTicks =
        Math.ceil(ticks / lower) <= MAX_PROFILE_ROWS &&
        Math.abs(Math.ceil(ticks / lower) - requested) <=
          Math.abs(Math.ceil(ticks / upper) - requested)
          ? lower
          : upper;
      return {
        low: minimum * step,
        high: (minimum + ticks) * step,
        count: Math.ceil(ticks / rowTicks),
        height: rowTicks * step
      };
    }
  }
  const span = high - low || Math.max(Math.abs(low) * 1e-8, 1e-8);
  return { low, high: low + span, count: requested, height: span / requested };
}

/** Range-overlap allocation is an OHLCV estimate, not observed traded-at-price data. O(N+rows). */
export function calculateVolumeProfile(
  data: readonly Candle[],
  options: ProfileCalculationOptions
): ProfileCalculation {
  const selected = selectVolumeCandles(data, options);
  const result: ProfileCalculation = {
    ...selected,
    provenance: "ohlcv-uniform",
    rows: [],
    totalVolume: 0,
    valueAreaVolume: 0
  };
  if (selected.status === "unavailable") return result;
  const requested = Math.round(clamp(finiteOr(options.rows, 24), 1, MAX_PROFILE_ROWS));
  let low = Infinity,
    high = -Infinity;
  for (const candle of selected.candles) {
    if (candle.volume === 0) continue;
    low = Math.min(low, candle.low);
    high = Math.max(high, candle.high);
    result.totalVolume += candle.volume;
  }
  if (!result.totalVolume) return { ...result, status: "unavailable", reason: "no-volume" };
  if (!Number.isFinite(result.totalVolume) || !Number.isFinite(high - low))
    return { ...result, status: "unavailable", reason: "invalid-data" };
  const bins = grid(low, high, requested, options.priceStep);
  if (
    ![bins.low, bins.high, bins.height].every(Number.isFinite) ||
    bins.height <= 0 ||
    bins.high <= bins.low
  )
    return { ...result, status: "unavailable", reason: "invalid-data" };
  const up = Array<number>(bins.count).fill(0),
    down = Array<number>(bins.count).fill(0);
  const upDiff = Array<number>(bins.count + 1).fill(0),
    downDiff = Array<number>(bins.count + 1).fill(0);
  let upTotal = 0,
    downTotal = 0;
  for (const candle of selected.candles) {
    const rising = candle.close > candle.open;
    const volumes = rising ? up : down,
      diff = rising ? upDiff : downDiff;
    if (rising) upTotal += candle.volume;
    else downTotal += candle.volume;
    const first = clamp(Math.floor((candle.low - bins.low) / bins.height), 0, bins.count - 1);
    const last = clamp(Math.floor((candle.high - bins.low) / bins.height), 0, bins.count - 1);
    if (first === last || candle.high === candle.low) {
      volumes[first]! += candle.volume;
      continue;
    }
    const density = candle.volume / (candle.high - candle.low);
    volumes[first]! += Math.max(0, bins.low + (first + 1) * bins.height - candle.low) * density;
    volumes[last]! += Math.max(0, candle.high - (bins.low + last * bins.height)) * density;
    if (last > first + 1) {
      diff[first + 1]! += bins.height * density;
      diff[last]! -= bins.height * density;
    }
  }
  for (const [volumes, diff, total] of [
    [up, upDiff, upTotal],
    [down, downDiff, downTotal]
  ] as const) {
    let accumulated = 0,
      sum = 0,
      biggest = 0;
    for (let index = 0; index < bins.count; index++) {
      accumulated += diff[index]!;
      volumes[index] = Math.max(0, volumes[index]! + accumulated);
      sum += volumes[index]!;
      if (volumes[index]! > volumes[biggest]!) biggest = index;
    }
    volumes[biggest]! += total - sum;
  }
  result.rows = up.map((volume, index) => ({
    low: bins.low + index * bins.height,
    high: Math.min(bins.high, bins.low + (index + 1) * bins.height),
    upVolume: volume,
    downVolume: down[index]!,
    volume: volume + down[index]!
  }));
  if (
    result.rows.some(
      (row) =>
        row.high <= row.low ||
        ![row.volume, row.upVolume, row.downVolume].every((n) => Number.isFinite(n) && n >= 0)
    )
  )
    return { ...result, status: "unavailable", reason: "invalid-data", rows: [] };
  let poc = 0;
  for (let index = 1; index < bins.count; index++)
    if (result.rows[index]!.volume > result.rows[poc]!.volume) poc = index;
  let left = poc,
    right = poc,
    included = result.rows[poc]!.volume;
  const target = (result.totalVolume * clamp(finiteOr(options.valueAreaPercent, 70), 1, 100)) / 100;
  while (included < target && (left > 0 || right < bins.count - 1)) {
    const lower = result.rows[left - 1]?.volume,
      upper = result.rows[right + 1]?.volume;
    const chooseUpper =
      lower === undefined ||
      (upper !== undefined && (upper > lower || (upper === lower && right - poc <= poc - left)));
    const next = included + (chooseUpper ? upper! : lower);
    if (next - target > Math.max(1, target) * 1e-12) break;
    included = next;
    if (chooseUpper) right++;
    else left--;
  }
  result.pocIndex = poc;
  result.poc = result.rows[poc]!.low / 2 + result.rows[poc]!.high / 2;
  result.val = result.rows[left]!.low;
  result.vah = result.rows[right]!.high;
  result.valueAreaVolume = included;
  return result;
}
