import { drawingGeometry } from "./drawing-model.js";
import { drawingHandleIndices } from "./drawing-tool-policy.js";
import { geometricDrawingEditControls } from "./drawing-geometric-controls.js";
import { channelDrawingEditControls } from "./drawing-channel-controls.js";
import { annotationDrawingEditControls } from "./drawing-annotation-controls.js";
import { studyDrawingEditControls } from "./drawing-study-controls.js";
import type { DrawingControlLayoutInput, DrawingEditControl } from "./drawing-control-types.js";

export type {
  DrawingControlCorner,
  DrawingDerivedTarget,
  DrawingEditTarget,
  DrawingControlCursor,
  DrawingEditControl,
  DrawingControlProjection,
  DrawingControlLayoutInput,
  DrawingControlEditInput,
  DrawingControlEditResult,
  DrawingControlFamilyLayout,
  DrawingControlFamilyEdit
} from "./drawing-control-types.js";

/** Layout is shared by painting, hit testing and the optional axis-coordinate policy. */
export function drawingEditControls(input: DrawingControlLayoutInput): DrawingEditControl[] {
  const { drawing, project, width, height } = input;
  if (
    drawing.visible === false ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  )
    return [];
  const geometry = input.geometry ?? drawingGeometry(drawing, project, width, height, input);
  if (!geometry) return [];
  const normalized: DrawingControlLayoutInput = { ...input, geometry, market: input.market ?? {} };
  return (
    geometricDrawingEditControls(normalized) ??
    channelDrawingEditControls(normalized) ??
    annotationDrawingEditControls(normalized) ??
    studyDrawingEditControls(normalized) ??
    defaultDrawingEditControls(normalized)
  );
}

/** Canonical anchors and the deliberately tagged, temporary annotation adapter. */
export function defaultDrawingEditControls(input: DrawingControlLayoutInput): DrawingEditControl[] {
  const { drawing, project, width, height } = input;
  if (
    drawing.visible === false ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  )
    return [];
  const geometry = input.geometry ?? drawingGeometry(drawing, project, width, height, input);
  if (!geometry) return [];
  if (drawing.name === "horizontalStraightLine" || drawing.name === "verticalStraightLine") {
    const anchor = drawing.points[0],
      pixel = geometry.points[0];
    if (!anchor || !pixel || !Number.isFinite(pixel.x) || !Number.isFinite(pixel.y)) return [];
    return [
      {
        id: `${drawing.name}:axis`,
        target: { kind: "derived", tool: drawing.name, role: "axis" },
        pixel:
          drawing.name === "horizontalStraightLine"
            ? { x: width * 0.9, y: pixel.y }
            : { x: pixel.x, y: height * 0.9 },
        shape: "circle",
        cursor: drawing.name === "horizontalStraightLine" ? "ns-resize" : "ew-resize",
        axisPoint: { ...anchor }
      }
    ];
  }
  if (geometry.annotation) {
    return geometry.annotation.handles.flatMap(({ index, point }) => {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return [];
      return [
        {
          id: `${drawing.name}:annotation:${index}`,
          target: { kind: "annotation" as const, legacyHandle: index },
          pixel: { ...point },
          shape: "circle" as const,
          cursor:
            index >= 200
              ? ("ns-resize" as const)
              : index >= 100
                ? ("ew-resize" as const)
                : ("move" as const)
        }
      ];
    });
  }
  return drawingHandleIndices(drawing.name, geometry.points.length).flatMap((index) => {
    const pixel = geometry.points[index],
      axisPoint = drawing.points[index];
    if (!pixel || !Number.isFinite(pixel.x) || !Number.isFinite(pixel.y)) return [];
    return [
      {
        id: `${drawing.name}:anchor:${index}`,
        target: { kind: "anchor" as const, index },
        pixel: { ...pixel },
        shape: "circle" as const,
        cursor: "move" as const,
        ...(axisPoint ? { axisPoint: { ...axisPoint } } : {})
      }
    ];
  });
}
