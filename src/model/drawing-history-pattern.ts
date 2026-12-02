import type { Candle, DrawingDraft, DrawingPoint } from "./types.js";
import type { DrawingDataContext } from "./drawing-study-geometry.js";
import type { DrawingPatternSnapshot } from "./drawing-study-settings.js";
import { MAX_DRAWING_POINTS } from "./drawing-tool-policy.js";

export const MAX_PATTERN_BARS = 512;
export const GHOST_SOURCE_BARS = 64;

function record(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return (
    (prototype === Object.prototype || prototype === null) &&
    Reflect.ownKeys(value).every(
      (key) =>
        typeof key === "string" &&
        keys.includes(key) &&
        Object.hasOwn(Object.getOwnPropertyDescriptor(value, key)!, "value")
    )
  );
}
function array(value: unknown, limit = MAX_PATTERN_BARS): value is unknown[] {
  return (
    Array.isArray(value) &&
    value.length <= limit &&
    Object.getPrototypeOf(value) === Array.prototype &&
    Reflect.ownKeys(value).length === value.length + 1 &&
    Reflect.ownKeys(value).every(
      (key) =>
        (key === "length" || (typeof key === "string" && /^(0|[1-9]\d*)$/.test(key))) &&
        Object.hasOwn(Object.getOwnPropertyDescriptor(value, key)!, "value")
    )
  );
}
function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
function point(value: unknown): value is DrawingPoint {
  return (
    record(value, ["timestamp", "value"]) &&
    finite(value.timestamp) &&
    value.timestamp >= 0 &&
    finite(value.value)
  );
}
function candle(value: unknown): value is Candle {
  if (
    !record(value, ["timestamp", "open", "high", "low", "close", "volume", "confirmed", "closesAt"])
  )
    return false;
  const { timestamp, open, high, low, close, volume } = value;
  return (
    finite(timestamp) &&
    timestamp >= 0 &&
    finite(open) &&
    finite(high) &&
    finite(low) &&
    finite(close) &&
    finite(volume) &&
    volume >= 0 &&
    high >= Math.max(open, close, low) &&
    low <= Math.min(open, close, high) &&
    (value.confirmed === undefined || typeof value.confirmed === "boolean") &&
    (value.closesAt === undefined || (finite(value.closesAt) && value.closesAt > timestamp))
  );
}

/** Validate stored provenance and raw bars before import or rendering. */
export function isPatternSnapshot(value: unknown): value is DrawingPatternSnapshot {
  if (
    !record(value, [
      "version",
      "sourceIntervalMs",
      "sourceTimeframe",
      "sourceFrom",
      "sourceTo",
      "anchors",
      "bars"
    ]) ||
    value.version !== 1
  )
    return false;
  if (!(
    value.sourceIntervalMs === null ||
    (finite(value.sourceIntervalMs) && value.sourceIntervalMs > 0)
  ))
    return false;
  if (
    value.sourceTimeframe !== undefined &&
    (typeof value.sourceTimeframe !== "string" ||
      value.sourceTimeframe.trim().length < 1 ||
      value.sourceTimeframe.length > 32)
  )
    return false;
  if (
    !array(value.anchors, MAX_DRAWING_POINTS) ||
    value.anchors.length < 2 ||
    value.anchors.length > MAX_DRAWING_POINTS ||
    !value.anchors.every(point)
  )
    return false;
  if (
    !array(value.bars) ||
    value.bars.length < 2 ||
    value.bars.length > MAX_PATTERN_BARS ||
    !value.bars.every(candle)
  )
    return false;
  const bars = value.bars;
  return (
    bars.every((bar, index) => index === 0 || bar.timestamp > bars[index - 1]!.timestamp) &&
    value.sourceFrom === bars[0]!.timestamp &&
    value.sourceTo === bars.at(-1)!.timestamp
  );
}

function copyCandle(bar: Candle): Candle {
  return {
    timestamp: bar.timestamp,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
    ...(bar.confirmed === undefined ? {} : { confirmed: bar.confirmed }),
    ...(bar.closesAt === undefined ? {} : { closesAt: bar.closesAt })
  };
}

/** Called only when creation completes; painting must never refresh this snapshot. */
export function captureDrawingPattern(
  drawing: DrawingDraft,
  context: DrawingDataContext
): DrawingDraft {
  if (drawing.name !== "barsPattern" && drawing.name !== "ghostFeed") return drawing;
  if (drawing.settings?.study?.pattern !== undefined) return drawing;
  const [a, b] = drawing.points,
    source = context.candles;
  if (!a || !b || !drawing.points.every(point) || !source?.length) return drawing;
  let bars: readonly Candle[];
  if (drawing.name === "barsPattern") {
    const from = Math.min(a.timestamp, b.timestamp),
      to = Math.max(a.timestamp, b.timestamp);
    if (source[0]!.timestamp > from || source.at(-1)!.timestamp < to) return drawing;
    bars = source.filter((bar) => bar.timestamp >= from && bar.timestamp <= to);
  } else {
    bars = source.filter((bar) => bar.timestamp <= a.timestamp).slice(-GHOST_SOURCE_BARS);
  }
  if (bars.length < 2 || bars.length > MAX_PATTERN_BARS) return drawing;
  const snapshot: DrawingPatternSnapshot = {
    version: 1,
    sourceIntervalMs: context.intervalMs ?? null,
    ...(context.timeframe === undefined ? {} : { sourceTimeframe: context.timeframe }),
    sourceFrom: bars[0]!.timestamp,
    sourceTo: bars.at(-1)!.timestamp,
    anchors: drawing.points.map((anchor) => ({ ...anchor })),
    bars: bars.map(copyCandle)
  };
  if (!isPatternSnapshot(snapshot)) return drawing;
  return {
    ...drawing,
    settings: { ...drawing.settings, study: { ...drawing.settings?.study, pattern: snapshot } }
  };
}
