import type { DrawingControlEditInput } from "./drawing-control-types.js";
import { channelConstruction, finiteChannelPixel } from "./drawing-channel-construction.js";
import type { DrawingPoint } from "./types.js";

type Construction = NonNullable<ReturnType<typeof channelConstruction>>;
type Triple = [DrawingPoint, DrawingPoint, DrawingPoint];
interface Sample {
  delta: number;
  residual: number;
  points: Triple;
}
const continuousTolerance = 1e-3;

/** Solve only a price delta. Every trial is derived from the gesture's original anchors. */
export function editChannelMidpoint(
  input: DrawingControlEditInput,
  model: Construction,
  index: 0 | 1,
  pointer: DrawingPoint
): Triple | null {
  const tolerance = input.pixelTolerance ?? continuousTolerance;
  if (!Number.isFinite(tolerance) || tolerance < 0) return null;
  // Only an explicit backend policy permits accepting a quantized projection plateau.
  const quantized = tolerance > continuousTolerance;
  const [a, b, c] = input.original.points as Triple;
  const [one, two, upper] = model.corners;
  if (Math.abs(two.x - one.x) <= 1e-10) return [a, b, c];
  const pixel = input.projection.pointToPixel(pointer);
  if (!finiteChannelPixel(pixel)) return null;
  const project = (point: DrawingPoint) => input.projection.pointToPixel(point);
  const tracked: { best: Sample | null } = { best: null };
  const accepted = () =>
    tracked.best && Math.abs(tracked.best.residual) <= tolerance ? tracked.best.points : null;
  const converged = (sample: Sample) =>
    Math.abs(sample.residual) <= (quantized ? 1e-10 : tolerance);
  const evaluate = (delta: number): Sample | null => {
    if (!Number.isFinite(delta)) return null;
    const points: Triple =
      index === 0
        ? [{ ...a }, { ...b }, { ...c, value: c.value + delta }]
        : [{ ...a, value: a.value + delta }, { ...b, value: b.value + delta }, { ...c }];
    if (!points.every((point) => Number.isFinite(point.value))) return null;
    const next = channelConstruction({ ...input.original, points }, project, input.market);
    if (!next) return null;
    const left = next.pixels[index === 0 ? 2 : 0];
    const right = next.pixels[index === 0 ? 3 : 1];
    if (Math.abs(right.x - left.x) <= 1e-10) return null;
    const y = left.y + ((right.y - left.y) * (pixel.x - left.x)) / (right.x - left.x);
    const residual = y - pixel.y;
    if (!Number.isFinite(residual)) return null;
    const sample = { delta, residual, points };
    const best = tracked.best;
    if (
      !best ||
      Math.abs(residual) < Math.abs(best.residual) ||
      (Math.abs(residual) === Math.abs(best.residual) && Math.abs(delta) < Math.abs(best.delta))
    )
      tracked.best = sample;
    return sample;
  };
  const initial = evaluate(0);
  if (!initial) return null;
  if (Math.abs(initial.residual) <= 1e-10) return [a, b, c];
  if (quantized) {
    const left = model.pixels[index === 0 ? 2 : 0],
      right = model.pixels[index === 0 ? 3 : 1];
    const raw = input.currentPixel;
    const rawY = left.y + ((right.y - left.y) * (raw.x - left.x)) / (right.x - left.x);
    // Returning to the original stroke is unchanged even if the SDK's inverse→project
    // round-trip rounds that same half-pixel position to an adjacent integer.
    if (
      Math.abs(rawY - raw.y) <= 1e-10 &&
      Math.abs(pixel.y - raw.y) <= tolerance &&
      Math.abs(pixel.x - raw.x) <= tolerance
    )
      return [a, b, c];
  }
  const at = model.domain.toDomain(pointer);
  const baseline = one.y + ((two.y - one.y) * (at.x - one.x)) / (two.x - one.x);
  // This is the exact source delta on linear scales; nonlinear projections refine it below.
  const hint = pointer.value - baseline - (index === 0 ? upper.y - one.y : 0);
  const hinted = evaluate(hint);
  if (hinted && converged(hinted)) return accepted();
  const oppositeSigns = (first: Sample, second: Sample) =>
    Math.sign(first.residual) !== Math.sign(second.residual);
  let bracket: [Sample, Sample] | null =
    hinted && oppositeSigns(initial, hinted) ? [initial, hinted] : null;
  let lower = initial,
    upperSample = initial;
  let invalidLower: number | null = null,
    invalidUpper: number | null = null;
  let step = Math.max(
    Math.abs(hint),
    Math.max(Math.abs(a.value), Math.abs(b.value), Math.abs(c.value), Math.abs(pointer.value), 1) /
      16
  );
  // Expand in both directions. An invalid projection becomes a boundary approached from
  // the last valid trial, so positive-only/log scales can still find a nearby valid root.
  for (let iteration = 0; !bracket && iteration < 32; iteration++) {
    for (const direction of [-1, 1] as const) {
      const previous: Sample = direction < 0 ? lower : upperSample;
      const boundary: number | null = direction < 0 ? invalidLower : invalidUpper;
      const delta: number =
        boundary === null ? previous.delta + direction * step : (previous.delta + boundary) / 2;
      const sample = evaluate(delta);
      if (!sample) {
        if (direction < 0) invalidLower = delta;
        else invalidUpper = delta;
        continue;
      }
      if (converged(sample)) return accepted();
      if (oppositeSigns(initial, sample)) {
        bracket = [initial, sample];
        break;
      }
      if (direction < 0) lower = sample;
      else upperSample = sample;
    }
    step *= 2;
  }
  if (!bracket) return accepted();
  let [from, to] = bracket;
  for (let iteration = 0; iteration < 48; iteration++) {
    const sample = evaluate((from.delta + to.delta) / 2);
    if (!sample) return null;
    if (converged(sample)) return accepted();
    if (oppositeSigns(from, sample)) to = sample;
    else from = sample;
  }
  return accepted();
}
