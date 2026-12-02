import type { PixelPoint } from "./types.js";

export const geometricMidpoint = (a: PixelPoint, b: PixelPoint): PixelPoint => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2
});
export function geometricNormal(a: PixelPoint, b: PixelPoint): PixelPoint {
  const distance = Math.hypot(b.x - a.x, b.y - a.y);
  return distance ? { x: -(b.y - a.y) / distance, y: (b.x - a.x) / distance } : { x: 0, y: 1 };
}
export const geometricOffset = (p: PixelPoint, n: PixelPoint, distance: number): PixelPoint => ({
  x: p.x + n.x * distance,
  y: p.y + n.y * distance
});
export const geometricAcross = (a: PixelPoint, n: PixelPoint, p: PixelPoint): number =>
  (p.x - a.x) * n.x + (p.y - a.y) * n.y;

/** Legacy bbox remains unchanged on read; only an explicit edit stores the derived diameter. */
export function ellipseConstruction(a: PixelPoint, b: PixelPoint, c?: PixelPoint) {
  const center = geometricMidpoint(a, b);
  const diameter: [PixelPoint, PixelPoint] = c
    ? [a, b]
    : [
        { x: a.x, y: center.y },
        { x: b.x, y: center.y }
      ];
  const normal = geometricNormal(...diameter);
  const witness = c ?? { x: center.x, y: a.y };
  const signedRadius = geometricAcross(diameter[0], normal, witness);
  const radius = Math.abs(signedRadius);
  return {
    diameter,
    center,
    normal,
    radius,
    sign: Math.sign(signedRadius) || 1,
    minor: [geometricOffset(center, normal, radius), geometricOffset(center, normal, -radius)]
  };
}

/** Existing storage is an edge plus a signed full-width witness, never centerline storage. */
export function rotatedRectangleConstruction(a: PixelPoint, b: PixelPoint, c: PixelPoint) {
  const normal = geometricNormal(a, b);
  const across = geometricAcross(a, normal, c);
  return {
    normal,
    halfWidth: Math.abs(across) / 2,
    sign: Math.sign(across) || 1,
    centerline: [geometricOffset(a, normal, across / 2), geometricOffset(b, normal, across / 2)],
    corners: [a, b, geometricOffset(b, normal, across), geometricOffset(a, normal, across)]
  };
}

export function encodeRotatedRectangle(
  a: PixelPoint,
  b: PixelPoint,
  halfWidth: number,
  sign: number
): PixelPoint[] {
  const normal = geometricNormal(a, b);
  return [
    geometricOffset(a, normal, -halfWidth * sign),
    geometricOffset(b, normal, -halfWidth * sign),
    geometricOffset(a, normal, halfWidth * sign)
  ];
}
