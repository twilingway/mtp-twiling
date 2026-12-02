import {
  drawingGeometry,
  drawingLayer,
  segmentDistance,
  type DrawingProjector,
  type DrawingGeometryOptions
} from "./drawing-model.js";
import {
  drawingEditControls,
  type DrawingControlCursor,
  type DrawingControlLayoutInput,
  type DrawingEditTarget
} from "./drawing-edit-controls.js";
import { annotationContains, type AnnotationHitOptions } from "./drawing-annotation-layout.js";
import { annotationPolygonContains } from "./drawing-annotation-outline.js";
import { pointInShape } from "./drawing-shape-geometry.js";
import type { DrawingDraft, PixelPoint } from "./types.js";
import { studyLabels, studyLabelBounds } from "./drawing-study-paint.js";

export interface DrawingHit {
  id: string;
  target: DrawingEditTarget;
  cursor?: DrawingControlCursor;
  controlId?: string;
  controlPixel?: PixelPoint;
}

export function hitDrawing(
  items: readonly DrawingDraft[],
  point: PixelPoint,
  project: DrawingProjector,
  width: number,
  height: number,
  handleRadius = 10,
  options: AnnotationHitOptions &
    DrawingGeometryOptions & { inverse?: NonNullable<DrawingControlLayoutInput["inverse"]> } = {}
): DrawingHit | null {
  for (const layer of ["front", "back"] as const) {
    const candidates = [];
    for (let index = items.length - 1; index >= 0; index--) {
      const drawing = items[index]!;
      if (drawing.visible === false || drawingLayer(drawing) !== layer) continue;
      const geometry = drawingGeometry(drawing, project, width, height, {
        ...options,
        selected: options.selectedId === drawing.id,
        hovered: options.hoveredId === drawing.id
      });
      if (geometry) candidates.push({ drawing, geometry });
    }
    let nearest: { hit: DrawingHit; distance: number; visible: boolean } | null = null;
    for (const { drawing, geometry } of candidates) {
      const controls = drawingEditControls({
        ...options,
        drawing,
        project,
        width,
        height,
        geometry,
        selected: options.selectedId === drawing.id,
        hovered: options.hoveredId === drawing.id
      });
      for (const control of controls) {
        const selected = options.selectedId === drawing.id;
        if (
          geometry.annotation &&
          !selected &&
          control.target.kind !== "body" &&
          !(control.target.kind === "anchor" && control.target.index === 0) &&
          !(control.target.kind === "annotation" && control.target.legacyHandle === 0)
        )
          continue;
        const distance = control.hitSegment
          ? segmentDistance(point, control.hitSegment[0], control.hitSegment[1])
          : Math.hypot(control.pixel.x - point.x, control.pixel.y - point.y);
        const visible = control.visible !== false;
        const tied = nearest && Math.abs(distance - nearest.distance) <= 1e-7;
        // Visible corners win divider intersections; remaining ties preserve paint/layout order.
        if (
          distance < handleRadius &&
          (!nearest || distance < nearest.distance - 1e-7 || (tied && visible && !nearest.visible))
        )
          nearest = {
            distance,
            visible,
            hit: {
              id: drawing.id,
              target: control.target,
              cursor: control.cursor,
              controlId: control.id,
              controlPixel: { ...control.pixel }
            }
          };
      }
    }
    if (nearest) return nearest.hit;
    for (const { drawing, geometry } of candidates) {
      const annotation = geometry.annotation;
      if (annotation?.outline && annotationPolygonContains(annotation.outline, point))
        return { id: drawing.id, target: { kind: "body" } };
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
        return { id: drawing.id, target: { kind: "body" } };
      if (
        geometry.annotation &&
        [
          geometry.annotation.kind === "emoji" && geometry.annotation.outline
            ? null
            : geometry.annotation.body,
          geometry.annotation.marker
        ].some((bounds) => bounds && annotationContains(bounds, point))
      )
        return { id: drawing.id, target: { kind: "body" } };
      const tolerance = Math.max(
        7,
        geometry.style.width * (drawing.name === "highlighter" ? 3 : 0.5) + 3
      );
      if (geometry.lines.some(([a, b]) => segmentDistance(point, a, b) < tolerance))
        return { id: drawing.id, target: { kind: "body" } };
      if (
        geometry.study &&
        studyLabels(geometry.study, geometry.style).some((label) =>
          annotationContains(studyLabelBounds(label, geometry.style, options), point)
        )
      )
        return { id: drawing.id, target: { kind: "body" } };
      if (
        geometry.shape &&
        geometry.study?.hitFills !== false &&
        geometry.style.fill &&
        geometry.style.opacity > 0 &&
        pointInShape(point, geometry.shape)
      )
        return { id: drawing.id, target: { kind: "body" } };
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
        return { id: drawing.id, target: { kind: "body" } };
    }
  }
  return null;
}
