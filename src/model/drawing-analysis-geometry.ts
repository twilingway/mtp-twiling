import type { DrawingSettings, DrawingTool, FibLevelStyle, PixelPoint } from "./types.js";
import { isAnalyticalTool } from "./drawing-tool-policy.js";
import { shapeBounds, type ShapeGeometry, type ShapePath } from "./drawing-shape-geometry.js";

export interface AnalysisStroke {
  points: PixelPoint[];
  color: string;
  closed?: boolean;
  trend?: boolean;
  label?: string;
  ratioLabel?: string;
  ratio?: number;
}
export interface AnalysisFill {
  points: PixelPoint[];
  hole?: PixelPoint[];
  color: string;
}
export interface AnalysisGeometry extends ShapeGeometry {
  strokes: AnalysisStroke[];
  fills: AnalysisFill[];
}
const colors = ["#808080", "#f23645", "#ff9800", "#4caf50", "#089981", "#00bcd4", "#2962ff"];
const fib = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618, 2.618];
const gannAngles = [0.125, 0.25, 1 / 3, 0.5, 1, 2, 3, 4, 8];
const tau = 2 * Math.PI;
const mix = (a: PixelPoint, b: PixelPoint, t: number): PixelPoint => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t
});

export function analyticalDefaultLevels(tool: DrawingTool): number[] {
  if (tool === "fibonacciTimeZone") return [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89];
  if (tool === "gannFan") return [...gannAngles];
  if (tool === "gannFixedSquare") return [0, 1, 2, 3, 4, 5];
  if (tool === "gannSquare") return [0, 0.25, 0.5, 0.75, 1];
  if (tool === "gannBox") return [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1];
  return [...fib];
}
export function analyticalDefaultLevelStyles(tool: DrawingTool): FibLevelStyle[] {
  return analyticalDefaultLevels(tool).map((value, index) => ({
    value,
    enabled: true,
    color: colors[index % colors.length]!,
    text: ""
  }));
}

/** Clip a parametric segment/ray to the viewport, including steep and vertical rays. */
function clipped(
  a: PixelPoint,
  b: PixelPoint,
  width: number,
  height: number,
  from = 0,
  to = Infinity
): PixelPoint[] {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  if (Math.abs(dx) + Math.abs(dy) < 1e-8) return [a, b];
  for (const [origin, delta, limit] of [
    [a.x, dx, width],
    [a.y, dy, height]
  ]) {
    if (Math.abs(delta!) < 1e-10) {
      if (origin! < 0 || origin! > limit!) return [];
    } else {
      const start = -origin! / delta!,
        end = (limit! - origin!) / delta!;
      from = Math.max(from, Math.min(start, end));
      to = Math.min(to, Math.max(start, end));
    }
  }
  return from <= to && Number.isFinite(from) && Number.isFinite(to)
    ? [mix(a, b, from), mix(a, b, to)]
    : [];
}
function arc(
  center: PixelPoint,
  rx: number,
  ry: number,
  start: number,
  sweep: number
): PixelPoint[] {
  const count = Math.max(24, Math.min(256, Math.ceil((Math.abs(sweep) * Math.max(rx, ry)) / 5)));
  return Array.from({ length: count + 1 }, (_, index) => {
    const angle = start + (sweep * index) / count;
    return { x: center.x + rx * Math.cos(angle), y: center.y + ry * Math.sin(angle) };
  });
}
const angleLabel = (ratio: number) =>
  ratio === 0 ? "0" : ratio >= 1 ? `${ratio}×1` : `1×${Math.round((1 / ratio) * 1000) / 1000}`;

/** Pure projected-anchor geometry shared by painting and hit testing in both engines. */
export function drawingAnalysisGeometry(
  tool: DrawingTool,
  anchors: PixelPoint[],
  width: number,
  height: number,
  style: DrawingSettings
): AnalysisGeometry | null {
  if (!isAnalyticalTool(tool) || !anchors[0]) return null;
  if (
    ![width, height].every((n) => Number.isFinite(n) && n >= 0 && n <= 1e7) ||
    !anchors.every((p) => [p.x, p.y].every((n) => Number.isFinite(n) && Math.abs(n) <= 1e9))
  )
    return null;
  const [a, b, c] = anchors;
  const strokes: AnalysisStroke[] = [],
    fills: AnalysisFill[] = [];
  const records = (style.levelStyles ?? analyticalDefaultLevelStyles(tool))
    .filter(
      (record) => record.enabled && Number.isFinite(record.value) && Math.abs(record.value) <= 100
    )
    .slice(0, 40);
  const selectedRecords =
    style.levelStyles || !style.levels
      ? records
      : style.levels
          .filter((value) => Number.isFinite(value) && Math.abs(value) <= 100)
          .slice(0, 40)
          .map((value, index) => ({
            value,
            enabled: true,
            color: colors[index % colors.length]!,
            text: ""
          }));
  const add = (points: PixelPoint[], record?: FibLevelStyle, closed = false, trend = false) => {
    if (points.length < 2) return;
    strokes.push({
      points,
      closed,
      trend,
      color: trend
        ? (style.trendColor ?? "#808080")
        : style.oneColor || !record
          ? (style.color ?? "#f4df30")
          : record.color,
      ...(record && { ratio: record.value, ...(record.text && { label: record.text }) })
    });
  };
  const band = (one: PixelPoint[], two: PixelPoint[], color: string) => {
    if (one.length > 1 && two.length > 1)
      fills.push({ points: [...one, ...two.toReversed()], color });
  };
  const ray = (origin: PixelPoint, through: PixelPoint, record?: FibLevelStyle) => {
    const line = clipped(origin, through, width, height);
    add(line, record);
    return line;
  };
  const trend = (points: PixelPoint[]) => {
    if (style.trendLine !== false) add(points, undefined, false, true);
  };
  if (!b) return { paths: [], lines: [], bounds: shapeBounds(anchors), strokes, fills };
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const reversed = (ratio: number) => (style.reverse ? 1 - ratio : ratio);
  if (tool === "fibonacciSpiral") {
    const radius = Math.hypot(dx, dy),
      rotation = Math.atan2(dy, dx);
    if (radius > 1e-8) {
      const growth = Math.log((1 + Math.sqrt(5)) / 2) / (Math.PI / 2);
      const farthest = Math.max(
        ...[
          { x: 0, y: 0 },
          { x: width, y: 0 },
          { x: 0, y: height },
          { x: width, y: height }
        ].map((point) => Math.hypot(point.x - a.x, point.y - a.y))
      );
      const end = Math.max(
        0,
        Math.min(8 * tau, Math.log(Math.max(radius, farthest) / radius) / growth)
      );
      const start = -4 * tau,
        count = 768,
        direction = style.reverse ? -1 : 1;
      add(
        Array.from({ length: count + 1 }, (_, index) => {
          const theta = start + ((end - start) * index) / count,
            r = radius * Math.exp(growth * theta);
          return {
            x: a.x + r * Math.cos(rotation + direction * theta),
            y: a.y + r * Math.sin(rotation + direction * theta)
          };
        })
      );
    } else add([a, b]);
  } else if (tool === "fibonacciTimeZone" || tool === "fibonacciTrendTime") {
    const origin = tool === "fibonacciTrendTime" ? c : a;
    if (origin) {
      let previous: PixelPoint[] | undefined;
      for (const record of selectedRecords.toSorted((one, two) => one.value - two.value)) {
        const x = origin.x + dx * (style.reverse ? -record.value : record.value);
        const line = [
          { x, y: 0 },
          { x, y: height }
        ];
        add(line, record);
        if (previous) band(previous, line, record.color);
        previous = line;
      }
    }
    trend(c ? [a, b, c] : [a, b]);
  } else if (tool === "fibonacciChannel") {
    if (c) {
      const norm = dx * dx + dy * dy;
      const offset = norm > 1e-12 ? ((c.x - a.x) * -dy + (c.y - a.y) * dx) / norm : 0;
      let previous: PixelPoint[] | undefined;
      for (const record of selectedRecords.toSorted((one, two) => one.value - two.value)) {
        const ratio = reversed(record.value),
          shift = { x: -dy * offset * ratio, y: dx * offset * ratio };
        const start = { x: a.x + shift.x, y: a.y + shift.y },
          end = { x: b.x + shift.x, y: b.y + shift.y };
        const line = clipped(
          start,
          end,
          width,
          height,
          style.extendLeft ? -Infinity : 0,
          style.extendRight ? Infinity : 1
        );
        add(line, record);
        if (previous) band(previous, line, record.color);
        previous = line;
      }
    }
    trend([a, b]);
  } else if (tool === "fibonacciSpeedResistanceFan" || tool === "gannFan" || tool === "pitchfan") {
    let previous: PixelPoint[] | undefined;
    const fans: { through: PixelPoint; record: FibLevelStyle }[] = [];
    for (const record of selectedRecords) {
      const ratio =
        tool === "gannFan" ? record.value * (style.reverse ? -1 : 1) : reversed(record.value);
      if (tool === "pitchfan" && c) {
        const middle = mix(b, c, 0.5);
        fans.push({ through: mix(middle, b, ratio), record });
        if (Math.abs(ratio) > 1e-8) fans.push({ through: mix(middle, c, ratio), record });
      } else if (tool !== "pitchfan") {
        fans.push({ through: { x: b.x, y: a.y + dy * ratio }, record });
        if (tool !== "gannFan" && Math.abs(ratio - 1) > 1e-8 && Math.abs(ratio) > 1e-8)
          fans.push({ through: { x: a.x + dx * ratio, y: b.y }, record });
      }
    }
    fans.sort(
      (one, two) =>
        Math.atan2(one.through.y - a.y, one.through.x - a.x) -
        Math.atan2(two.through.y - a.y, two.through.x - a.x)
    );
    for (const entry of fans) {
      const line = ray(a, entry.through, entry.record);
      if (tool === "gannFan" && line.length)
        strokes.at(-1)!.ratioLabel = angleLabel(entry.record.value);
      if (previous) band(previous, line, entry.record.color);
      previous = line;
    }
    trend(tool === "pitchfan" && c ? [a, b, c] : [a, b]);
  } else if (
    tool === "fibonacciCircles" ||
    tool === "fibonacciSpeedResistanceArcs" ||
    tool === "fibonacciWedge"
  ) {
    let previous: PixelPoint[] | undefined;
    for (const record of selectedRecords.toSorted(
      (one, two) => Math.abs(one.value) - Math.abs(two.value)
    )) {
      const ratio = Math.abs(reversed(record.value));
      if (ratio < 1e-8) continue;
      let line: PixelPoint[];
      if (tool === "fibonacciWedge") {
        if (!c) continue;
        const start = Math.atan2(dy, dx),
          end = Math.atan2(c.y - a.y, c.x - a.x);
        let sweep = (end - start + tau) % tau;
        if (sweep > Math.PI) sweep -= tau;
        const radius = Math.hypot(dx, dy) * ratio;
        line = arc(a, radius, radius, start, sweep);
      } else {
        const rx = Math.abs(dx) * ratio,
          ry = Math.abs(dy) * ratio;
        line = arc(
          a,
          rx,
          ry,
          tool === "fibonacciCircles" ? 0 : dy <= 0 ? Math.PI : 0,
          tool === "fibonacciCircles" ? tau : Math.PI
        );
      }
      const closed = tool === "fibonacciCircles";
      add(line, record, closed);
      if (previous) {
        if (closed) fills.push({ points: line, hole: previous, color: record.color });
        else band(previous, line, record.color);
      }
      previous = line;
    }
    trend(tool === "fibonacciWedge" && c ? [b, a, c] : [a, b]);
  } else {
    const end = style.reverse ? { x: b.x, y: a.y } : b;
    const start = style.reverse ? { x: a.x, y: b.y } : a;
    const spanX = end.x - start.x,
      spanY = end.y - start.y;
    const cornerX = { x: end.x, y: start.y },
      cornerY = { x: start.x, y: end.y };
    fills.push({ points: [start, cornerX, end, cornerY], color: style.color ?? "#f4df30" });
    for (const record of selectedRecords) {
      const ratio = tool === "gannFixedSquare" ? record.value / 5 : record.value;
      const x = start.x + spanX * ratio,
        y = start.y + spanY * ratio;
      add(
        [
          { x, y: start.y },
          { x, y: end.y }
        ],
        record
      );
      add(
        [
          { x: start.x, y },
          { x: end.x, y }
        ],
        record
      );
    }
    if (tool !== "gannBox") {
      const origins = tool === "gannSquare" ? [start, end] : [start];
      for (const origin of origins) {
        const sx = origin === start ? spanX : -spanX,
          sy = origin === start ? spanY : -spanY;
        for (const ratio of gannAngles) {
          const record = {
            value: ratio,
            enabled: true,
            color: colors[gannAngles.indexOf(ratio) % colors.length]!
          };
          add(
            clipped(
              origin,
              { x: origin.x + sx, y: origin.y + sy * ratio },
              width,
              height,
              0,
              Math.min(1, 1 / ratio)
            ),
            record
          );
        }
        for (const ratio of [0.25, 0.5, 0.75, 1]) {
          const startAngle =
            sx >= 0 ? (sy >= 0 ? 0 : -Math.PI / 2) : sy >= 0 ? Math.PI / 2 : Math.PI;
          add(arc(origin, Math.abs(sx) * ratio, Math.abs(sy) * ratio, startAngle, Math.PI / 2));
        }
      }
    }
  }
  const paths: ShapePath[] = strokes.map((stroke) => ({ points: stroke.points, closed: false }));
  for (const fill of fills)
    paths.push({
      points: fill.hole ? [...fill.points, ...fill.hole.toReversed()] : fill.points,
      closed: true
    });
  const lines: ShapeGeometry["lines"] = [];
  for (const stroke of strokes) {
    for (let index = 1; index < stroke.points.length; index++)
      lines.push([stroke.points[index - 1]!, stroke.points[index]!]);
    if (stroke.closed) lines.push([stroke.points.at(-1)!, stroke.points[0]!]);
  }
  return { paths, lines, bounds: shapeBounds(anchors), strokes, fills };
}
