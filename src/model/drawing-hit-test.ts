import {
  drawingGeometry,
  drawingLayer,
  segmentDistance,
  type DrawingProjector,
  type DrawingGeometryOptions
} from "./drawing-model.js";
import { drawingHandleIndices } from "./drawing-tool-policy.js";
import { annotationContains, type AnnotationHitOptions } from "./drawing-annotation-layout.js";
import { annotationPolygonContains } from "./drawing-annotation-outline.js";
import { pointInShape } from "./drawing-shape-geometry.js";
import type { DrawingDraft, PixelPoint } from "./types.js";
import { studyLabels, studyLabelBounds } from "./drawing-study-paint.js";

export function hitDrawing(
  items: readonly DrawingDraft[],
  point: PixelPoint,
  project: DrawingProjector,
  width: number,
  height: number,
  handleRadius = 10,
  options: AnnotationHitOptions & DrawingGeometryOptions = {}
): { id: string; handle: number } | null {
  for (const layer of ["front", "back"] as const) {
    for (let index = items.length - 1; index >= 0; index--) {
      const drawing = items[index]!;
      if (drawingLayer(drawing) !== layer) continue;
      const geometry = drawingGeometry(drawing, project, width, height, {
        ...options,
        selected: options.selectedId === drawing.id,
        hovered: options.hoveredId === drawing.id
      });
      if (!geometry) continue;
      const handles =
        geometry.annotation?.handles ??
        drawingHandleIndices(drawing.name, geometry.points.length).map((index) => ({
          index,
          point: geometry.points[index]!
        }));
      const handle = handles.find(
        (entry) =>
          (!geometry.annotation || entry.index === 0 || options.selectedId === drawing.id) &&
          Math.hypot(entry.point.x - point.x, entry.point.y - point.y) < handleRadius
      )?.index;
      if (handle !== undefined) return { id: drawing.id, handle };
      const annotation = geometry.annotation;
      if (annotation?.kind === "table" && options.selectedId === drawing.id && annotation.body) {
        for (const entry of handles) {
          if (
            (entry.index >= 100 &&
              entry.index < 200 &&
              Math.abs(entry.point.x - point.x) < 6 &&
              point.y >= annotation.body.top &&
              point.y <= annotation.body.bottom) ||
            (entry.index >= 200 &&
              Math.abs(entry.point.y - point.y) < 6 &&
              point.x >= annotation.body.left &&
              point.x <= annotation.body.right)
          )
            return { id: drawing.id, handle: entry.index };
        }
      }
      if (annotation?.outline && annotationPolygonContains(annotation.outline, point))
        return { id: drawing.id, handle: -1 };
      if (
        annotation?.kind === "priceNote" &&
        annotation.text.some((line) =>
          annotationContains(
            {
              left: line.x - line.maxWidth / 2,
              right: line.x + line.maxWidth / 2,
              top: line.y,
              bottom: line.y + annotation.font.size * 1.3
            },
            point
          )
        )
      )
        return { id: drawing.id, handle: -1 };
      if (
        geometry.annotation &&
        [geometry.annotation.body, geometry.annotation.marker].some(
          (bounds) => bounds && annotationContains(bounds, point)
        )
      )
        return { id: drawing.id, handle: -1 };
      const tolerance = Math.max(
        7,
        geometry.style.width * (drawing.name === "highlighter" ? 3 : 0.5) + 3
      );
      if (geometry.lines.some(([a, b]) => segmentDistance(point, a, b) < tolerance))
        return { id: drawing.id, handle: -1 };
      if (
        geometry.study &&
        studyLabels(geometry.study, geometry.style).some((label) =>
          annotationContains(studyLabelBounds(label, geometry.style, options), point)
        )
      )
        return { id: drawing.id, handle: -1 };
      if (
        geometry.shape &&
        geometry.study?.hitFills !== false &&
        geometry.style.fill &&
        geometry.style.opacity > 0 &&
        pointInShape(point, geometry.shape)
      )
        return { id: drawing.id, handle: -1 };
      const rectangle = geometry.rectangle;
      if (
        rectangle &&
        geometry.style.fill &&
        geometry.style.opacity > 0 &&
        point.x >= rectangle.left &&
        point.x <= rectangle.right &&
        point.y >= rectangle.top &&
        point.y <= rectangle.bottom
      )
        return { id: drawing.id, handle: -1 };
    }
  }
  return null;
}
