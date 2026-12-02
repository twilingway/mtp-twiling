import { drawingGeometry } from "./drawing-model.js";
import type { DrawingGeometryOptions } from "./drawing-model.js";
import { studyLabels, studyLabelBounds } from "./drawing-study-paint.js";
import { annotationPolygonContains } from "./drawing-annotation-outline.js";
import { rectangleEdges, visibleSegment } from "./drawing-screen-geometry.js";
import type { Drawing, DrawingPoint, PixelPoint } from "./types.js";

export interface SelectionBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const finitePoint = (point: PixelPoint) => Number.isFinite(point.x) && Number.isFinite(point.y);

export function normalizeSelectionBox(
  start: PixelPoint,
  end: PixelPoint,
  width: number,
  height: number
): SelectionBox | null {
  if (
    !finitePoint(start) ||
    !finitePoint(end) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  )
    return null;
  const clampX = (value: number) => Math.max(0, Math.min(width, value));
  const clampY = (value: number) => Math.max(0, Math.min(height, value));
  const box = {
    left: clampX(Math.min(start.x, end.x)),
    top: clampY(Math.min(start.y, end.y)),
    right: clampX(Math.max(start.x, end.x)),
    bottom: clampY(Math.max(start.y, end.y))
  };
  return box.left < box.right && box.top < box.bottom ? box : null;
}

function segmentIntersects(box: SelectionBox, a: PixelPoint, b: PixelPoint): boolean {
  if (!finitePoint(a) || !finitePoint(b)) return false;
  const first = { x: a.x - box.left, y: a.y - box.top };
  const last = { x: b.x - box.left, y: b.y - box.top };
  if (!Number.isFinite(last.x - first.x) || !Number.isFinite(last.y - first.y)) return false;
  return visibleSegment([first, last], box.right - box.left, box.bottom - box.top) !== null;
}

function polygonBoundaryIntersects(box: SelectionBox, points: readonly PixelPoint[]): boolean {
  if (!points.length) return false;
  return points.some((point, index) =>
    segmentIntersects(box, point, points[(index + 1) % points.length]!)
  );
}

function polygonIntersects(
  box: SelectionBox,
  points: readonly PixelPoint[],
  hole?: readonly PixelPoint[]
): boolean {
  if (points.length < 3 || !points.every(finitePoint) || (hole && !hole.every(finitePoint)))
    return false;
  if (polygonBoundaryIntersects(box, points) || (hole && polygonBoundaryIntersects(box, hole)))
    return true;
  return rectangleEdges(box).some(
    ([corner]) =>
      annotationPolygonContains(points, corner) &&
      (!hole || !annotationPolygonContains(hole, corner))
  );
}

function rectangleIntersects(box: SelectionBox, rectangle: SelectionBox): boolean {
  return (
    [rectangle.left, rectangle.top, rectangle.right, rectangle.bottom].every(Number.isFinite) &&
    box.left <= rectangle.right &&
    box.right >= rectangle.left &&
    box.top <= rectangle.bottom &&
    box.bottom >= rectangle.top
  );
}

/** Select rendered geometry, not anchor or combined bounds that can contain empty chart space. */
export function selectDrawingsInBox(
  drawings: readonly Drawing[],
  box: SelectionBox,
  project: (point: DrawingPoint) => PixelPoint | null,
  width: number,
  height: number,
  options: DrawingGeometryOptions = {}
): string[] {
  const clipped = normalizeSelectionBox(
    { x: box.left, y: box.top },
    { x: box.right, y: box.bottom },
    width,
    height
  );
  if (!clipped) return [];
  const selected = new Set<string>();
  for (const drawing of drawings) {
    if (drawing.visible === false || selected.has(drawing.id)) continue;
    const geometry = drawingGeometry(drawing, project, width, height, options);
    if (!geometry) continue;
    let intersects = geometry.lines.some(([a, b]) => segmentIntersects(clipped, a, b));
    if (!intersects && geometry.study) {
      intersects =
        geometry.points.some(
          (point) =>
            point.x >= clipped.left &&
            point.x <= clipped.right &&
            point.y >= clipped.top &&
            point.y <= clipped.bottom
        ) ||
        studyLabels(geometry.study, geometry.style).some((label) =>
          rectangleIntersects(clipped, studyLabelBounds(label, geometry.style, options))
        );
    }
    const annotation = geometry.annotation;
    if (!intersects && annotation) {
      intersects = [annotation.body, annotation.marker].some(
        (part) => part !== null && rectangleIntersects(clipped, part)
      );
      if (!intersects && annotation.outline)
        intersects = polygonIntersects(clipped, annotation.outline);
      if (!intersects)
        intersects = annotation.text.some((line) => {
          if (!line.text || line.maxWidth <= 0) return false;
          const offset =
            line.align === "right"
              ? line.maxWidth
              : line.align === "center"
                ? line.maxWidth / 2
                : 0;
          return rectangleIntersects(clipped, {
            left: line.x - offset,
            right: line.x - offset + line.maxWidth,
            top: line.y,
            bottom: line.y + annotation.font.size * 1.3
          });
        });
    }
    if (
      !intersects &&
      geometry.style.fill &&
      geometry.style.opacity > 0 &&
      geometry.study?.hitFills !== false
    ) {
      if (geometry.analysis)
        intersects = geometry.analysis.fills.some((fill) =>
          polygonIntersects(clipped, fill.points, fill.hole)
        );
      else if (geometry.shape)
        intersects = geometry.shape.paths.some(
          (path) => (path.closed || path.fillClosed) && polygonIntersects(clipped, path.points)
        );
      else if (geometry.rectangle) intersects = rectangleIntersects(clipped, geometry.rectangle);
      else if (geometry.levels)
        intersects = geometry.levels.some((level, index) => {
          const previous = geometry.levels[index - 1];
          return (
            previous &&
            rectangleIntersects(clipped, {
              left: geometry.from,
              right: geometry.to,
              top: Math.min(previous.y, level.y),
              bottom: Math.max(previous.y, level.y)
            })
          );
        });
    }
    if (!intersects && geometry.levels && geometry.style.trendLine)
      intersects = geometry.points.some(
        (point, index) =>
          index > 0 && segmentIntersects(clipped, geometry.points[index - 1]!, point)
      );
    if (intersects) selected.add(drawing.id);
  }
  return [...selected];
}
