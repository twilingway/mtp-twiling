import type { OutputStyle } from "../model/technical-indicators/types.js";
import { lineColor } from "../model/candle-palette.js";

type Point = { x: number; y: number };
type PlotStyle = NonNullable<OutputStyle["plotStyle"]>;

/** Filled plots include their actual zero baseline in the price domain. */
export const plotStyleUsesZero = (style: PlotStyle): boolean =>
  style === "histogram" || style === "columns" || style === "area";

/** One Canvas implementation keeps both SDKs' glyphs, gaps and step transitions identical. */
export function drawTechnicalPlotStyle(
  context: CanvasRenderingContext2D,
  style: PlotStyle,
  output: { width: number; opacity: number; lineStyle: OutputStyle["lineStyle"] },
  first: number,
  last: number,
  project: (index: number) => Point | null | undefined,
  colorAt: (index: number) => string,
  spacing: number,
  baseline: number | null,
  horizontalRatio = 1,
  verticalRatio = 1
): void {
  const ctx = context,
    hx = horizontalRatio,
    vy = verticalRatio,
    disconnected = ["histogram", "columns", "cross", "circles", "horizontal-segments"].includes(
      style
    );
  ctx.lineWidth = output.width * hx;
  ctx.lineCap = "butt";
  ctx.lineJoin = "round";
  ctx.lineDashOffset = 0;
  ctx.setLineDash(
    disconnected
      ? []
      : output.lineStyle === "dashed"
        ? [8 * hx, 5 * hx]
        : output.lineStyle === "dotted"
          ? [2 * hx, 4 * hx]
          : []
  );
  const strokeColor = (index: number) => lineColor(colorAt(index), output.opacity);
  if (disconnected) {
    for (let i = first; i <= last; i++) {
      const p = project(i);
      if (!p) continue;
      ctx.strokeStyle = ctx.fillStyle = strokeColor(i);
      const x = p.x * hx,
        y = p.y * vy,
        radius = (2 + output.width) * hx;
      if (style === "columns" || style === "histogram") {
        if (baseline === null || !Number.isFinite(baseline)) continue;
        const width = Math.max(1, (style === "columns" ? spacing * 0.8 : output.width) * hx);
        ctx.fillRect(
          x - width / 2,
          Math.min(p.y, baseline) * vy,
          width,
          Math.max(1, Math.abs(p.y - baseline) * vy)
        );
      } else if (style === "circles") {
        ctx.beginPath();
        ctx.ellipse(x, y, radius, (2 + output.width) * vy, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (style === "cross") {
        ctx.beginPath();
        ctx.moveTo(x - radius, y);
        ctx.lineTo(x + radius, y);
        ctx.moveTo(x, y - (2 + output.width) * vy);
        ctx.lineTo(x, y + (2 + output.width) * vy);
        ctx.stroke();
      } else {
        const half = Math.max(0.5, Math.min(spacing * 0.35, 7)) * hx;
        ctx.beginPath();
        ctx.moveTo(x - half, y);
        ctx.lineTo(x + half, y);
        ctx.stroke();
      }
    }
    return;
  }
  const breaks = style === "line-breaks" || style === "step-line-breaks" || style === "area-breaks",
    steps = style.startsWith("step-line"),
    area = style === "area" || style === "area-breaks";
  let run: { point: Point; index: number }[] = [];
  const finish = () => {
    if (!run.length) return;
    const start = run[0]!;
    if (area && baseline !== null && Number.isFinite(baseline) && run.length > 1) {
      ctx.beginPath();
      ctx.moveTo(start.point.x * hx, baseline * vy);
      for (const { point } of run) ctx.lineTo(point.x * hx, point.y * vy);
      ctx.lineTo(run.at(-1)!.point.x * hx, baseline * vy);
      ctx.closePath();
      ctx.fillStyle = lineColor(colorAt(start.index), output.opacity);
      ctx.fill();
    }
    if (run.length === 1) {
      ctx.strokeStyle = strokeColor(start.index);
      ctx.beginPath();
      ctx.moveTo((start.point.x - output.width / 2) * hx, start.point.y * vy);
      ctx.lineTo((start.point.x + output.width / 2) * hx, start.point.y * vy);
      ctx.stroke();
    }
    let pathColor: string | undefined,
      pathLength = 0;
    for (let j = 1; j < run.length; j++) {
      const previous = run[j - 1]!,
        current = run[j]!;
      const color = strokeColor(previous.index);
      if (color !== pathColor) {
        if (pathColor !== undefined) ctx.stroke();
        ctx.strokeStyle = color;
        // Carry the dash phase through color changes; adjacent short bars share one pattern.
        ctx.lineDashOffset = -pathLength;
        ctx.beginPath();
        ctx.moveTo(previous.point.x * hx, previous.point.y * vy);
        pathColor = color;
      }
      if (steps) ctx.lineTo(current.point.x * hx, previous.point.y * vy);
      ctx.lineTo(current.point.x * hx, current.point.y * vy);
      const dx = (current.point.x - previous.point.x) * hx,
        dy = (current.point.y - previous.point.y) * vy;
      pathLength += steps ? Math.abs(dx) + Math.abs(dy) : Math.hypot(dx, dy);
    }
    if (pathColor !== undefined) ctx.stroke();
    ctx.lineDashOffset = 0;
    if (style === "step-line-diamonds") {
      ctx.setLineDash([]);
      for (const { point, index } of run) {
        const radius = 2 + output.width;
        ctx.fillStyle = strokeColor(index);
        ctx.beginPath();
        ctx.moveTo(point.x * hx, (point.y - radius) * vy);
        ctx.lineTo((point.x + radius) * hx, point.y * vy);
        ctx.lineTo(point.x * hx, (point.y + radius) * vy);
        ctx.lineTo((point.x - radius) * hx, point.y * vy);
        ctx.closePath();
        ctx.fill();
      }
    }
    run = [];
  };
  for (let i = first; i <= last; i++) {
    const point = project(i);
    if (point) run.push({ point, index: i });
    else if (breaks) finish();
  }
  finish();
}
