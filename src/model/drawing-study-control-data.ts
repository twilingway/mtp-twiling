import type {
  DrawingControlEditInput,
  DrawingControlLayoutInput,
  DrawingEditControl
} from "./drawing-control-types.js";
import { drawingGeometry } from "./drawing-model.js";
import { drawingRegressionCalculation } from "./drawing-trend-geometry.js";
import { drawingProfileCalculation, drawingVwapCalculation } from "./drawing-volume-geometry.js";
import type { DrawingDataContext } from "./drawing-study-geometry.js";
import type { DrawingDraft, DrawingPoint, PixelPoint } from "./types.js";

const finitePoint = (p: DrawingPoint | null | undefined): p is DrawingPoint =>
  !!p && Number.isFinite(p.timestamp) && Number.isFinite(p.value);
const finitePixel = (p: PixelPoint | null | undefined): p is PixelPoint =>
  !!p && Number.isFinite(p.x) && Number.isFinite(p.y);

function boundedTime(timestamp: number, context: DrawingDataContext): number {
  const candles = context.candles;
  return candles?.length
    ? Math.max(candles[0]!.timestamp, Math.min(candles.at(-1)!.timestamp, timestamp))
    : timestamp;
}

function regressionPoints(
  drawing: DrawingDraft,
  context: DrawingDataContext
): DrawingPoint[] | null {
  const [a, b] = drawing.points;
  if (!a || !b) return null;
  const result = drawingRegressionCalculation(drawing, context);
  if (!result) return null;
  const { bars, stats } = result;
  const first = { timestamp: bars[0]!.timestamp, value: stats.intercept };
  const last = {
    timestamp: bars.at(-1)!.timestamp,
    value: stats.intercept + stats.slope * (stats.count - 1)
  };
  return a.timestamp <= b.timestamp ? [first, last] : [last, first];
}

function calculatedPoints(
  drawing: DrawingDraft,
  context: DrawingDataContext
): DrawingPoint[] | null {
  const [a, b] = drawing.points;
  if (!a) return null;
  if (drawing.name === "regressionTrend") return regressionPoints(drawing, context);
  if (drawing.name === "anchoredVwap") {
    const first = drawingVwapCalculation(drawing, context)?.points[0];
    return first ? [{ ...first }] : null;
  }
  const result = drawingProfileCalculation(drawing, context)?.result;
  if (!result || result.status === "unavailable") return null;
  if (drawing.name === "anchoredVolumeProfile") {
    const value = [result.poc, result.vah, result.val].find(
      (v) => v !== undefined && Number.isFinite(v)
    );
    return value !== undefined ? [{ timestamp: boundedTime(a.timestamp, context), value }] : null;
  }
  const low = result.rows[0]?.low,
    high = result.rows.at(-1)?.high;
  return b && low !== undefined && high !== undefined
    ? [
        { timestamp: boundedTime(a.timestamp, context), value: high },
        { timestamp: boundedTime(b.timestamp, context), value: low }
      ]
    : null;
}

export function marketStudyControls(input: DrawingControlLayoutInput): DrawingEditControl[] {
  const { drawing, project } = input;
  const data = calculatedPoints(drawing, input.market ?? {});
  const single = drawing.name === "anchoredVwap" || drawing.name === "anchoredVolumeProfile";
  const tool = drawing.name as
    "anchoredVwap" | "anchoredVolumeProfile" | "fixedRangeVolumeProfile" | "regressionTrend";
  const controls: DrawingEditControl[] = (data ?? []).flatMap((axis, index) => {
    const pixel = project(axis);
    if (!finitePixel(pixel)) return [];
    return [
      {
        id: `${tool}:time:${index}`,
        target: single
          ? {
              kind: "derived",
              tool: tool as "anchoredVwap" | "anchoredVolumeProfile",
              role: "time"
            }
          : {
              kind: "derived",
              tool: tool as "fixedRangeVolumeProfile" | "regressionTrend",
              role: "time",
              index: index as 0 | 1
            },
        pixel: { ...pixel },
        axisPoint: { ...axis },
        shape: "circle",
        cursor: "ew-resize"
      }
    ];
  });
  if (!controls.length && drawing.name === "anchoredVolumeProfile") {
    const anchor = drawing.points[0];
    const p = anchor && project(anchor);
    if (finitePixel(p))
      controls.push({
        id: `${tool}:time:0`,
        target: { kind: "derived", tool: "anchoredVolumeProfile", role: "time" },
        pixel: { x: p.x, y: input.height / 2 },
        shape: "circle",
        cursor: "ew-resize"
      });
  }
  if (drawing.name === "regressionTrend" && data && !input.preview && input.selected !== false) {
    const geometry =
      input.geometry ?? drawingGeometry(drawing, project, input.width, input.height, input);
    const lines =
      geometry?.study?.strokes.filter(
        (line) => line.points.length === 2 && line.points.every(finitePixel)
      ) ?? [];
    // The anchors pane owns one fitted line. Other available lines have body-selection
    // markers; hiding the median reduces the count rather than creating new vertices.
    const extra =
      drawing.settings?.study?.showMedian === false ? lines.slice(1) : lines.slice(0, -1);
    for (const [lineIndex, line] of extra.entries())
      for (const [index, pixel] of line.points.entries())
        controls.push({
          id: `regressionTrend:selection:${lineIndex}:${index}`,
          target: { kind: "body" },
          pixel: { ...pixel },
          shape: "selection",
          cursor: "move"
        });
  }
  return controls;
}

export function editMarketStudyTime(
  input: DrawingControlEditInput,
  pointer: DrawingPoint
): DrawingPoint[] | null {
  const { original, target } = input;
  if (target.kind !== "derived" || target.role !== "time") return null;
  const index = "index" in target ? target.index : 0;
  const old = original.points[index];
  if (!old) return null;
  const time = boundedTime(pointer.timestamp, input.market ?? {});
  if (
    input.currentPixel.x === input.startPixel.x ||
    time === boundedTime(old.timestamp, input.market ?? {})
  )
    return original.points;
  const points = original.points.map((p, i) => ({
    ...p,
    ...(i === index ? { timestamp: time } : {})
  }));
  const data = calculatedPoints({ ...original, points }, input.market ?? {});
  if (!data) return original.name === "anchoredVolumeProfile" ? points : null;
  if (data.length !== points.length || !data.every(finitePoint)) return null;
  return data;
}
