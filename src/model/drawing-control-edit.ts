import { editDrawingAnchors } from "./drawing-anchor-edit.js";
import { editGeometricDrawingControl } from "./drawing-geometric-controls.js";
import { editChannelDrawingControl } from "./drawing-channel-controls.js";
import { editAnnotationDrawingControl } from "./drawing-annotation-controls.js";
import { editStudyDrawingControl } from "./drawing-study-controls.js";
import type { DrawingControlEditInput, DrawingControlEditResult } from "./drawing-control-types.js";
import type { DrawingPoint, PixelPoint } from "./types.js";

const finitePoint = (point: DrawingPoint | null | undefined): point is DrawingPoint =>
  !!point && Number.isFinite(point.timestamp) && Number.isFinite(point.value);
const finitePixel = (pixel: PixelPoint | null | undefined): pixel is PixelPoint =>
  !!pixel && Number.isFinite(pixel.x) && Number.isFinite(pixel.y);

/** Every preview is solved from the gesture's original model, never its previous preview. */
export function editDrawingControl(input: DrawingControlEditInput): DrawingControlEditResult {
  const { target, original, startPixel, currentPixel } = input;
  if (
    !finitePixel(startPixel) ||
    !finitePixel(currentPixel) ||
    (target.kind === "derived" && target.tool !== original.name) ||
    (target.kind === "anchor" &&
      (!Number.isInteger(target.index) ||
        target.index < 0 ||
        target.index >= original.points.length))
  )
    return null;
  if (startPixel.x === currentPixel.x && startPixel.y === currentPixel.y) return original;
  let result = editGeometricDrawingControl(input);
  if (result !== undefined) return result;
  result = editChannelDrawingControl(input);
  if (result !== undefined) return result;
  result = editAnnotationDrawingControl(input);
  if (result !== undefined) return result;
  result = editStudyDrawingControl(input);
  if (result !== undefined) return result;
  if (input.target.kind === "derived" && input.target.role === "axis") {
    const { target, original, snappedPoint } = input;
    if (target.tool !== original.name) return null;
    const anchor = original.points[0];
    if (!anchor || !finitePoint(snappedPoint)) return null;
    const adjusted =
      target.tool === "horizontalStraightLine"
        ? { ...anchor, value: snappedPoint.value }
        : { ...anchor, timestamp: snappedPoint.timestamp };
    return editCanonicalDrawingControl({
      ...input,
      target: { kind: "anchor", index: 0 },
      snappedPoint: adjusted
    });
  }
  return editCanonicalDrawingControl(input);
}

/** Body translation and annotation settings remain explicitly owned by the interaction bridge. */
export function editCanonicalDrawingControl(
  input: DrawingControlEditInput
): DrawingControlEditResult {
  const { original, target, snappedPoint, projection, startPixel, currentPixel } = input;
  if (target.kind !== "anchor") return undefined;
  if (
    !Number.isInteger(target.index) ||
    target.index < 0 ||
    target.index >= original.points.length ||
    !finitePoint(snappedPoint) ||
    !finitePixel(startPixel) ||
    !finitePixel(currentPixel) ||
    original.points.some(
      (point) => !finitePoint(point) || !finitePixel(projection.pointToPixel(point))
    ) ||
    !finitePixel(projection.pointToPixel(snappedPoint))
  )
    return null;
  if (startPixel.x === currentPixel.x && startPixel.y === currentPixel.y) return original;
  const edited = original.points.map((point, index) => ({
    ...(index === target.index ? snappedPoint : point)
  }));
  let invalidProjection = false;
  const points = editDrawingAnchors(original.name, original.points, edited, target.index, {
    pointToPixel: (point) => {
      const pixel = projection.pointToPixel(point);
      if (!finitePixel(pixel)) invalidProjection = true;
      return finitePixel(pixel) ? pixel : null;
    },
    pixelToPoint: (x, y) => {
      const point = projection.pixelToPoint(x, y);
      if (!finitePoint(point)) invalidProjection = true;
      return finitePoint(point) ? point : null;
    }
  });
  if (
    invalidProjection ||
    points.length !== original.points.length ||
    points.some((point) => !finitePoint(point) || !finitePixel(projection.pointToPixel(point)))
  )
    return null;
  if (
    points.every((point, index) => {
      const previous = original.points[index];
      return previous?.timestamp === point.timestamp && previous.value === point.value;
    })
  )
    return original;
  return { ...original, points };
}
