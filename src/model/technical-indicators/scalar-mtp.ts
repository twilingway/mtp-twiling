import { assertSeries, finiteOrNull } from "./primitives.js";
import type { NumericSeries, NumericValue, TechnicalHistoryRequirement } from "./types.js";

export type ScalarMtpPreset = "mtp160" | "mtp440" | "mtp640" | "mtpAll";
// Exact original Pine period groups; kept data-only to avoid importing the legacy canvas model.
export const SCALAR_MTP_GROUPS = Object.freeze({
  mtp160: Object.freeze([
    4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 38, 40, 42, 44, 46, 49, 52, 55,
    58, 61, 64, 67, 70, 73, 76, 79, 82, 85, 88, 91, 94, 97, 100, 103, 106, 109, 112, 115, 118, 121,
    124, 127, 130, 133, 136, 139, 142, 145, 148, 151, 154, 157, 160
  ]),
  mtp440: Object.freeze([
    164, 168, 172, 176, 180, 184, 188, 192, 196, 200, 204, 208, 212, 216, 220, 224, 228, 232, 236,
    240, 244, 248, 252, 256, 260, 265, 270, 275, 280, 285, 290, 295, 300, 305, 310, 315, 320, 325,
    330, 335, 340, 345, 350, 355, 360, 365, 370, 375, 380, 385, 390, 395, 400, 405, 410, 415, 420,
    425, 430, 435, 440
  ]),
  mtp640: Object.freeze([
    446, 452, 458, 464, 470, 476, 482, 488, 494, 500, 507, 514, 521, 528, 535, 542, 549, 556, 563,
    570, 577, 584, 591, 598, 605, 612, 619, 626, 633, 640
  ])
});
export const SCALAR_MTP_PERIODS: readonly number[] = Object.freeze(
  Object.values(SCALAR_MTP_GROUPS).flat()
);
export function scalarMtpPeriods(preset: ScalarMtpPreset): readonly number[] {
  return preset === "mtpAll" ? SCALAR_MTP_PERIODS : SCALAR_MTP_GROUPS[preset];
}
export function scalarMtpHistory(preset: ScalarMtpPreset): {
  warmupBars: number;
  historyRequirement: TechnicalHistoryRequirement;
} {
  const periods = scalarMtpPeriods(preset);
  return {
    warmupBars: periods[0]!,
    historyRequirement: {
      kind: "finite",
      lookbackBars: periods.at(-1)!,
      seedPolicy: "window",
      convergence: "exact-after-lookback"
    }
  };
}

/** Fixed candle-position windows: a null anywhere in the window keeps the output unavailable. */
export function scalarMtp(
  source: NumericSeries,
  preset: ScalarMtpPreset
): Readonly<Record<string, NumericSeries>> {
  assertSeries(source);
  const active = new Set(scalarMtpPeriods(preset));
  if (!active.size) throw new RangeError("Invalid MTP preset");
  const sums = new Float64Array(source.length + 1);
  const missing = new Uint32Array(source.length + 1);
  // A fixed origin improves cancellation when the source has a large common offset.
  const origin = source.find((value) => value !== null) ?? 0;
  for (let index = 0; index < source.length; index++) {
    const value = source[index]!;
    sums[index + 1] = sums[index]! + (value === null ? 0 : value - origin);
    missing[index + 1] = missing[index]! + Number(value === null);
  }
  const empty = Object.freeze(Array<null>(source.length).fill(null));
  return Object.fromEntries(
    SCALAR_MTP_PERIODS.map((period): [string, NumericSeries] => {
      if (!active.has(period)) return [`sma-${period}`, empty];
      const values: NumericValue[] = Array<NumericValue>(source.length).fill(null);
      for (let end = period; end <= source.length; end++) {
        const start = end - period;
        if (missing[end] === missing[start]) {
          const value = finiteOrNull(origin + (sums[end]! - sums[start]!) / period);
          values[end - 1] = value ?? scaledWindowMean(source, start, end);
        }
      }
      return [`sma-${period}`, values];
    })
  );
}

/** Exceptional finite inputs can overflow a prefix; calculate just that window at bounded scale. */
function scaledWindowMean(source: NumericSeries, start: number, end: number): NumericValue {
  let scale = 0;
  for (let index = start; index < end; index++) scale = Math.max(scale, Math.abs(source[index]!));
  if (scale === 0) return 0;
  let normalized = 0;
  for (let index = start; index < end; index++)
    normalized += source[index]! / scale / (end - start);
  return finiteOrNull(Math.max(-1, Math.min(1, normalized)) * scale);
}
