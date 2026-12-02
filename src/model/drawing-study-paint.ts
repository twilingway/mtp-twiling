import type { ResolvedDrawingStyle } from "./drawing-model.js";
import type { StudyGeometry, StudyLabel } from "./drawing-study-geometry.js";
import {
  annotationFontCss,
  deterministicMeasureText,
  type AnnotationFont,
  type AnnotationLayoutOptions
} from "./drawing-annotation-layout.js";
import { paintAreaText } from "./drawing-line-text.js";

export function studyLabels(geometry: StudyGeometry, style: ResolvedDrawingStyle): StudyLabel[] {
  const labels = geometry.labels.filter((label) => style.labels || label.required);
  const status = geometry.status;
  return status &&
    !labels.some((label) =>
      label.text.replace(/\s+/g, " ").includes(status.text.replace(/\s+/g, " "))
    )
    ? [
        ...labels,
        {
          point: { x: geometry.bounds.left + 8, y: geometry.bounds.top + 8 },
          text: status.text,
          vertical: "top"
        }
      ]
    : labels;
}
export function studyLabelBounds(
  label: StudyLabel,
  style: ResolvedDrawingStyle,
  options: AnnotationLayoutOptions = {}
) {
  const lines = label.text.split("\n");
  const measure = options.measureText ?? deterministicMeasureText;
  const font = studyLabelFont(label, style);
  const width = Math.max(...lines.map((line) => measure(line, font)));
  const height = font.size * 1.3 * lines.length;
  const left =
    label.point.x - (label.align === "right" ? width : label.align === "center" ? width / 2 : 0);
  const top =
    label.point.y -
    (label.vertical === "bottom" ? height : label.vertical === "middle" ? height / 2 : 0);
  const radius =
    label.decoration === "circle" ? (label.circleDiameter ?? Math.max(width, height)) / 2 + 0.5 : 0;
  const horizontalPadding = Math.max(3, radius - width / 2);
  const verticalPadding = Math.max(2, radius - height / 2);
  return {
    left: left - horizontalPadding,
    right: left + width + horizontalPadding,
    top: top - verticalPadding,
    bottom: top + height + verticalPadding
  };
}
export function studyLabelFont(label: StudyLabel, style: ResolvedDrawingStyle): AnnotationFont {
  return {
    size: label.fontSize ?? style.fontSize,
    bold: label.bold ?? style.study?.labelBold ?? false,
    italic: label.italic ?? style.study?.labelItalic ?? false
  };
}
export function paintDrawingStudy(
  ctx: CanvasRenderingContext2D,
  geometry: StudyGeometry,
  style: ResolvedDrawingStyle,
  width: number,
  height: number
) {
  ctx.save();
  ctx.font = `${style.fontSize}px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif`;
  if (style.fill)
    for (const fill of geometry.fills) {
      ctx.beginPath();
      fill.points.forEach((point, index) =>
        index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)
      );
      ctx.closePath();
      ctx.globalAlpha = style.opacity * (fill.opacity ?? 1);
      ctx.fillStyle = fill.color ?? style.color;
      ctx.fill();
    }
  ctx.globalAlpha = style.lineOpacity;
  for (const stroke of geometry.strokes) {
    ctx.strokeStyle = stroke.color ?? style.color;
    ctx.lineWidth = stroke.width ?? style.width;
    const lineStyle = stroke.lineStyle ?? style.lineStyle;
    ctx.setLineDash(lineStyle === "dashed" ? [6, 4] : lineStyle === "dotted" ? [2, 3] : []);
    ctx.beginPath();
    stroke.points.forEach((point, index) =>
      index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)
    );
    if (stroke.closed) ctx.closePath();
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
  for (const label of studyLabels(geometry, style)) {
    const font = studyLabelFont(label, style);
    ctx.font = annotationFontCss(font);
    const lines = label.text.split("\n");
    const lineHeight = font.size * 1.3;
    const blockHeight = lineHeight * lines.length;
    const top =
      label.point.y -
      (label.vertical === "bottom"
        ? blockHeight
        : label.vertical === "middle"
          ? blockHeight / 2
          : 0);
    ctx.textAlign = label.align ?? "left";
    ctx.textBaseline = "top";
    const bounds = studyLabelBounds(label, style, {
      measureText: (text) => ctx.measureText(text).width
    });
    if (label.background) {
      ctx.fillStyle = label.background;
      if (label.backgroundRadius) {
        ctx.beginPath();
        ctx.roundRect(
          bounds.left,
          bounds.top,
          bounds.right - bounds.left,
          bounds.bottom - bounds.top,
          label.backgroundRadius
        );
        ctx.fill();
      } else {
        ctx.fillRect(
          bounds.left,
          bounds.top,
          bounds.right - bounds.left,
          bounds.bottom - bounds.top
        );
      }
    }
    ctx.fillStyle = label.color ?? style.textColor ?? style.color;
    if (label.decoration === "circle") {
      const diameter =
        label.circleDiameter ??
        Math.max(...lines.map((line) => ctx.measureText(line).width), blockHeight);
      ctx.strokeStyle = ctx.fillStyle;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(
        (bounds.left + bounds.right) / 2,
        (bounds.top + bounds.bottom) / 2,
        diameter / 2,
        diameter / 2,
        0,
        0,
        Math.PI * 2
      );
      ctx.stroke();
    }
    lines.forEach((line, index) => ctx.fillText(line, label.point.x, top + index * lineHeight));
  }
  paintAreaText(ctx, geometry.bounds, style, width, height);
  ctx.restore();
}
