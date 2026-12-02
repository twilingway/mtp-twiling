import type { DrawingTool } from "./types.js";
import { isStudyTool } from "./drawing-study-types.js";
import { CHART_PATTERN_TOOLS, isChartPatternTool } from "./drawing-chart-pattern-types.js";

export const MAX_DRAWING_POINTS = 2048;
export const ANALYTICAL_TOOLS = [
  "fibonacciChannel",
  "fibonacciTimeZone",
  "fibonacciSpeedResistanceFan",
  "fibonacciTrendTime",
  "fibonacciCircles",
  "fibonacciSpiral",
  "fibonacciSpeedResistanceArcs",
  "fibonacciWedge",
  "pitchfan",
  "gannBox",
  "gannFixedSquare",
  "gannSquare",
  "gannFan"
] as const satisfies readonly DrawingTool[];
export function isAnalyticalTool(tool: DrawingTool): boolean {
  return (ANALYTICAL_TOOLS as readonly string[]).includes(tool);
}
export function analyticalSupportsLevels(tool: DrawingTool): boolean {
  return isAnalyticalTool(tool) && tool !== "fibonacciSpiral";
}
export const GEOMETRIC_TOOLS = [
  "brush",
  "highlighter",
  "arrowPointer",
  "arrow",
  "arrowUp",
  "arrowDown",
  "rotatedRectangle",
  "path",
  "circle",
  "ellipse",
  "polyline",
  "triangle",
  "arc",
  "quadraticCurve",
  "cubicCurve"
] as const satisfies readonly DrawingTool[];

export function isGeometricTool(tool: DrawingTool): boolean {
  return (GEOMETRIC_TOOLS as readonly string[]).includes(tool);
}
export function isFreehandTool(tool: DrawingTool): boolean {
  return tool === "brush" || tool === "highlighter";
}
export function isVertexTool(tool: DrawingTool): boolean {
  return tool === "path" || tool === "polyline" || tool === "ghostFeed";
}
export function drawingPointCount(tool: DrawingTool): number | null {
  if (isChartPatternTool(tool)) return CHART_PATTERN_TOOLS[tool].count;
  if (isFreehandTool(tool) || isVertexTool(tool)) return null;
  if (
    [
      "horizontalStraightLine",
      "crossLine",
      "anchoredVwap",
      "anchoredVolumeProfile",
      "horizontalRayLine",
      "verticalStraightLine",
      "arrowUp",
      "arrowDown",
      "emoji",
      "text",
      "pin",
      "table",
      "comment",
      "priceLabel",
      "signpost",
      "flag"
    ].includes(tool)
  )
    return 1;
  if (
    [
      "rotatedRectangle",
      "parallelChannel",
      "flatTopBottom",
      "disjointChannel",
      "pitchfork",
      "schiffPitchfork",
      "modifiedSchiffPitchfork",
      "insidePitchfork",
      "longPosition",
      "shortPosition",
      "projection",
      "triangle",
      "arc",
      "quadraticCurve",
      "fibonacciExtension",
      "fibonacciChannel",
      "fibonacciTrendTime",
      "fibonacciWedge",
      "pitchfan"
    ].includes(tool)
  )
    return 3;
  return tool === "cubicCurve" ? 4 : 2;
}
export function validDrawingPointCount(tool: DrawingTool, count: number): boolean {
  if (tool === "ellipse") return count === 2 || count === 3;
  const required = drawingPointCount(tool);
  return required === null ? count >= 2 && count <= MAX_DRAWING_POINTS : count === required;
}
export function drawingSupportsFill(tool: DrawingTool): boolean {
  if (isChartPatternTool(tool))
    return [
      "xabcdPattern",
      "cypherPattern",
      "headAndShoulders",
      "trianglePattern",
      "timeCycles"
    ].includes(tool);
  if (isStudyTool(tool))
    return !["infoLine", "trendAngle", "crossLine", "anchoredVwap"].includes(tool);
  if (analyticalSupportsLevels(tool)) return true;
  return [
    "rectangle",
    "rotatedRectangle",
    "circle",
    "ellipse",
    "triangle",
    "arc",
    "polyline",
    "arrowPointer",
    "arrowUp",
    "arrowDown"
  ].includes(tool);
}
export function drawingHandleIndices(tool: DrawingTool, count: number): number[] {
  if (isFreehandTool(tool)) return count > 1 ? [0, count - 1] : count ? [0] : [];
  return Array.from({ length: count }, (_, index) => index);
}
