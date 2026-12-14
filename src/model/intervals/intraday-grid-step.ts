const minuteSteps = [1, 2, 3, 5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 720, 1440];
const daySteps = [2, 3, 5, 7, 10, 14, 20, 30, 60, 90, 180, 365];

/** A zoom band has one nice duration, used as a logical stride from each market day's first bar. */
export function intradayGridStep(
  intervalMs: number,
  spacing: number,
  fontSize: number
): { minutes: number; bars: number } {
  const nativeMinutes = intervalMs / 60_000;
  const target = Math.min(
    Number.MAX_SAFE_INTEGER,
    Math.max(nativeMinutes, (80 * Math.max(1, fontSize / 11) * nativeMinutes) / spacing)
  );
  // The chosen duration contains whole native bars: 15m candles cannot make an equal 20m
  // lattice, and 4h candles cannot make an equal 6h lattice on a continuous session.
  const fits = (step: number) =>
    step >= target - Math.max(1, target) * 1e-10 && step % nativeMinutes === 0;
  const minutes =
    minuteSteps.find(fits) ??
    (daySteps.find((step) => step * 1440 >= target) ?? Math.ceil(target / (365 * 1440)) * 365) *
      1440;
  return { minutes, bars: Math.max(1, Math.ceil(minutes / nativeMinutes)) };
}
