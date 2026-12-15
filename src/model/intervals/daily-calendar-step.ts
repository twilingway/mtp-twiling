const monthSteps = [1, 3, 6, 12, 24, 60, 120];

/** Use one calendar period for the entire D1 zoom band, independent of history and viewport. */
export function dailyCalendarStep(spacing: number, fontSize = 11): number {
  if (!Number.isFinite(spacing) || spacing <= 0 || !Number.isFinite(fontSize) || fontSize <= 0)
    throw new RangeError("Calendar spacing and font size must be positive finite numbers.");
  // Twenty daily bars per month conservatively covers exchange calendars without inspecting data.
  const target = Math.min(Number.MAX_SAFE_INTEGER, (fontSize / spacing) * (80 / (11 * 20)));
  const fits = (months: number) => months >= target - Math.max(1, target) * 1e-10;
  for (const months of monthSteps) if (fits(months)) return months;
  const decade = 10 ** Math.floor(Math.log10(target / 12));
  return [1, 2, 5, 10].map((multiple) => multiple * decade * 12).find(fits)!;
}
