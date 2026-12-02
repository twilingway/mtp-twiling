import { drawingStyle } from "./drawing-model.js";
import { drawingEditControls, type DrawingControlLayoutInput } from "./drawing-edit-controls.js";
import type { DrawingDraft, DrawingPoint } from "./types.js";

export interface DrawingPriceTarget {
  point: DrawingPoint;
  color: string;
  anchor: "always" | "visible" | "ray";
}

export type DrawingAxisProjection = Omit<DrawingControlLayoutInput, "drawing">;

/** Only explicit market coordinates participate; screen-size controls have no axis labels. */
export function drawingAxisPoints(
  drawing: DrawingDraft | undefined,
  projection?: DrawingAxisProjection
): DrawingPoint[] {
  if (!drawing || drawing.visible === false) return [];
  const seen = new Set<string>();
  return drawingEditControls({
    project: ({ timestamp, value }) => ({ x: timestamp, y: value }),
    inverse: (x, y) => ({ timestamp: x, value: y }),
    width: 1,
    height: 1,
    ...projection,
    drawing,
    selected: true
  }).flatMap(({ axisPoint }) => {
    if (!axisPoint || !Number.isFinite(axisPoint.timestamp) || !Number.isFinite(axisPoint.value))
      return [];
    const key = `${axisPoint.timestamp}:${axisPoint.value}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ ...axisPoint }];
  });
}

export function drawingPriceTargets(
  drawings: readonly DrawingDraft[],
  selected?: DrawingDraft,
  projection?: DrawingAxisProjection
): DrawingPriceTarget[] {
  const target = (
    drawing: DrawingDraft,
    point: DrawingPoint,
    anchor: DrawingPriceTarget["anchor"]
  ): DrawingPriceTarget => ({ point, color: drawingStyle(drawing).color, anchor });
  const selectedTargets =
    selected && selected.name !== "verticalStraightLine"
      ? drawingAxisPoints(selected, projection).map((point) => target(selected, point, "visible"))
      : [];
  return [
    ...drawings.flatMap((drawing) => {
      const point = drawing.points[0];
      if (!point || drawing.visible === false) return [];
      if (drawing.name === "horizontalStraightLine") return [target(drawing, point, "always")];
      if (drawing.name === "horizontalRayLine") return [target(drawing, point, "ray")];
      return [];
    }),
    ...selectedTargets
  ].filter(
    (entry, index, entries) =>
      entries.findIndex(
        (other) =>
          other.point.timestamp === entry.point.timestamp &&
          other.point.value === entry.point.value &&
          other.color === entry.color
      ) === index
  );
}

export function drawingPriceLabelPosition(
  trueY: number,
  plotHeight: number,
  occupied: readonly number[],
  labelHeight = 16
): number | null {
  if (trueY < 0 || trueY > plotHeight || plotHeight < labelHeight) return null;
  const half = labelHeight / 2;
  const center = Math.max(half, Math.min(plotHeight - half, trueY));
  for (const candidate of [
    center,
    center - labelHeight,
    center + labelHeight,
    center - 2 * labelHeight,
    center + 2 * labelHeight
  ]) {
    if (
      candidate >= half &&
      candidate <= plotHeight - half &&
      occupied.every((used) => Math.abs(used - candidate) >= labelHeight)
    )
      return candidate;
  }
  return null;
}
