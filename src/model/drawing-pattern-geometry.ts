import type { Candle, DrawingPoint, PixelPoint } from "./types.js";
import type { DrawingPatternSnapshot, DrawingPriceSource } from "./drawing-study-settings.js";
import {
  createStudyGeometry,
  type StudyGeometry,
  type StudyGeometryInput,
  type StudyStroke,
  type StudyFill
} from "./drawing-study-geometry.js";
import { isPatternSnapshot } from "./drawing-history-pattern.js";
import { shapeBounds } from "./drawing-shape-geometry.js";

interface DisplayBar {
  x: number;
  open: number;
  high: number;
  low: number;
  close: number;
  source: number;
}
function finitePoint(value: PixelPoint | null | undefined): value is PixelPoint {
  return !!value && Number.isFinite(value.x) && Number.isFinite(value.y);
}
function price(bar: Candle, source: DrawingPriceSource): number {
  switch (source) {
    case "hl2":
      return (bar.high + bar.low) / 2;
    case "hlc3":
      return (bar.high + bar.low + bar.close) / 3;
    case "ohlc4":
      return (bar.open + bar.high + bar.low + bar.close) / 4;
    default:
      return bar[source];
  }
}
function missing(input: StudyGeometryInput, text: string): StudyGeometry {
  const anchors = input.points.filter(finitePoint),
    anchor = anchors[0];
  const geometry = createStudyGeometry([], [], anchor ? [{ point: anchor, text }] : [], anchors, {
    kind: "unavailable",
    text
  });
  if (!anchors.length) geometry.bounds = { left: 0, right: 0, top: 0, bottom: 0 };
  return geometry;
}
function projectedY(input: StudyGeometryInput, value: number): number | undefined {
  const anchor = input.drawing.points[0];
  if (!anchor || !Number.isFinite(value)) return;
  const projected = input.project({ timestamp: anchor.timestamp, value });
  return finitePoint(projected) ? projected.y : undefined;
}
function projectBar(
  input: StudyGeometryInput,
  x: number,
  values: Omit<DisplayBar, "x">
): DisplayBar | null {
  const open = projectedY(input, values.open),
    high = projectedY(input, values.high),
    low = projectedY(input, values.low),
    close = projectedY(input, values.close),
    source = projectedY(input, values.source);
  if (
    ![x, open, high, low, close, source].every(
      (value) => typeof value === "number" && Number.isFinite(value)
    )
  )
    return null;
  return { x, open: open!, high: high!, low: low!, close: close!, source: source! };
}
function barsPattern(input: StudyGeometryInput, snapshot: DrawingPatternSnapshot): DisplayBar[] {
  const [a, b] = input.drawing.points,
    [pixelA, pixelB] = input.points;
  const [originA, originB] = snapshot.anchors;
  if (!a || !b || !pixelA || !pixelB || !originA || !originB) return [];
  const study = input.drawing.settings?.study;
  const originalSpan = originB.value - originA.value;
  const scale = Math.abs(originalSpan) > 1e-12 ? (b.value - a.value) / originalSpan : 1;
  const transform = (value: number): number => {
    const reflected = study?.flipped ? originA.value + originB.value - value : value;
    return a.value + (reflected - originA.value) * scale;
  };
  return snapshot.bars.flatMap((bar, index) => {
    let ratio = index / (snapshot.bars.length - 1);
    if (originA.timestamp > originB.timestamp) ratio = 1 - ratio;
    if (study?.mirrored) ratio = 1 - ratio;
    const x = pixelA.x + (pixelB.x - pixelA.x) * ratio;
    const high = transform(bar.high),
      low = transform(bar.low);
    const result = projectBar(input, x, {
      open: transform(bar.open),
      close: transform(bar.close),
      high: Math.max(high, low),
      low: Math.min(high, low),
      source: transform(price(bar, study?.source ?? "close"))
    });
    return result ? [result] : [];
  });
}

/** SDK x is affine in logical bar index, so these ratios survive pan and zoom. */
function routePoint(
  anchors: readonly DrawingPoint[],
  pixels: readonly PixelPoint[],
  ratio: number
): { x: number; value: number } | null {
  if (anchors.length < 2 || pixels.length !== anchors.length) return null;
  const weights = pixels.slice(1).map((pixel, index) => Math.abs(pixel.x - pixels[index]!.x));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const segments =
    total > 0 ? weights.map((weight) => weight / total) : weights.map(() => 1 / weights.length);
  let start = 0;
  for (let index = 0; index < segments.length; index++) {
    const weight = segments[index]!;
    if (ratio <= start + weight || index === segments.length - 1) {
      const local = weight > 0 ? Math.max(0, Math.min(1, (ratio - start) / weight)) : 0;
      return {
        x: pixels[index]!.x + (pixels[index + 1]!.x - pixels[index]!.x) * local,
        value: anchors[index]!.value + (anchors[index + 1]!.value - anchors[index]!.value) * local
      };
    }
    start += weight;
  }
  return null;
}
function ghostBars(input: StudyGeometryInput, snapshot: DrawingPatternSnapshot): DisplayBar[] {
  const study = input.drawing.settings?.study;
  const bars = study?.mirrored ? snapshot.bars.toReversed() : snapshot.bars;
  const first = bars[0]!,
    last = bars.at(-1)!;
  const averageRange = bars.reduce((sum, bar) => sum + bar.high - bar.low, 0) / bars.length;
  const step = input.context.priceStep;
  const averageScale =
    study?.ghostAverageTicks && step && step > 0 && averageRange > 0
      ? (study.ghostAverageTicks * step) / averageRange
      : 1;
  const centers = bars.map(
    (bar, index) =>
      (bar.open + bar.close) / 2 -
      (first.open + ((last.close - first.open) * index) / (bars.length - 1))
  );
  const averageCenter = centers.reduce((sum, value) => sum + Math.abs(value), 0) / centers.length;
  const varianceScale =
    study?.ghostVarianceTicks !== undefined && step && step > 0 && averageCenter > 0
      ? (study.ghostVarianceTicks * step) / averageCenter
      : averageScale;
  return bars.flatMap((bar, index) => {
    const route = routePoint(input.drawing.points, input.points, index / (bars.length - 1));
    if (!route) return [];
    const center = (bar.open + bar.close) / 2,
      direction = study?.flipped ? -1 : 1;
    const transform = (value: number): number =>
      route.value + direction * (centers[index]! * varianceScale + (value - center) * averageScale);
    const high = transform(bar.high),
      low = transform(bar.low);
    const result = projectBar(input, route.x, {
      open: transform(bar.open),
      close: transform(bar.close),
      high: Math.max(high, low),
      low: Math.min(high, low),
      source: transform(price(bar, study?.source ?? "close"))
    });
    return result ? [result] : [];
  });
}

export function drawingPatternGeometry(input: StudyGeometryInput): StudyGeometry | null {
  const { drawing, style } = input;
  if (drawing.name !== "barsPattern" && drawing.name !== "ghostFeed") return null;
  const snapshot = drawing.settings?.study?.pattern;
  if (!isPatternSnapshot(snapshot))
    return missing(input, "Недостаточно исходных свечей: снимок не сохранён (2–512 баров)");
  if (input.points.length !== drawing.points.length || !input.points.every(finitePoint))
    return missing(input, "Проекция рисунка недоступна");
  const ghost = drawing.name === "ghostFeed";
  const study = drawing.settings?.study;
  if (
    ghost &&
    (study?.ghostAverageTicks !== undefined || study?.ghostVarianceTicks !== undefined) &&
    !(input.context.priceStep && input.context.priceStep > 0)
  )
    return missing(input, "Для размера свечей в тиках нужен шаг цены инструмента");
  const bars = ghost ? ghostBars(input, snapshot) : barsPattern(input, snapshot);
  if (bars.length !== snapshot.bars.length) return missing(input, "Проекция цены недоступна");
  const strokes: StudyStroke[] = [],
    fills: StudyFill[] = [];
  const mode = drawing.settings?.study?.patternMode ?? (ghost ? "candles" : "bars");
  const gaps = bars
    .slice(1)
    .map((bar, index) => Math.abs(bar.x - bars[index]!.x))
    .filter((gap) => gap > 0);
  const halfWidth = Math.max(0.5, Math.min(12, (gaps.length ? Math.min(...gaps) : 2) * 0.3));
  const addStroke = (points: PixelPoint[]): void => {
    strokes.push({ points, color: style.color });
  };
  if (mode === "line") {
    addStroke(bars.map((bar) => ({ x: bar.x, y: bar.source })));
  } else {
    for (const bar of bars) {
      addStroke([
        { x: bar.x, y: bar.high },
        { x: bar.x, y: bar.low }
      ]);
      if (mode === "candles") {
        const top = Math.min(bar.open, bar.close),
          bottom = Math.max(top + 1, bar.open, bar.close);
        const body = [
          { x: bar.x - halfWidth, y: top },
          { x: bar.x + halfWidth, y: top },
          { x: bar.x + halfWidth, y: bottom },
          { x: bar.x - halfWidth, y: bottom }
        ];
        fills.push({ points: body, color: style.color });
        strokes.push({ points: body, color: style.color, closed: true });
      } else {
        const reflected = drawing.settings?.study?.mirrored ? -1 : 1;
        addStroke([
          { x: bar.x - halfWidth * reflected, y: bar.open },
          { x: bar.x, y: bar.open }
        ]);
        addStroke([
          { x: bar.x, y: bar.close },
          { x: bar.x + halfWidth * reflected, y: bar.close }
        ]);
      }
    }
  }
  const labelPoint = input.points[0];
  const geometry = createStudyGeometry(
    strokes,
    fills,
    ghost && labelPoint
      ? [{ point: labelPoint, text: "Сценарий по истории", background: "#151922", required: true }]
      : [],
    input.points
  );
  geometry.bounds = shapeBounds([
    ...input.points,
    ...geometry.paths.flatMap((path) => path.points)
  ]);
  return geometry;
}
