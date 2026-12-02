import { drawingGeometry } from "./drawing-model.js";
import type {
  DrawingControlEditInput,
  DrawingControlFamilyEdit,
  DrawingControlFamilyLayout,
  DrawingControlLayoutInput,
  DrawingEditControl,
  DrawingEditTarget
} from "./drawing-control-types.js";
import { marketStudyControls, editMarketStudyTime } from "./drawing-study-control-data.js";
import type { DrawingDraft, DrawingPoint, PixelPoint } from "./types.js";

const finiteStudyPoint = (p: DrawingPoint | null | undefined): p is DrawingPoint =>
  !!p && Number.isFinite(p.timestamp) && Number.isFinite(p.value);
const finiteStudyPixel = (p: PixelPoint | null | undefined): p is PixelPoint =>
  !!p && Number.isFinite(p.x) && Number.isFinite(p.y);

const supported = (name: DrawingDraft["name"]) =>
  [
    "longPosition",
    "shortPosition",
    "gannBox",
    "gannFixedSquare",
    "trendAngle",
    "anchoredVwap",
    "anchoredVolumeProfile",
    "fixedRangeVolumeProfile",
    "regressionTrend"
  ].includes(name);

function control(
  id: string,
  pixel: PixelPoint,
  target: DrawingEditTarget,
  axisPoint?: DrawingPoint,
  shape: DrawingEditControl["shape"] = "circle",
  cursor: DrawingEditControl["cursor"] = "move"
): DrawingEditControl {
  return {
    id,
    pixel: { ...pixel },
    target,
    shape,
    cursor,
    ...(axisPoint ? { axisPoint: { ...axisPoint } } : {})
  };
}

function gannControls(input: DrawingControlLayoutInput): DrawingEditControl[] {
  const { drawing, project } = input;
  const [a, b] = drawing.points;
  if (!a || !b) return [];
  const corners = [
    a,
    b,
    { timestamp: a.timestamp, value: b.value },
    { timestamp: b.timestamp, value: a.value }
  ];
  return corners.flatMap((axis, index) => {
    const pixel = project(axis);
    return finiteStudyPixel(pixel)
      ? [
          control(
            `gannBox:corner:${index}`,
            pixel,
            { kind: "derived", tool: "gannBox", role: "corner", index: index as 0 | 1 | 2 | 3 },
            axis
          )
        ]
      : [];
  });
}

function positionControls(input: DrawingControlLayoutInput): DrawingEditControl[] {
  const { drawing, project } = input;
  const [entry, target, stop] = drawing.points;
  if (!entry || !target || !stop) return [];
  const tool = drawing.name as "longPosition" | "shortPosition";
  return (["entry", "width", "stop", "target"] as const).flatMap((role) => {
    const axis =
      role === "entry"
        ? entry
        : {
            timestamp: role === "width" ? target.timestamp : entry.timestamp,
            value: role === "width" ? entry.value : role === "stop" ? stop.value : target.value
          };
    const pixel = project(axis);
    return finiteStudyPixel(pixel)
      ? [
          control(
            `${tool}:${role}`,
            pixel,
            { kind: "derived", tool, role },
            role === "width" ? undefined : axis,
            role === "entry" ? "circle" : "square",
            role === "width" ? "ew-resize" : role === "entry" ? "move" : "ns-resize"
          )
        ]
      : [];
  });
}

export const studyDrawingEditControls: DrawingControlFamilyLayout = (input) => {
  const { drawing, project, width, height } = input;
  if (!supported(drawing.name)) return undefined;
  if (
    drawing.visible === false ||
    ![width, height].every((v) => Number.isFinite(v) && v > 0) ||
    !drawing.points.every((p) => finiteStudyPoint(p) && finiteStudyPixel(project(p)))
  )
    return [];
  if (drawing.name === "longPosition" || drawing.name === "shortPosition")
    return positionControls(input);
  if (drawing.name === "gannBox") return gannControls(input);
  if (drawing.name === "gannFixedSquare") {
    const geometry = input.geometry ?? drawingGeometry(drawing, project, width, height, input);
    const [a, b] = drawing.points;
    const diagonal = geometry?.analysis?.fills[0]?.points;
    if (!a || !b || !diagonal) return [];
    // Preserve this application's existing contour, including reverse's mixed corners.
    // Native source angle/radius property editing and reverse gestures are unverified.
    return ([0, 1] as const).flatMap((index) => {
      const pixel = diagonal[index * 2];
      if (!finiteStudyPixel(pixel)) return [];
      const stored = index === 0 ? a : b;
      const opposite = index === 0 ? b : a;
      const axis = {
        timestamp: stored.timestamp,
        value: drawing.settings?.reverse ? opposite.value : stored.value
      };
      return [
        control(
          `gannFixedSquare:endpoint:${index}`,
          pixel,
          { kind: "derived", tool: "gannFixedSquare", role: "endpoint", index },
          axis
        )
      ];
    });
  }
  if (drawing.name === "trendAngle") {
    const first = drawing.points[0];
    const firstPixel = first && project(first);
    const endpoint = drawing.points[1] && project(drawing.points[1]);
    if (!first || !finiteStudyPixel(firstPixel) || !finiteStudyPixel(endpoint)) return [];
    const axis = input.inverse?.(endpoint.x, endpoint.y);
    return [
      control(`${drawing.name}:anchor:0`, firstPixel, { kind: "anchor", index: 0 }, first),
      control(
        `${drawing.name}:endpoint`,
        endpoint,
        { kind: "derived", tool: drawing.name, role: "endpoint" },
        finiteStudyPoint(axis) ? axis : undefined
      )
    ];
  }
  return marketStudyControls(input);
};

function positionEdit(
  input: DrawingControlEditInput,
  pointer: DrawingPoint
): DrawingPoint[] | null {
  const { original, target } = input;
  if (
    target.kind !== "derived" ||
    (target.tool !== "longPosition" && target.tool !== "shortPosition")
  )
    return null;
  const [entry, profit, stop] = original.points;
  if (!entry || !profit || !stop) return null;
  const points = original.points.map((p) => ({ ...p }));
  if (target.role === "width") points[1] = { ...profit, timestamp: pointer.timestamp };
  else if (target.role === "stop") points[2] = { ...stop, value: pointer.value };
  else if (target.role === "target") points[1] = { ...profit, value: pointer.value };
  else {
    if (pointer.timestamp === entry.timestamp && pointer.value === entry.value) return points;
    const tick = input.priceStep ?? input.market?.priceStep;
    // Without an instrument increment, strict price limits cannot be established honestly.
    if (!tick || !Number.isFinite(tick) || tick <= 0) return null;
    const lower = Math.min(stop.value, profit.value) + tick;
    const upper = Math.max(stop.value, profit.value) - tick;
    if (!Number.isFinite(lower) || !Number.isFinite(upper) || lower > upper) return null;
    const value = Math.max(lower, Math.min(upper, Math.round(pointer.value / tick) * tick));
    points[0] = { timestamp: pointer.timestamp, value };
  }
  return points;
}

export const editStudyDrawingControl: DrawingControlFamilyEdit = (input) => {
  const { original, target, projection, startPixel, currentPixel } = input;
  if (target.kind !== "derived" || target.tool !== original.name || !supported(target.tool))
    return undefined;
  if (
    !finiteStudyPixel(startPixel) ||
    !finiteStudyPixel(currentPixel) ||
    !original.points.every(
      (p) => finiteStudyPoint(p) && finiteStudyPixel(projection.pointToPixel(p))
    )
  )
    return null;
  const inverse = projection.pixelToPoint(currentPixel.x, currentPixel.y);
  if (!finiteStudyPoint(inverse)) return null;
  const pointer = input.snappedPoint ?? inverse;
  if (!finiteStudyPoint(pointer) || !finiteStudyPixel(projection.pointToPixel(pointer)))
    return null;
  if (startPixel.x === currentPixel.x && startPixel.y === currentPixel.y) return original;
  let points: DrawingPoint[] | null;
  if (target.tool === "longPosition" || target.tool === "shortPosition")
    points = positionEdit(input, pointer);
  else if (target.tool === "gannBox") {
    const [a, b] = original.points;
    if (!a || !b) return null;
    points = original.points.map((p) => ({ ...p }));
    if (target.index === 0 || target.index === 1) points[target.index] = { ...pointer };
    else if (target.index === 2) {
      points[0] = { ...a, timestamp: pointer.timestamp };
      points[1] = { ...b, value: pointer.value };
    } else {
      points[0] = { ...a, value: pointer.value };
      points[1] = { ...b, timestamp: pointer.timestamp };
    }
  } else if (target.tool === "trendAngle") {
    if (!original.points[1]) return null;
    points = original.points.map((p) => ({ ...p }));
    points[1] = { ...pointer };
  } else if (target.tool === "gannFixedSquare") {
    const [a, b] = original.points;
    if (!a || !b || (target.index !== 0 && target.index !== 1)) return null;
    points = original.points.map((p) => ({ ...p }));
    if (!original.settings?.reverse) points[target.index] = { ...pointer };
    else if (target.index === 0) {
      points[0] = { ...a, timestamp: pointer.timestamp };
      points[1] = { ...b, value: pointer.value };
    } else {
      points[0] = { ...a, value: pointer.value };
      points[1] = { ...b, timestamp: pointer.timestamp };
    }
  } else points = editMarketStudyTime(input, pointer);
  if (
    !points ||
    points.length !== original.points.length ||
    !points.every((p) => finiteStudyPoint(p) && finiteStudyPixel(projection.pointToPixel(p)))
  )
    return null;
  if (
    points.every((p, index) => {
      const old = original.points[index]!;
      return p.timestamp === old.timestamp && p.value === old.value;
    })
  )
    return original;
  return { ...original, points };
};
