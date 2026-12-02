import type { AnalysisGeometry } from "./drawing-analysis-geometry.js";
import type { ResolvedDrawingStyle } from "./drawing-model.js";
import type { PixelPoint } from "./types.js";
import { paintAreaText } from "./drawing-line-text.js";

export function paintDrawingAnalysis(
  ctx: CanvasRenderingContext2D,
  geometry: AnalysisGeometry,
  style: ResolvedDrawingStyle,
  width: number,
  height: number
): void {
  const path = (points: PixelPoint[]) =>
    points.forEach((point, index) =>
      index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)
    );
  if (style.fill) {
    ctx.globalAlpha = style.opacity;
    for (const fill of geometry.fills) {
      ctx.fillStyle = style.oneColor ? style.color : fill.color;
      ctx.beginPath();
      path(fill.points);
      ctx.closePath();
      if (fill.hole) {
        path(fill.hole);
        ctx.closePath();
      }
      ctx.fill("evenodd");
    }
  }
  for (const stroke of geometry.strokes) {
    ctx.globalAlpha = stroke.trend ? style.trendOpacity : style.lineOpacity;
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.trend ? style.trendWidth : style.width;
    const lineStyle = stroke.trend ? style.trendStyle : style.lineStyle;
    ctx.setLineDash(lineStyle === "dashed" ? [6, 4] : lineStyle === "dotted" ? [2, 3] : []);
    ctx.beginPath();
    path(stroke.points);
    if (stroke.closed) ctx.closePath();
    ctx.stroke();
    if (
      !stroke.trend &&
      stroke.ratio !== undefined &&
      (style.labels || (style.textEnabled && stroke.label))
    ) {
      const visible = stroke.points.filter(
        (point) => point.x >= 0 && point.x <= width && point.y >= 0 && point.y <= height
      );
      const point =
        visible[
          style.labelSide === "left"
            ? 0
            : style.labelSide === "center"
              ? Math.floor(visible.length / 2)
              : visible.length - 1
        ];
      if (!point) continue;
      ctx.globalAlpha = style.lineOpacity;
      ctx.fillStyle = stroke.color;
      ctx.textAlign = "left";
      ctx.textBaseline =
        style.labelVertical === "middle"
          ? "middle"
          : style.labelVertical === "bottom"
            ? "top"
            : "bottom";
      const ratio =
        stroke.ratioLabel ??
        (style.labelFormat === "percent"
          ? `${Math.round(stroke.ratio * 10000) / 100}%`
          : `${Math.round(stroke.ratio * 10000) / 10000}`);
      const text = [style.labels ? ratio : "", style.textEnabled ? stroke.label : ""]
        .filter(Boolean)
        .join(" · ");
      const x = Math.max(4, Math.min(point.x + 4, width - ctx.measureText(text).width - 4));
      const shift =
        style.labelVertical === "middle"
          ? 0
          : style.labelVertical === "bottom"
            ? style.fontSize + 4
            : -4;
      ctx.fillText(
        text,
        x,
        Math.max(style.fontSize + 4, Math.min(point.y + shift, height - style.fontSize - 4))
      );
    }
  }
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
  paintAreaText(ctx, geometry.bounds, style, width, height);
}
