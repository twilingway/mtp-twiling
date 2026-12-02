import type {
  DrawingControlFamilyEdit,
  DrawingControlFamilyLayout,
  DrawingControlEditInput,
  DrawingEditControl,
  DrawingEditTarget
} from "./drawing-control-types.js";
import {
  ellipseConstruction,
  encodeRotatedRectangle,
  geometricAcross,
  geometricMidpoint,
  geometricNormal,
  geometricOffset,
  rotatedRectangleConstruction
} from "./drawing-geometric-construction.js";
import type { DrawingDraft, DrawingPoint, PixelPoint } from "./types.js";

const finitePixel = (p: PixelPoint | null | undefined): p is PixelPoint =>
  !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
const finitePoint = (p: DrawingPoint | null | undefined): p is DrawingPoint =>
  !!p && Number.isFinite(p.timestamp) && Number.isFinite(p.value);
const sameScalar = (a: number, b: number): boolean =>
  Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
const samePixel = (a: PixelPoint, b: PixelPoint): boolean =>
  sameScalar(a.x, b.x) && sameScalar(a.y, b.y);
const supported = (name: DrawingDraft["name"]) =>
  [
    "rectangle",
    "ellipse",
    "rotatedRectangle",
    "circle",
    "brush",
    "highlighter",
    "arrowUp",
    "arrowDown"
  ].includes(name);

function control(
  id: string,
  pixel: PixelPoint,
  target: DrawingEditTarget,
  shape: DrawingEditControl["shape"] = "circle",
  cursor: DrawingEditControl["cursor"] = "pointer"
): DrawingEditControl {
  return { id, pixel: { ...pixel }, target, shape, cursor };
}

export const geometricDrawingEditControls: DrawingControlFamilyLayout = (input) => {
  const { drawing, project, inverse } = input;
  if (!supported(drawing.name)) return undefined;
  if (drawing.visible === false || drawing.name === "highlighter") return [];
  const points = drawing.points.map(project);
  if (points.some((p) => !finitePixel(p))) return [];
  const [a, b, c] = points as PixelPoint[];
  if (a && (drawing.name === "arrowUp" || drawing.name === "arrowDown"))
    return [control(`${drawing.name}:body`, a, { kind: "body" }, "selection", "move")];
  if (!a || !b) return [];
  let controls: DrawingEditControl[];
  if (drawing.name === "rectangle") {
    const midpoint = geometricMidpoint(a, b);
    controls = [a, b, { x: a.x, y: b.y }, { x: b.x, y: a.y }].map((p, index) =>
      control(`rectangle:corner:${index}`, p, {
        kind: "derived",
        tool: "rectangle",
        role: "corner",
        index: index as 0 | 1 | 2 | 3
      })
    );
    controls.push(
      ...[
        { x: a.x, y: midpoint.y },
        { x: b.x, y: midpoint.y },
        { x: midpoint.x, y: a.y },
        { x: midpoint.x, y: b.y }
      ].map((p, index) =>
        control(
          `rectangle:edge:${index}`,
          p,
          {
            kind: "derived",
            tool: "rectangle",
            role: "edge",
            index: index as 0 | 1 | 2 | 3
          },
          "square",
          index < 2 ? "ew-resize" : "ns-resize"
        )
      )
    );
  } else if (drawing.name === "ellipse") {
    const frame = ellipseConstruction(a, b, c);
    controls = frame.diameter.map((p, index) =>
      control(`ellipse:diameter:${index}`, p, {
        kind: "derived",
        tool: "ellipse",
        role: "diameter",
        index: index as 0 | 1
      })
    );
    controls.push(
      ...frame.minor.map((p, index) =>
        control(`ellipse:minor:${index}`, p, {
          kind: "derived",
          tool: "ellipse",
          role: "minor",
          index: index as 0 | 1
        })
      )
    );
  } else if (drawing.name === "rotatedRectangle") {
    if (!c) return [];
    const frame = rotatedRectangleConstruction(a, b, c);
    controls = frame.centerline.map((p, index) =>
      control(`rotatedRectangle:centerline:${index}`, p, {
        kind: "derived",
        tool: "rotatedRectangle",
        role: "centerline",
        index: index as 0 | 1
      })
    );
    controls.push(
      ...frame.corners.map((p, index) =>
        control(`rotatedRectangle:width:${index}`, p, {
          kind: "derived",
          tool: "rotatedRectangle",
          role: "width"
        })
      )
    );
  } else if (drawing.name === "circle") {
    controls = [control("circle:radius", b, { kind: "anchor", index: 1 })];
    const activeText = drawing.settings?.textEnabled !== false && drawing.settings?.text?.trim();
    if (!activeText)
      controls.unshift(control("circle:center", a, { kind: "body" }, "selection", "move"));
  } else {
    controls = [
      control("brush:start", a, { kind: "body" }, "selection", "move"),
      control("brush:end", points.at(-1) as PixelPoint, { kind: "body" }, "selection", "move")
    ];
  }
  return controls.map((entry) => {
    if (!inverse) return entry;
    const point = inverse(entry.pixel.x, entry.pixel.y);
    return finitePoint(point) ? { ...entry, axisPoint: { ...point } } : entry;
  });
};

/** Convert all dependent anchors atomically; a failed inverse must not expose a partial shape. */
function fromPixels(input: DrawingControlEditInput, pixels: PixelPoint[]): DrawingDraft | null {
  const points: DrawingPoint[] = [];
  for (const pixel of pixels) {
    if (!finitePixel(pixel)) return null;
    const point = input.projection.pixelToPoint(pixel.x, pixel.y);
    if (!finitePoint(point) || !finitePixel(input.projection.pointToPixel(point))) return null;
    const original = input.original.points[points.length];
    const previous = original && input.projection.pointToPixel(original);
    points.push({
      timestamp: previous?.x === pixel.x ? original!.timestamp : point.timestamp,
      value: previous?.y === pixel.y ? original!.value : point.value
    });
  }
  return points.length === input.original.points.length &&
    points.every((point, index) => {
      const original = input.original.points[index]!;
      return point.timestamp === original.timestamp && point.value === original.value;
    })
    ? input.original
    : { ...input.original, points };
}

export const editGeometricDrawingControl: DrawingControlFamilyEdit = (input) => {
  const { original, target, projection, currentPixel, startPixel, snappedPoint } = input;
  if (!supported(original.name)) return undefined;
  const body =
    target.kind === "body" && ["circle", "brush", "arrowUp", "arrowDown"].includes(original.name);
  const derived =
    target.kind === "derived" &&
    target.tool === original.name &&
    ["rectangle", "ellipse", "rotatedRectangle"].includes(target.tool);
  if (!body && !derived) return undefined;
  if (!finitePixel(currentPixel) || !finitePixel(startPixel)) return null;
  const projected = original.points.map((point) => projection.pointToPixel(point));
  if (projected.some((p) => !finitePixel(p))) return null;
  const pixels = projected as PixelPoint[],
    [a, b, c] = pixels;
  if (!a) return null;
  if (currentPixel.x === startPixel.x && currentPixel.y === startPixel.y) return original;
  if (body) {
    const dx = currentPixel.x - startPixel.x,
      dy = currentPixel.y - startPixel.y;
    return fromPixels(
      input,
      pixels.map((p) => ({ x: p.x + dx, y: p.y + dy }))
    );
  }
  if (!b) return null;
  if (target.kind !== "derived") return undefined;
  const pointer = finitePoint(snappedPoint) ? projection.pointToPixel(snappedPoint) : currentPixel;
  if (!finitePixel(pointer)) return null;
  if (target.tool === "rectangle") {
    const next = [{ ...a }, { ...b }];
    if (target.role === "corner") {
      if (target.index === 0 || target.index === 1) next[target.index] = { ...pointer };
      else if (target.index === 2) {
        next[0]!.x = pointer.x;
        next[1]!.y = pointer.y;
      } else {
        next[1]!.x = pointer.x;
        next[0]!.y = pointer.y;
      }
    } else {
      if (target.index < 2) next[target.index]!.x = pointer.x;
      else next[target.index - 2]!.y = pointer.y;
    }
    return fromPixels(input, next);
  }
  if (target.tool === "ellipse") {
    const frame = ellipseConstruction(a, b, c);
    if (target.role === "diameter" && samePixel(pointer, frame.diameter[target.index]))
      return original;
    const endpoints = frame.diameter.map((p) => ({ ...p }));
    if (target.role === "diameter") endpoints[target.index] = { ...pointer };
    const [first, second] = endpoints as [PixelPoint, PixelPoint];
    const normal = geometricNormal(first, second);
    const radius =
      target.role === "minor" ? Math.abs(geometricAcross(first, normal, pointer)) : frame.radius;
    // A tangent drag is a valid no-op, including for a legacy bbox that must stay bbox2.
    if (target.role === "minor" && sameScalar(radius, frame.radius)) return original;
    const witness = geometricOffset(geometricMidpoint(first, second), normal, radius * frame.sign);
    return fromPixels(input, [first, second, witness]);
  }
  if (target.tool === "rotatedRectangle") {
    if (!c) return null;
    const frame = rotatedRectangleConstruction(a, b, c);
    if (target.role === "centerline" && samePixel(pointer, frame.centerline[target.index]!))
      return original;
    const endpoints = frame.centerline.map((p) => ({ ...p }));
    if (target.role === "centerline") endpoints[target.index] = { ...pointer };
    const [first, second] = endpoints as [PixelPoint, PixelPoint];
    const width =
      target.role === "width"
        ? Math.abs(geometricAcross(first, geometricNormal(first, second), pointer))
        : frame.halfWidth;
    if (target.role === "width" && sameScalar(width, frame.halfWidth)) return original;
    return fromPixels(input, encodeRotatedRectangle(first, second, width, frame.sign));
  }
  return undefined;
};
