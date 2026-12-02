import type {
  AnnotationBounds,
  AnnotationFont,
  AnnotationLayout
} from "./drawing-annotation-layout.js";
import type { DrawingDraft, PixelPoint } from "./types.js";

export function annotationCorners(bounds: AnnotationBounds): PixelPoint[] {
  return [
    { x: bounds.left, y: bounds.top },
    { x: bounds.right, y: bounds.top },
    { x: bounds.right, y: bounds.bottom },
    { x: bounds.left, y: bounds.bottom }
  ];
}

export function rotateAnnotationPoint(
  point: PixelPoint,
  center: PixelPoint,
  degrees: number
): PixelPoint {
  const angle = (degrees * Math.PI) / 180;
  const x = point.x - center.x,
    y = point.y - center.y;
  return {
    x: center.x + x * Math.cos(angle) - y * Math.sin(angle),
    y: center.y + x * Math.sin(angle) + y * Math.cos(angle)
  };
}

export function emojiAnnotationLayout(
  drawing: DrawingDraft,
  anchor: PixelPoint,
  font: AnnotationFont
): AnnotationLayout {
  const half = font.size / 2 + 3;
  const frame = annotationCorners({
    left: anchor.x - half,
    top: anchor.y - half,
    right: anchor.x + half,
    bottom: anchor.y + half
  }).map((point) =>
    rotateAnnotationPoint(point, anchor, drawing.settings?.annotation?.rotation ?? 0)
  );
  const body = {
    left: Math.min(...frame.map((point) => point.x)),
    right: Math.max(...frame.map((point) => point.x)),
    top: Math.min(...frame.map((point) => point.y)),
    bottom: Math.max(...frame.map((point) => point.y))
  };
  return {
    kind: "emoji",
    body,
    bounds: body,
    marker: null,
    leader: null,
    cells: [],
    font,
    background: false,
    anchor,
    outline: frame,
    price: null,
    handles: [{ index: 0, point: anchor }],
    text:
      drawing.settings?.textEnabled === false
        ? []
        : [
            {
              x: anchor.x,
              y: anchor.y - font.size / 2,
              text: drawing.settings?.text ?? "😀",
              align: "center",
              maxWidth: font.size
            }
          ]
  };
}
