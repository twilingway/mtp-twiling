import type { DrawingProjector } from "./drawing-model.js";
import type { DrawingDataContext } from "./drawing-study-geometry.js";
import type { DrawingDraft, DrawingPoint, PixelPoint } from "./types.js";
import { drawingAnchorDomain } from "./drawing-anchor-domain.js";

export type ChannelTool = "parallelChannel" | "flatTopBottom" | "disjointChannel";
export const isChannelTool = (name: string): name is ChannelTool =>
  name === "parallelChannel" || name === "flatTopBottom" || name === "disjointChannel";
export const channelMidpoint = (a: PixelPoint, b: PixelPoint): PixelPoint => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2
});
export const finiteChannelPixel = (point: PixelPoint | null | undefined): point is PixelPoint =>
  !!point && Number.isFinite(point.x) && Number.isFinite(point.y);

/** A/B are baseline ends; the returned C/D order is the visible control order. */
export function channelDomainCorners(drawing: DrawingDraft, anchors: readonly PixelPoint[]) {
  const [a, b, c] = anchors;
  if (!a || !b || !c || !anchors.every(finiteChannelPixel)) return null;
  let opposite: [PixelPoint, PixelPoint];
  if (drawing.name === "flatTopBottom")
    opposite = [
      { x: b.x, y: c.y },
      { x: a.x, y: c.y }
    ];
  else if (drawing.name === "disjointChannel") {
    // Missing marker retains the exact historical translated parallel edge, including C.x.
    opposite =
      drawing.settings?.study?.disjointGeometry === "opposed"
        ? [
            { x: b.x, y: c.y },
            { x: a.x, y: b.y + c.y - a.y }
          ]
        : [c, { x: c.x + b.x - a.x, y: c.y + b.y - a.y }];
  } else if (Math.abs(b.x - a.x) > 1e-10) {
    const offset = c.y - a.y - ((b.y - a.y) * (c.x - a.x)) / (b.x - a.x);
    opposite = [
      { x: a.x, y: a.y + offset },
      { x: b.x, y: b.y + offset }
    ];
  } else
    opposite = [
      { x: c.x, y: a.y },
      { x: c.x, y: b.y }
    ];
  const corners: [PixelPoint, PixelPoint, PixelPoint, PixelPoint] = [a, b, ...opposite];
  return corners.every(finiteChannelPixel) ? corners : null;
}

/** Shared contour/control projection. Opposed explicitly reflects screen y on every price scale. */
export function channelConstruction(
  drawing: DrawingDraft,
  project: DrawingProjector,
  context?: DrawingDataContext
) {
  if (!isChannelTool(drawing.name) || drawing.points.length !== 3) return null;
  const domain = drawingAnchorDomain(context);
  const anchors = drawing.points.map(domain.toDomain);
  const corners = channelDomainCorners(drawing, anchors);
  if (!corners) return null;
  const canonical = corners.map(domain.fromDomain);
  if (canonical.some((point) => !point)) return null;
  const axisPoints = canonical as DrawingPoint[];
  const opposed =
    drawing.name === "disjointChannel" && drawing.settings?.study?.disjointGeometry === "opposed";
  // The additive domain D is deliberately not projected for opposed geometry: on a log
  // scale that helper price may be negative even though the reflected screen D is valid.
  const pixels = axisPoints.map((point, index) => (opposed && index === 3 ? null : project(point)));
  if (opposed) {
    if (!pixels.slice(0, 3).every(finiteChannelPixel)) return null;
    const [a, b, c] = pixels as [PixelPoint, PixelPoint, PixelPoint, PixelPoint];
    pixels[3] = { x: a.x, y: c.y + b.y - a.y };
  }
  if (!pixels.every(finiteChannelPixel)) return null;
  const projectedCorners = pixels as [PixelPoint, PixelPoint, PixelPoint, PixelPoint];
  const side =
    drawing.name === "parallelChannel" || (drawing.name === "disjointChannel" && !opposed)
      ? ([2, 3] as const)
      : ([3, 2] as const);
  const median = [0, 1].map((index) => {
    const opposite = side[index]!;
    if (opposed) return channelMidpoint(projectedCorners[index]!, projectedCorners[opposite]);
    const point = domain.fromDomain(channelMidpoint(corners[index]!, corners[opposite]));
    return point ? project(point) : null;
  });
  // Existing boundaries are straight projected chords, including on logarithmic scales.
  // Their visible resize markers must lie on those same strokes.
  const midpoints = [
    channelMidpoint(projectedCorners[2], projectedCorners[3]),
    channelMidpoint(projectedCorners[0], projectedCorners[1])
  ];
  if (![...projectedCorners, ...median, ...midpoints].every(finiteChannelPixel)) return null;
  return {
    domain,
    anchors,
    corners,
    axisPoints,
    pixels: projectedCorners,
    median: median as [PixelPoint, PixelPoint],
    midpoints: midpoints as [PixelPoint, PixelPoint],
    side,
    opposed
  };
}
