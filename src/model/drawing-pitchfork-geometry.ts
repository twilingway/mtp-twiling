import type { PixelPoint } from "./types.js";

export type PitchforkKind =
  "pitchfork" | "schiffPitchfork" | "modifiedSchiffPitchfork" | "insidePitchfork";
export interface PitchforkConstruction {
  median: [PixelPoint, PixelPoint];
  sides: [[PixelPoint, PixelPoint], [PixelPoint, PixelPoint]];
}
const midpoint = (a: PixelPoint, b: PixelPoint): PixelPoint => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2
});

/** Domain coordinates are logical bars and prices, rather than screen pixels. */
export function pitchforkConstruction(
  kind: PitchforkKind,
  anchors: readonly PixelPoint[]
): PitchforkConstruction | null {
  const [a, b, c] = anchors;
  if (!a || !b || !c || !anchors.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)))
    return null;
  const origin =
    kind === "schiffPitchfork"
      ? { x: a.x, y: (a.y + b.y) / 2 }
      : kind === "modifiedSchiffPitchfork" || kind === "insidePitchfork"
        ? midpoint(a, b)
        : a;
  const target = kind === "insidePitchfork" ? c : midpoint(b, c);
  const delta = { x: target.x - origin.x, y: target.y - origin.y };
  if (Math.abs(delta.x) + Math.abs(delta.y) < 1e-10) return null;
  const through = (p: PixelPoint): PixelPoint => ({ x: p.x + delta.x, y: p.y + delta.y });
  if (kind === "insidePitchfork") {
    // S→C is an outer tine. The other passes through B; the median is between them.
    const middle = midpoint(origin, b);
    return {
      median: [middle, through(middle)],
      sides: [
        [origin, target],
        [b, through(b)]
      ]
    };
  }
  return {
    median: [origin, target],
    sides: [
      [b, through(b)],
      [c, through(c)]
    ]
  };
}
