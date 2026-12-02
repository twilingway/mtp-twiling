import type {
  DrawingControlEditInput,
  DrawingControlFamilyEdit,
  DrawingControlFamilyLayout,
  DrawingEditControl,
  DrawingEditTarget,
  DrawingDerivedTarget
} from "./drawing-control-types.js";
import {
  channelConstruction,
  finiteChannelPixel,
  isChannelTool,
  type ChannelTool
} from "./drawing-channel-construction.js";
import type { DrawingPoint, PixelPoint } from "./types.js";
import { editChannelMidpoint } from "./drawing-channel-midpoint-edit.js";

const finitePoint = (point: DrawingPoint | null | undefined): point is DrawingPoint =>
  !!point && Number.isFinite(point.timestamp) && Number.isFinite(point.value);
type ChannelTarget =
  | Extract<DrawingDerivedTarget, { tool: "parallelChannel" }>
  | Extract<DrawingDerivedTarget, { tool: "flatTopBottom" | "disjointChannel" }>;
const isChannelTarget = (target: DrawingEditTarget): target is ChannelTarget =>
  target.kind === "derived" && isChannelTool(target.tool);

export const channelDrawingEditControls: DrawingControlFamilyLayout = (input) => {
  const { drawing, project, market } = input;
  if (!isChannelTool(drawing.name)) return undefined;
  const model = channelConstruction(drawing, project, market);
  if (!model) return [];
  const controls: DrawingEditControl[] = model.pixels.map((pixel, index) => {
    const corner = index as 0 | 1 | 2 | 3;
    let axisPoint = model.axisPoints[index]!;
    if (model.opposed && index === 3 && input.inverse) {
      const actual = input.inverse(pixel.x, pixel.y);
      if (finitePoint(actual)) axisPoint = actual;
    }
    return {
      id: `${drawing.name}:corner:${corner}`,
      target: { kind: "derived", tool: drawing.name as ChannelTool, role: "corner", index: corner },
      pixel: { ...pixel },
      shape: model.opposed && index === 2 ? "square" : "circle",
      cursor: model.opposed && index === 2 ? "ns-resize" : "move",
      axisPoint: { ...axisPoint }
    };
  });
  if (drawing.name === "parallelChannel")
    for (const index of [0, 1] as const)
      controls.push({
        id: `parallelChannel:midpoint:${index}`,
        target: { kind: "derived", tool: "parallelChannel", role: "midpoint", index },
        pixel: { ...model.midpoints[index] },
        shape: "square",
        cursor: "ns-resize"
      });
  return controls;
};

type Construction = NonNullable<ReturnType<typeof channelConstruction>>;
type Triple = [DrawingPoint, DrawingPoint, DrawingPoint];

function fromPixel(input: DrawingControlEditInput, pixel: PixelPoint) {
  if (!finiteChannelPixel(pixel)) return null;
  const result = input.projection.pixelToPoint(pixel.x, pixel.y);
  return finitePoint(result) ? result : null;
}

function parallelEdit(
  input: DrawingControlEditInput,
  model: Construction,
  index: number,
  midpoint: boolean,
  pointer: DrawingPoint
): Triple | null {
  const [a, b, storedC] = input.original.points as Triple;
  const [one, two, c] = model.corners;
  const at = model.domain.toDomain(pointer);
  const convert = (p: PixelPoint) => model.domain.fromDomain(p);
  const vertical = Math.abs(two.x - one.x) <= 1e-10;
  if (midpoint) return editChannelMidpoint(input, model, index as 0 | 1, pointer);
  if (vertical) {
    // The historical vertical contour uses a horizontal offset, not the unused C price.
    // Keep both baseline times coupled when editing this degenerate vertical frame.
    const dx = c.x - one.x;
    if (index === 0 || index === 2) {
      const newA = convert({ x: index === 0 ? at.x : at.x - dx, y: at.y });
      const newC = convert({ x: index === 0 ? at.x + dx : at.x, y: at.y });
      return newA && newC ? [newA, { ...b, timestamp: newA.timestamp }, newC] : null;
    }
    const newB = convert({ x: index === 1 ? at.x : at.x - dx, y: at.y });
    const newC = convert({ x: index === 1 ? at.x + dx : at.x, y: storedC.value });
    return newB && newC ? [{ ...a, timestamp: newB.timestamp }, newB, newC] : null;
  }
  // A nonvertical price-offset channel has no equivalent zero-span encoding in the
  // historical horizontal-offset branch. Ignore that singular frame, then allow crossing.
  const fixedX = index === 0 || index === 2 ? two.x : one.x;
  if (Math.abs(at.x - fixedX) <= 1e-10) return null;
  const offset = c.y - one.y;
  if (index === 1) {
    const oldC = convert(c);
    return oldC ? [{ ...a }, { ...pointer }, oldC] : null;
  }
  if (index === 3) {
    const newB = convert({ x: at.x, y: at.y - offset });
    const oldC = convert(c);
    return newB && oldC ? [{ ...a }, newB, oldC] : null;
  }
  // A/C preserve the initial screen separation at A; both are encoded canonically at A.x.
  const width = model.pixels[2].y - model.pixels[0].y;
  const pixel = input.projection.pointToPixel(pointer);
  if (!finiteChannelPixel(pixel)) return null;
  const linked = fromPixel(input, { x: pixel.x, y: pixel.y + (index === 0 ? width : -width) });
  if (!linked) return null;
  const newA = index === 0 ? { ...pointer } : linked;
  const newC = index === 0 ? linked : { ...pointer };
  return [newA, { ...b }, newC];
}

function legacyDisjointEdit(
  model: Construction,
  points: Triple,
  index: number,
  pointer: DrawingPoint
) {
  const [a, b, c] = points;
  const [one, , three] = model.anchors as [PixelPoint, PixelPoint, PixelPoint];
  const at = model.domain.toDomain(pointer);
  const delta = { x: three.x - one.x, y: three.y - one.y };
  const linked = model.domain.fromDomain({
    x: at.x + (index === 0 ? delta.x : -delta.x),
    y: at.y + (index === 0 ? delta.y : -delta.y)
  });
  if (index === 0) return linked ? [{ ...pointer }, { ...b }, linked] : null;
  if (index === 1) return [{ ...a }, { ...pointer }, { ...c }];
  if (index === 2) return linked ? [linked, { ...b }, { ...pointer }] : null;
  return linked ? [{ ...a }, linked, { ...c }] : null;
}

function opposedEdit(
  input: DrawingControlEditInput,
  model: Construction,
  index: number,
  pointer: DrawingPoint
) {
  const [a, b, c] = input.original.points as Triple;
  const [, screenB, screenC] = model.pixels;
  const pixel = input.projection.pointToPixel(pointer);
  if (!finiteChannelPixel(pixel)) return null;
  if (index === 0) return [{ ...pointer }, { ...b }, { ...c }];
  if (index === 2) return [{ ...a }, { ...b }, { ...c, value: pointer.value }];
  const linked = fromPixel(input, {
    x: index === 1 ? screenC.x : pixel.x,
    y: screenB.y + screenC.y - pixel.y
  });
  if (!linked) return null;
  // Projection inversion makes the additive source coupling exact on linear scales and
  // keeps our displayed reflected edge under the pointer on logarithmic scales.
  return index === 1
    ? [{ ...a }, { ...pointer }, { ...c, value: linked.value }]
    : [{ timestamp: pointer.timestamp, value: linked.value }, { ...b }, { ...c }];
}

export const editChannelDrawingControl: DrawingControlFamilyEdit = (input) => {
  const { original, target } = input;
  if (!isChannelTarget(target) || original.name !== target.tool) return undefined;
  if (![input.startPixel, input.currentPixel].every(finiteChannelPixel)) return null;
  const project = (point: DrawingPoint) => input.projection.pointToPixel(point);
  const model = channelConstruction(original, project, input.market);
  const pointer = input.snappedPoint ?? fromPixel(input, input.currentPixel);
  if (!model || !finitePoint(pointer) || !finiteChannelPixel(project(pointer))) return null;
  if (input.startPixel.x === input.currentPixel.x && input.startPixel.y === input.currentPixel.y)
    return original;
  const [a, b, c] = original.points as Triple;
  let edited: DrawingPoint[] | null;
  if (target.tool === "parallelChannel")
    edited = parallelEdit(input, model, target.index, target.role === "midpoint", pointer);
  else if (target.tool === "flatTopBottom") {
    const next = { ...pointer };
    if (target.index === 0) edited = [next, { ...b }, { ...c }];
    else if (target.index === 1) edited = [{ ...a }, next, { ...c }];
    else if (target.index === 2) edited = [{ ...a }, { ...b, timestamp: next.timestamp }, next];
    else edited = [{ ...a, timestamp: next.timestamp }, { ...b }, { ...c, value: next.value }];
  } else
    edited = model.opposed
      ? opposedEdit(input, model, target.index, pointer)
      : legacyDisjointEdit(model, [a, b, c], target.index, pointer);
  if (!edited || !edited.every(finitePoint)) return null;
  if (
    edited.every(
      (point, index) =>
        point.timestamp === original.points[index]!.timestamp &&
        point.value === original.points[index]!.value
    )
  )
    return original;
  const next = { ...original, points: edited };
  const updated = channelConstruction(next, project, input.market);
  if (!updated) return null;
  // An explicit return to the same visible controls must also restore a legacy encoding,
  // rather than committing a representation-only canonicalization after a preview.
  if (
    updated.pixels.every(
      (pixel, index) =>
        Math.abs(pixel.x - model.pixels[index]!.x) < 1e-10 &&
        Math.abs(pixel.y - model.pixels[index]!.y) < 1e-10
    )
  )
    return original;
  return next;
};
