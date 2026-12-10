import type { MtpRasterFrame } from "./mtp-raster-types.js";
import type { MtpEmergencyClip } from "./mtp-worker-emergency.js";
import { mtpWorkerPreview } from "./mtp-worker-geometry.js";
import type { MtpWorkerGeometry } from "./mtp-worker-geometry.js";

/** A captured dense path may only retain the current native sampling phase. */
export function mtpQualityPreview(source: MtpRasterFrame, geometry: MtpWorkerGeometry) {
  const plan = mtpWorkerPreview(source, geometry);
  if (!plan) return plan;
  const length = source.model.data.length;
  const oldStart = Math.max(0, Math.floor(geometry.from) - 1);
  const oldEnd = Math.min(length - 1, Math.ceil(geometry.to) + 1);
  const start = Math.max(0, Math.floor(source.from) - 1);
  const end = Math.min(length - 1, Math.ceil(source.to) + 1);
  const step = Math.max(1, Math.ceil((end - start) / 3000));
  const oldStep = Math.max(1, Math.ceil((oldEnd - oldStart) / 3000));
  const compatible =
    step === oldStep &&
    source.model.periods.every(
      (period) => (Math.max(start, period - 1) - Math.max(oldStart, period - 1)) % step === 0
    );
  return compatible ? plan : { ...plan, covered: false, uncovered: true, clip: null, refill: true };
}

/** Pixel-aligned, disjoint bitmap and geometry clips avoid fractional-alpha seams. */
export function mtpPreviewComposition(source: MtpRasterFrame, safe: MtpEmergencyClip) {
  const { horizontalPixelRatio: rx, verticalPixelRatio: ry, bitmapSize } = source.scope;
  const width = bitmapSize!.width / rx,
    height = bitmapSize!.height / ry;
  const left = Math.min(width, Math.max(0, Math.ceil(safe.x * rx) / rx));
  const right = Math.min(width, Math.max(left, Math.floor((safe.x + safe.width) * rx) / rx));
  const top = Math.min(height, Math.max(0, Math.ceil(safe.y * ry) / ry));
  const bottom = Math.min(height, Math.max(top, Math.floor((safe.y + safe.height) * ry) / ry));
  const clip = { x: left, y: top, width: right - left, height: bottom - top };
  const uncovered = [
    { x: 0, y: 0, width: left, height },
    { x: right, y: 0, width: width - right, height },
    { x: left, y: 0, width: right - left, height: top },
    { x: left, y: bottom, width: right - left, height: height - bottom }
  ].filter((rect) => rect.width > 0 && rect.height > 0);
  return { clip, uncovered };
}
