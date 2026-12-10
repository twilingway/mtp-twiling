import type { MtpRasterFrame } from "./mtp-raster-types.js";
import type { MtpPaintStyle } from "./mtp-worker-protocol.js";
import { ScreenLineSimplifier } from "./screen-line-simplifier.js";

export const MTP_EMERGENCY_RESERVE_SAMPLES = 128;
export const MTP_EMERGENCY_SAMPLE_LIMIT = 3001 + MTP_EMERGENCY_RESERVE_SAMPLES * 2;
interface Point {
  index: number;
  x: number;
  y: number;
}
export interface MtpEmergencyLine {
  style: MtpPaintStyle;
  first: number;
  values: Float64Array;
  points: Point[];
}
export interface MtpEmergencyGeometry {
  lines: MtpEmergencyLine[];
  x: Map<number, number>;
  start: number;
  end: number;
  step: number;
  low: number;
  high: number;
  lowY: number;
  slope: number;
  probes: number[];
  probeX: number[];
  samples: number;
}
export function emergencyRange(source: MtpRasterFrame) {
  const start = Math.max(0, Math.floor(source.from) - 1);
  const end = Math.min(source.model.data.length - 1, Math.ceil(source.to) + 1);
  return { start, end, step: Math.max(1, Math.ceil((end - start) / 3000)) };
}
export function emergencyProjection(source: MtpRasterFrame, low: number, high: number) {
  const span = high - low;
  if (span !== 0 && span <= Math.max(1, Math.abs(low), Math.abs(high)) * Number.EPSILON * 32)
    return null;
  const middle = low + span / 2;
  const lowY = source.yFor(low),
    highY = source.yFor(high),
    middleY = source.yFor(middle);
  if (
    lowY === null ||
    highY === null ||
    middleY === null ||
    ![lowY, highY, middleY].every(Number.isFinite)
  )
    return null;
  const slope = span === 0 ? 0 : (highY - lowY) / span;
  return Number.isFinite(slope) && Math.abs(lowY + (middle - low) * slope - middleY) <= 1e-7
    ? { lowY, slope }
    : null;
}

/** Native per-period sampling, extended by at most 128 real samples on either side. */
export function prepareEmergencyGeometry(
  source: MtpRasterFrame,
  styles: MtpPaintStyle[],
  allowed: () => boolean
): MtpEmergencyGeometry | null {
  const { start, end, step } = emergencyRange(source);
  if (end < start) return null;
  const x = new Map<number, number>();
  const coordinate = (index: number) => {
    let value = x.get(index);
    if (value === undefined) {
      value = source.xFor(index) ?? NaN;
      x.set(index, value);
    }
    return value;
  };
  const spacing = end > start ? (coordinate(end) - coordinate(start)) / (end - start) : NaN;
  const reserve =
    Number.isFinite(spacing) && spacing > 0
      ? Math.min(MTP_EMERGENCY_RESERVE_SAMPLES, Math.ceil(64 / (spacing * step)) + 1)
      : 0;
  const lines: MtpEmergencyLine[] = [];
  let low = Infinity,
    high = -Infinity,
    samples = 0;
  for (const style of styles) {
    if (!allowed() || !Number.isInteger(style.period) || style.period <= 0) return null;
    const anchor = Math.max(start, style.period - 1);
    if (anchor > end) continue;
    const first = anchor - Math.min(reserve, Math.floor((anchor - style.period + 1) / step)) * step;
    const last = Math.min(source.model.data.length - 1, end + reserve * step);
    const count = Math.floor((last - first) / step) + 1;
    if (count > MTP_EMERGENCY_SAMPLE_LIMIT) return null;
    const values = new Float64Array(count);
    for (let offset = 0; offset < count; offset++) {
      const index = first + offset * step;
      const value = source.model.sma(index, style.period) ?? NaN;
      values[offset] = value;
      coordinate(index);
      if (Number.isFinite(value)) {
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
    }
    samples += count;
    lines.push({ style, first, values, points: [] });
  }
  if (!Number.isFinite(low) || !Number.isFinite(high) || !allowed()) return null;
  const projection = emergencyProjection(source, low, high);
  if (!projection || !allowed()) return null;
  const { lowY, slope } = projection;
  // Half the error allowance leaves room for replacing a trimmed segment's endpoint
  // with the exact current native endpoint after a translation within the reserve.
  const simplifier = new ScreenLineSimplifier(0.125 / source.scope.verticalPixelRatio);
  for (const line of lines) {
    let begun = false,
      previous = line.first;
    const finish = () => {
      const point = begun ? simplifier.finish() : null;
      if (point) line.points.push({ index: previous, ...point });
    };
    for (let offset = 0; offset < line.values.length; offset++) {
      const index = line.first + offset * step,
        px = x.get(index)!;
      const py = lowY + (line.values[offset]! - low) * slope;
      if (!Number.isFinite(px) || !Number.isFinite(py)) {
        finish();
        line.points.push({ index, x: NaN, y: NaN });
        begun = false;
      } else if (!begun) {
        line.points.push({ index, x: px, y: py });
        simplifier.reset(px, py);
        begun = true;
      } else {
        const point = simplifier.push(px, py);
        if (point) line.points.push({ index: previous, ...point });
      }
      previous = index;
    }
    finish();
  }
  const probes = [start, end, Math.floor((start + end) / 2)];
  return {
    lines,
    x,
    start,
    end,
    step,
    low,
    high,
    lowY,
    slope,
    probes,
    probeX: probes.map(coordinate),
    samples
  };
}

/** Reuse only an unchanged native grid and pure screen translation; no MA walk. */
export function translateEmergencyGeometry(source: MtpRasterFrame, frame: MtpEmergencyGeometry) {
  const { start, end, step } = emergencyRange(source);
  if (
    step !== frame.step ||
    end < start ||
    frame.lines.length !==
      source.model.periods.filter((period) => Math.max(start, period - 1) <= end).length
  )
    return null;
  for (const line of frame.lines) {
    const first = Math.max(start, line.style.period - 1);
    const last = first + Math.floor((end - first) / step) * step;
    if (
      (first - line.first) % step !== 0 ||
      first < line.first ||
      last > line.first + (line.values.length - 1) * step
    )
      return null;
  }
  const freshX = frame.probes.map((index) => source.xFor(index));
  if (freshX.some((value) => value === null || !Number.isFinite(value))) return null;
  const dx = freshX[0]! - frame.probeX[0]!;
  if (freshX.some((value, i) => Math.abs(value! - frame.probeX[i]! - dx) > 1e-7)) return null;
  const projection = emergencyProjection(source, frame.low, frame.high);
  if (
    !projection ||
    Math.abs(projection.slope - frame.slope) >
      Number.EPSILON * Math.max(1, Math.abs(frame.slope)) * 8
  )
    return null;
  return { dx, dy: projection.lowY - frame.lowY, start, end };
}

/** Shared endpoint/gap selection for retained paths and imperative canvas painting. */
export function visitEmergencyLine(
  frame: MtpEmergencyGeometry,
  line: MtpEmergencyLine,
  view: { start: number; end: number },
  append: (x: number, y: number) => void
): void {
  const first = Math.max(view.start, line.style.period - 1);
  const last = first + Math.floor((view.end - first) / frame.step) * frame.step;
  const endpoint = (index: number) =>
    append(
      frame.x.get(index) ?? NaN,
      frame.lowY + (line.values[(index - line.first) / frame.step]! - frame.low) * frame.slope
    );
  endpoint(first);
  for (const point of line.points) {
    if (point.index > first && point.index < last) append(point.x, point.y);
  }
  if (last > first) endpoint(last);
}

/** Paint a subset of a prepared path with exact native endpoints, preserving gaps. */
export function paintEmergencyGeometry(
  context: CanvasRenderingContext2D,
  frame: MtpEmergencyGeometry,
  view: { dx: number; dy: number; start: number; end: number },
  clips?: readonly { x: number; width: number }[],
  antialias = 1
): number {
  let vertices = 0;
  context.setLineDash([]);
  for (const line of frame.lines) {
    context.strokeStyle = line.style.color;
    context.lineWidth = line.style.width;
    context.globalAlpha = line.style.opacity;
    context.beginPath();
    let begun = false;
    let previousX = 0,
      previousY = 0,
      hasPrevious = false;
    const margin = line.style.width * Math.max(1, context.miterLimit) + antialias;
    const emit = (x: number, y: number, move: boolean) => {
      if (move) context.moveTo(x + view.dx, y + view.dy);
      else context.lineTo(x + view.dx, y + view.dy);
      vertices++;
    };
    const append = (x: number, y: number) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        begun = hasPrevious = false;
        return;
      }
      if (clips) {
        // Keep real neighboring vertices outside the clip so caps and joins cannot leak
        // into it, while avoiding a full fan of canvas commands for a one-pixel strip.
        if (hasPrevious) {
          const left = Math.min(previousX, x) + view.dx;
          const right = Math.max(previousX, x) + view.dx;
          const intersects = clips.some(
            (clip) => right >= clip.x - margin && left <= clip.x + clip.width + margin
          );
          if (intersects) {
            if (!begun) emit(previousX, previousY, true);
            emit(x, y, false);
          }
          begun = intersects;
        }
        previousX = x;
        previousY = y;
        hasPrevious = true;
      } else {
        emit(x, y, !begun);
        begun = true;
      }
    };
    visitEmergencyLine(frame, line, view, append);
    context.stroke();
  }
  return vertices;
}
