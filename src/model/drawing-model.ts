export { paintDrawings } from "./drawing-paint.js";
import { FORK_TOOLS, isStudyTool } from "./drawing-study-types.js";
import { isChartPatternTool } from "./drawing-chart-pattern-types.js";
import { drawingStudyGeometry } from "./drawing-study-dispatch.js";
import type { DrawingDataContext, StudyGeometry } from "./drawing-study-geometry.js";
import { rectangleBounds, rectangleEdges } from "./drawing-screen-geometry.js";
import type { DrawingRectangle } from "./drawing-screen-geometry.js";
import { drawingArcControlPoint, drawingShapeGeometry } from "./drawing-shape-geometry.js";
import type { ShapeGeometry } from "./drawing-shape-geometry.js";
import { isAnalyticalTool, isGeometricTool } from "./drawing-tool-policy.js";
import {
  analyticalDefaultLevels,
  drawingAnalysisGeometry,
  type AnalysisGeometry
} from "./drawing-analysis-geometry.js";
import { annotationDefaults, isAnnotationTool } from "./drawing-annotation.js";
import { annotationLayout } from "./drawing-annotation-layout.js";
import type { AnnotationLayout, AnnotationLayoutOptions } from "./drawing-annotation-layout.js";
import type {
  DrawingDraft,
  DrawingPoint,
  DrawingSettings,
  DrawingTool,
  FibLevelStyle,
  PixelPoint
} from "./types.js";
export { TOOL_NAMES } from "./drawing-tool-names.js";
export const DEFAULT_LEVELS = [
  -1, -0.75, -0.5, -0.25, 0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618, 2, 2.618
];
export const FIB_COLORS = [
  "#787b86",
  "#26a69a",
  "#4caf50",
  "#8bc34a",
  "#787b86",
  "#f23645",
  "#81c784",
  "#4caf50",
  "#00bcd4",
  "#42a5f5",
  "#787b86",
  "#26a69a",
  "#2962ff",
  "#9c27b0",
  "#e91e63"
];
export const DEFAULT_FIB_LEVELS: FibLevelStyle[] = [
  0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618, 3.618, 4.236, 1.272, 1.414, 2.272, 2.414, 2,
  3, 3.272, 3.414, 4, 4.272, 4.414, 4.618, 4.764
].map((value, i) => ({
  value,
  enabled: i < 11,
  color:
    [
      "#808080",
      "#f23645",
      "#ff9800",
      "#4caf50",
      "#089981",
      "#00bcd4",
      "#808080",
      "#2962ff",
      "#f23645",
      "#9c27b0",
      "#e91e63",
      "#ff9800",
      "#f23645",
      "#ff9800",
      "#4caf50",
      "#089981",
      "#00bcd4",
      "#808080",
      "#2962ff",
      "#f23645",
      "#9c27b0",
      "#e91e63",
      "#ff9800",
      "#089981"
    ][i] ?? "#787b86",
  text: ""
}));
export type ResolvedDrawingStyle = Required<
  Omit<
    DrawingSettings,
    "levelStyles" | "oneColor" | "extend" | "textColor" | "annotation" | "study"
  >
> &
  Pick<
    DrawingSettings,
    "levelStyles" | "oneColor" | "extend" | "textColor" | "annotation" | "study"
  >;
export function drawingHasLineText(name: DrawingTool): boolean {
  return (
    name !== "rectangle" &&
    !isGeometricTool(name) &&
    !isAnalyticalTool(name) &&
    !isAnnotationTool(name) &&
    !isStudyTool(name) &&
    !isChartPatternTool(name) &&
    !name.startsWith("fibonacci")
  );
}

export function drawingStyle(d: {
  name?: DrawingTool;
  settings?: DrawingSettings;
}): ResolvedDrawingStyle {
  const lineText = d.name !== undefined && drawingHasLineText(d.name);
  const annotation = d.name ? annotationDefaults(d.name).annotation : undefined;
  return {
    color: "#f4df30",
    width: 2,
    lineStyle: "solid",
    lineOpacity: 1,
    trendLine: true,
    trendColor: "#808080",
    trendWidth: 2,
    trendStyle: "dashed",
    trendOpacity: 1,
    fill: true,
    opacity: [
      "arrowPointer",
      "arrowUp",
      "arrowDown",
      "fixedRangeVolumeProfile",
      "anchoredVolumeProfile"
    ].includes(d.name ?? "")
      ? 1
      : d.name === "timeCycles"
        ? 0.5
        : d.name &&
            ["xabcdPattern", "cypherPattern", "headAndShoulders", "trianglePattern"].includes(
              d.name
            )
          ? 0.15
          : 0.2,
    extendLeft: false,
    extendRight: d.name !== undefined && FORK_TOOLS.includes(d.name),
    reverse: false,
    labels: true,
    prices: true,
    levels: d.name && isAnalyticalTool(d.name) ? analyticalDefaultLevels(d.name) : DEFAULT_LEVELS,
    labelSide: "left",
    labelVertical: "middle",
    labelFormat: "value",
    fontSize: 12,
    textEnabled: true,
    text: "",
    textAlign: lineText ? "left" : "center",
    textVertical: lineText ? "top" : "center",
    ...(d.name && annotationDefaults(d.name)),
    ...d.settings,
    ...((annotation || d.settings?.annotation) && {
      annotation: { ...annotation, ...d.settings?.annotation }
    })
  };
}
export function fibPrice(
  points: readonly DrawingPoint[],
  ratio: number,
  reverse = false,
  extension = false
): number {
  const [a, b, c] = points;
  if (!a || !b) return NaN;
  const r = reverse ? 1 - ratio : ratio;
  return extension && c ? c.value + (b.value - a.value) * r : b.value + (a.value - b.value) * r;
}
export function lineEnds(
  a: PixelPoint,
  b: PixelPoint | undefined,
  width: number,
  height: number,
  kind: DrawingTool
): [PixelPoint, PixelPoint] | null {
  if (kind === "horizontalStraightLine")
    return [
      { x: 0, y: a.y },
      { x: width, y: a.y }
    ];
  if (kind === "horizontalRayLine") return a.x <= width ? [a, { x: width, y: a.y }] : null;
  if (kind === "verticalStraightLine")
    return [
      { x: a.x, y: 0 },
      { x: a.x, y: height }
    ];
  if (!b || kind === "rectangle") return null;
  if (kind === "segment") return [a, b];
  const dx = b.x - a.x,
    dy = b.y - a.y;
  if (Math.abs(dx) < 0.01) {
    if (kind === "straightLine")
      return [
        { x: a.x, y: 0 },
        { x: a.x, y: height }
      ];
    if (dy >= 0 ? a.y > height : a.y < 0) return null;
    return [a, { x: a.x, y: dy >= 0 ? height : 0 }];
  }
  const at = (x: number) => ({ x, y: a.y + ((x - a.x) * dy) / dx });
  if (kind === "rayLine" && (dx >= 0 ? a.x > width : a.x < 0)) return null;
  return kind === "rayLine" ? [a, at(dx >= 0 ? width : 0)] : [at(0), at(width)];
}
export function segmentDistance(p: PixelPoint, a: PixelPoint, b: PixelPoint): number {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const t = Math.max(
    0,
    Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1))
  );
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
export type DrawingProjector = (point: DrawingPoint) => PixelPoint | null | undefined;
export interface DrawingGeometryOptions extends AnnotationLayoutOptions {
  preview?: boolean;
  market?: DrawingDataContext;
}
interface BaseGeometry {
  points: PixelPoint[];
  style: ResolvedDrawingStyle;
  lines: [PixelPoint, PixelPoint][];
  rectangle?: DrawingRectangle;
  shape?: ShapeGeometry;
  analysis?: AnalysisGeometry;
  annotation?: AnnotationLayout;
  study?: StudyGeometry;
}
export interface FibGeometry extends BaseGeometry {
  levels: {
    ratio: number;
    value: number;
    y: number;
    color: string;
    text: string;
  }[];
  from: number;
  to: number;
}
interface LineGeometry extends BaseGeometry {
  levels?: never;
  from?: never;
  to?: never;
}
export function drawingGeometry(
  d: DrawingDraft,
  project: DrawingProjector,
  width: number,
  height: number,
  options: DrawingGeometryOptions = {}
): FibGeometry | LineGeometry | null {
  if (d.visible === false) return null;
  const points: PixelPoint[] = [];
  for (const point of d.points) {
    const p = project(point);
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
      if (isAnnotationTool(d.name) && d.settings?.annotation?.screenAnchored) continue;
      return null;
    }
    points.push(p);
  }
  if (d.name === "arc" && points[0] && points[1] && points[2])
    points[2] = drawingArcControlPoint(points[0], points[1], points[2]);
  const style = drawingStyle(d);
  if (isAnnotationTool(d.name)) {
    const annotation = annotationLayout({ ...d, settings: style }, points, width, height, options);
    return annotation
      ? {
          points: style.annotation?.screenAnchored ? [annotation.anchor] : points,
          style,
          lines: annotation.leader && !annotation.outline ? [annotation.leader] : [],
          annotation
        }
      : null;
  }
  const a = points[0],
    b = points[1];
  if (!a) return null;
  if (isStudyTool(d.name) || isChartPatternTool(d.name)) {
    const study = drawingStudyGeometry({
      drawing: d,
      points,
      project,
      width,
      height,
      style,
      selected: options.selected === true || options.hovered === true,
      preview: options.preview === true,
      context: options.market ?? {}
    });
    return study
      ? { points, style, lines: study.lines, study, shape: study }
      : { points, style, lines: [] };
  }
  if (isGeometricTool(d.name)) {
    const shape = drawingShapeGeometry(d.name, points, style.width);
    return { points, style, lines: shape?.lines ?? [], ...(shape && { shape }) };
  }
  if (d.name === "rectangle") {
    if (!b) return { points, style, lines: [] };
    const rectangle = rectangleBounds(a, b);
    return { points, style, rectangle, lines: rectangleEdges(rectangle) };
  }
  if (isAnalyticalTool(d.name)) {
    const analysis = drawingAnalysisGeometry(d.name, points, width, height, style);
    return analysis ? { points, style, analysis, shape: analysis, lines: analysis.lines } : null;
  }
  if (!d.name.startsWith("fibonacci")) {
    const line = lineEnds(a, b, width, height, d.name);
    return { points, style, lines: line ? [line] : [] };
  }
  if (!b) return { points, style, lines: [] };
  const from = style.extendLeft ? 0 : Math.min(a.x, b.x),
    to = style.extendRight ? width : Math.max(a.x, b.x);
  const records = style.levelStyles
    ? style.levelStyles.filter((l) => l.enabled)
    : style.levels.map((value) => ({
        value,
        color: FIB_COLORS[DEFAULT_LEVELS.indexOf(value)] || style.color
      }));
  const levels: FibGeometry["levels"] = [];
  const anchor = d.points[0];
  if (!anchor) return null;
  for (const record of records) {
    const ratio = record.value,
      value = fibPrice(d.points, ratio, style.reverse, d.name === "fibonacciExtension");
    const p = project({ timestamp: anchor.timestamp, value });
    if (!p) return null;
    levels.push({
      ratio,
      value,
      y: p.y,
      color: style.oneColor ? style.color : record.color,
      text: "text" in record && typeof record.text === "string" ? record.text : ""
    });
  }
  return {
    points,
    style,
    levels,
    from,
    to,
    lines: levels.map((l) => [
      { x: from, y: l.y },
      { x: to, y: l.y }
    ])
  };
}
export function drawingLayer(drawing: DrawingDraft): "back" | "front" {
  return drawing.layer ?? "front";
}

export { hitDrawing } from "./drawing-hit-test.js";
