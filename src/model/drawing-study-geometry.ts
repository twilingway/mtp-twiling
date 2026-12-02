import type { Candle, DrawingDraft, DrawingPoint, LineStyle, PixelPoint } from "./types.js";
import type { ResolvedDrawingStyle } from "./drawing-model.js";
import { shapeBounds, type ShapeGeometry } from "./drawing-shape-geometry.js";

export interface DrawingDataContext {
  candles?: readonly Candle[];
  timeframe?: string;
  intervalMs?: number | null;
  priceStep?: number | null;
  historyComplete?: boolean;
  profileCandles?: readonly Candle[];
  profileIntervalMs?: number | null;
  profileTimeframe?: string;
  profileStatus?: "loading" | "ready" | "partial" | "unavailable";
  formatPrice?: (value: number) => string;
  formatTime?: (timestamp: number) => string;
}
export interface StudyStroke {
  points: PixelPoint[];
  color?: string;
  width?: number;
  lineStyle?: LineStyle;
  closed?: boolean;
}
export interface StudyFill {
  points: PixelPoint[];
  color?: string;
  opacity?: number;
}
export interface StudyLabel {
  required?: boolean;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  decoration?: "circle";
  circleDiameter?: number;
  point: PixelPoint;
  text: string;
  color?: string;
  align?: "left" | "center" | "right";
  vertical?: "top" | "middle" | "bottom";
  background?: string;
  backgroundRadius?: number;
}
export interface StudyGeometry extends ShapeGeometry {
  hitFills?: boolean;
  strokes: StudyStroke[];
  fills: StudyFill[];
  labels: StudyLabel[];
  status?: { kind: "unavailable" | "partial" | "loading"; text: string };
}
export interface StudyGeometryInput {
  selected?: boolean;
  preview?: boolean;
  drawing: DrawingDraft;
  points: readonly PixelPoint[];
  project: (point: DrawingPoint) => PixelPoint | null | undefined;
  width: number;
  height: number;
  style: ResolvedDrawingStyle;
  context: DrawingDataContext;
}
export function createStudyGeometry(
  strokes: StudyStroke[],
  fills: StudyFill[],
  labels: StudyLabel[],
  anchors: readonly PixelPoint[],
  status?: StudyGeometry["status"]
): StudyGeometry {
  const lines: ShapeGeometry["lines"] = [];
  for (const stroke of strokes) {
    for (let index = 1; index < stroke.points.length; index++)
      lines.push([stroke.points[index - 1]!, stroke.points[index]!]);
    if (stroke.closed && stroke.points.length > 1)
      lines.push([stroke.points.at(-1)!, stroke.points[0]!]);
  }
  return {
    strokes,
    fills,
    labels,
    lines,
    paths: [
      ...strokes.map((stroke) => ({ points: stroke.points, closed: stroke.closed ?? false })),
      ...fills.map((fill) => ({ points: fill.points, closed: true }))
    ],
    bounds: shapeBounds([
      ...anchors,
      ...strokes.flatMap((stroke) => stroke.points),
      ...fills.flatMap((fill) => fill.points)
    ]),
    ...(status ? { status } : {})
  };
}
