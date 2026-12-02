import type { PixelPoint } from "./types.js";
import type {
  StudyFill,
  StudyGeometry,
  StudyGeometryInput,
  StudyStroke
} from "./drawing-study-geometry.js";
import {
  clippedPatternStroke,
  clipPatternPolygon,
  finishChartPattern
} from "./drawing-chart-pattern-metrics.js";

export const MAX_DRAWING_CYCLES = 256;
export const MAX_SINE_SAMPLES = 4096;
const MAX_ARC_SAMPLES = 64;

function cyclicLines(input: StudyGeometryInput, signedStep: number): StudyGeometry {
  const origin = input.points[0]!.x,
    step = Math.abs(signedStep);
  const first = Math.max(
    0,
    signedStep > 0 ? Math.ceil(-origin / step) : Math.ceil((origin - input.width) / step)
  );
  const last =
    signedStep > 0 ? Math.floor((input.width - origin) / step) : Math.floor(origin / step);
  if (!Number.isFinite(first) || !Number.isFinite(last))
    return finishChartPattern(input, [], [], [], {
      kind: "unavailable",
      text: "Период вне допустимого масштаба"
    });
  const total = Math.max(0, last - first + 1),
    count = Math.min(MAX_DRAWING_CYCLES, total);
  const strokes: StudyStroke[] = [];
  for (let index = 0; index < count; index++) {
    const x = origin + (first + index) * signedStep;
    strokes.push({
      points: [
        { x, y: 0 },
        { x, y: input.height }
      ]
    });
  }
  strokes.push(
    ...clippedPatternStroke(input.points, input, {
      color: "#787b86",
      width: 1,
      lineStyle: "dashed"
    })
  );
  return finishChartPattern(
    input,
    strokes,
    [],
    [],
    total > MAX_DRAWING_CYCLES
      ? { kind: "partial", text: "Показаны первые 256 видимых циклов" }
      : undefined
  );
}
function timeCycles(input: StudyGeometryInput, step: number): StudyGeometry {
  const origin = input.points[0]!.x,
    baseline = input.points[0]!.y;
  const first = Math.floor(-origin / step),
    last = Math.floor((input.width - origin) / step);
  if (!Number.isFinite(first) || !Number.isFinite(last))
    return finishChartPattern(input, [], [], [], {
      kind: "unavailable",
      text: "Период вне допустимого масштаба"
    });
  const total = Math.max(0, last - first + 1),
    count = Math.min(MAX_DRAWING_CYCLES, total);
  const strokes: StudyStroke[] = [],
    fills: StudyFill[] = [];
  for (let index = 0; index < count; index++) {
    const left = origin + (first + index) * step,
      radius = step / 2,
      center = left + radius;
    const samples = Math.min(MAX_ARC_SAMPLES, Math.max(8, Math.ceil(step / 6)));
    const points = Array.from({ length: samples + 1 }, (_, part) => {
      const angle = Math.PI - (part / samples) * Math.PI;
      return { x: center + radius * Math.cos(angle), y: baseline - radius * Math.sin(angle) };
    });
    strokes.push(...clippedPatternStroke(points, input));
    const clipped = clipPatternPolygon(points, input.width, input.height),
      color = input.drawing.settings?.study?.fillColor;
    if (clipped.length) fills.push({ points: clipped, ...(color === undefined ? {} : { color }) });
  }
  const result = finishChartPattern(
    input,
    strokes,
    fills,
    [],
    total > MAX_DRAWING_CYCLES
      ? { kind: "partial", text: "Показаны первые 256 видимых циклов" }
      : undefined
  );
  result.hitFills = false;
  return result;
}
function sineGeometry(input: StudyGeometryInput, halfPeriod: number): StudyGeometry {
  const [a, b] = input.points;
  if (!a || !b)
    return finishChartPattern(input, [], [], [], {
      kind: "unavailable",
      text: "Нужны две точки синусоиды"
    });
  const margin = input.style.width ?? 2;
  if (Math.max(a.y, b.y) < -margin || Math.min(a.y, b.y) > input.height + margin)
    return finishChartPattern(input, [], [], []);
  const period = halfPeriod * 2,
    tooManyCycles = input.width / period > MAX_DRAWING_CYCLES;
  const end = Math.min(input.width, period * MAX_DRAWING_CYCLES);
  const desired = Math.max(2, Math.ceil(end / Math.max(0.5, halfPeriod / 32)) + 1);
  const count = Math.min(MAX_SINE_SAMPLES - 2, desired);
  const positions = Array.from({ length: count }, (_, index) => (end * index) / (count - 1));
  for (const point of [a, b]) if (point.x >= 0 && point.x <= end) positions.push(point.x);
  const xs = [...new Set(positions)].sort((left, right) => left - right);
  const center = a.y / 2 + b.y / 2,
    amplitude = a.y / 2 - b.y / 2;
  const points: PixelPoint[] = xs.map((x) => ({
    x,
    y: center + amplitude * Math.cos(Math.PI * (((x - a.x) % period) / halfPeriod))
  }));
  const strokes: StudyStroke[] = [];
  let remaining = MAX_SINE_SAMPLES,
    clippedLimit = false;
  for (const stroke of clippedPatternStroke(points, input)) {
    const amount = Math.min(remaining, stroke.points.length);
    if (amount < stroke.points.length) clippedLimit = true;
    if (amount > 1) strokes.push({ ...stroke, points: stroke.points.slice(0, amount) });
    remaining -= amount;
  }
  return finishChartPattern(
    input,
    strokes,
    [],
    [],
    desired > MAX_SINE_SAMPLES - 2 || tooManyCycles || clippedLimit
      ? { kind: "partial", text: "Показаны до 256 циклов и 4096 точек синусоиды" }
      : undefined
  );
}
export function drawingCycleGeometry(input: StudyGeometryInput): StudyGeometry | null {
  if (!["cyclicLines", "timeCycles", "sineLine"].includes(input.drawing.name)) return null;
  const [a, b] = input.points;
  if (!a || !b)
    return finishChartPattern(input, [], [], [], {
      kind: "unavailable",
      text: "Нужны две точки цикла"
    });
  const signedStep = b.x - a.x,
    step = Math.abs(signedStep);
  if (!Number.isFinite(step) || step <= 1e-9)
    return finishChartPattern(input, [], [], [], {
      kind: "unavailable",
      text: "Период цикла должен быть больше нуля"
    });
  if (input.drawing.name === "sineLine") return sineGeometry(input, step);
  return input.drawing.name === "timeCycles"
    ? timeCycles(input, step)
    : cyclicLines(input, signedStep);
}
