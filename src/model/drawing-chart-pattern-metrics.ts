import type { PixelPoint } from "./types.js";
import {
  createStudyGeometry,
  type StudyFill,
  type StudyGeometry,
  type StudyGeometryInput,
  type StudyLabel,
  type StudyStroke
} from "./drawing-study-geometry.js";
import { visibleSegment } from "./drawing-screen-geometry.js";

/** X is an affine logical-bar coordinate; value remains the original market price. */
export interface PatternDomainPoint {
  x: number;
  value: number;
}
export const isFinitePixel = (point: PixelPoint | null | undefined): point is PixelPoint =>
  !!point && Number.isFinite(point.x) && Number.isFinite(point.y);

export function patternPriceRatio(
  numerator: number,
  denominator: number,
  digits = 3
): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0)
    return null;
  const ratio = Math.abs(numerator / denominator),
    precision = 10 ** digits;
  return Number.isFinite(ratio) && Number.isFinite(ratio * precision)
    ? Math.round(ratio * precision) / precision
    : null;
}

export function intersectPatternLines(
  a: PatternDomainPoint,
  b: PatternDomainPoint,
  c: PatternDomainPoint,
  d: PatternDomainPoint
): PatternDomainPoint | null {
  const ax = b.x - a.x,
    ay = b.value - a.value,
    bx = d.x - c.x,
    by = d.value - c.value;
  const denominator = ax * by - ay * bx;
  const scale = Math.abs(ax * by) + Math.abs(ay * bx);
  if (!Number.isFinite(scale) || scale === 0 || Math.abs(denominator) <= scale * 1e-10) return null;
  const amount = ((c.x - a.x) * by - (c.value - a.value) * bx) / denominator;
  const point = { x: a.x + ax * amount, value: a.value + ay * amount };
  return Number.isFinite(point.x) && Number.isFinite(point.value) ? point : null;
}

export function patternDomain(input: StudyGeometryInput): PatternDomainPoint[] {
  return input.drawing.points.map((point, index) => ({
    x: input.points[index]!.x,
    value: point.value
  }));
}
export function projectPatternDomain(
  input: StudyGeometryInput,
  point: PatternDomainPoint
): PixelPoint | null {
  const anchor = input.drawing.points[0];
  if (!anchor || !Number.isFinite(point.x) || !Number.isFinite(point.value)) return null;
  const projected = input.project({ timestamp: anchor.timestamp, value: point.value });
  return isFinitePixel(projected) ? { x: point.x, y: projected.y } : null;
}

/** Sample in real-price space before projection, including on logarithmic axes. */
export function samplePatternSegment(
  input: StudyGeometryInput,
  a: PatternDomainPoint,
  b: PatternDomainPoint,
  samples = 12
): PixelPoint[] {
  const points: PixelPoint[] = [];
  for (let index = 0; index <= samples; index++) {
    const ratio = index / samples;
    const point = projectPatternDomain(input, {
      x: a.x + (b.x - a.x) * ratio,
      value: a.value + (b.value - a.value) * ratio
    });
    if (!point) return [];
    points.push(point);
  }
  return points;
}
export function clippedPatternStroke(
  points: readonly PixelPoint[],
  input: StudyGeometryInput,
  attributes: Omit<StudyStroke, "points"> = {}
): StudyStroke[] {
  const strokes: StudyStroke[] = [];
  let current: PixelPoint[] = [];
  const flush = (): void => {
    if (current.length > 1) strokes.push({ ...attributes, points: current });
    current = [];
  };
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1]!,
      b = points[index]!;
    if (!isFinitePixel(a) || !isFinitePixel(b)) {
      flush();
      continue;
    }
    const clipped = visibleSegment([a, b], input.width, input.height);
    if (!clipped || !clipped.every(isFinitePixel)) {
      flush();
      continue;
    }
    const previous = current.at(-1);
    if (
      !previous ||
      Math.abs(previous.x - clipped[0].x) > 1e-7 ||
      Math.abs(previous.y - clipped[0].y) > 1e-7
    ) {
      flush();
      current.push(clipped[0]);
    }
    current.push(clipped[1]);
  }
  flush();
  return strokes;
}

/** Sutherland-Hodgman clipping keeps arc fills inside the chart rectangle. */
export function clipPatternPolygon(
  points: readonly PixelPoint[],
  width: number,
  height: number
): PixelPoint[] {
  let polygon = points.filter(isFinitePixel);
  for (const [axis, limit, lower] of [
    ["x", 0, true],
    ["x", width, false],
    ["y", 0, true],
    ["y", height, false]
  ] as const) {
    const clipped: PixelPoint[] = [];
    const inside = (point: PixelPoint): boolean =>
      lower ? point[axis] >= limit : point[axis] <= limit;
    for (let index = 0; index < polygon.length; index++) {
      const a = polygon[index]!,
        b = polygon[(index + 1) % polygon.length]!;
      const aInside = inside(a),
        bInside = inside(b);
      if (aInside) clipped.push(a);
      if (aInside !== bInside) {
        const ratio = (limit - a[axis]) / (b[axis] - a[axis]);
        const point = { x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio };
        point[axis] = limit;
        if (isFinitePixel(point)) clipped.push(point);
      }
    }
    polygon = clipped;
  }
  return polygon.length >= 3 ? polygon : [];
}
export function finishChartPattern(
  input: StudyGeometryInput,
  strokes: StudyStroke[],
  fills: StudyFill[],
  labels: StudyLabel[],
  status?: StudyGeometry["status"]
): StudyGeometry {
  const anchors = input.points.filter(isFinitePixel);
  if (status) {
    const point = anchors[0] ?? { x: 8, y: 8 };
    labels.push({
      point,
      text: status.text,
      required: true,
      vertical: "top",
      background: "#151922"
    });
  }
  const result = createStudyGeometry(strokes, fills, labels, anchors, status);
  if (
    ![result.bounds.left, result.bounds.right, result.bounds.top, result.bounds.bottom].every(
      Number.isFinite
    )
  )
    result.bounds = { left: 0, right: 0, top: 0, bottom: 0 };
  return result;
}
