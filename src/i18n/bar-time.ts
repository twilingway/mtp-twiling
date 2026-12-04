import { intradayTimeframe } from "./format.js";
import { intlCache } from "./intl-cache.js";
import { displayPreferences, intlLocale } from "./preferences.js";
import type { DisplayPreferences } from "./preferences.js";
import { resolveTimeZone, timeZoneOffset } from "./timezones.js";

const dateFormatter = intlCache<Intl.DateTimeFormat>();
const timeFormatter = intlCache<Intl.DateTimeFormat>();

export interface BarTimeLabel {
  date: string;
  time: string | null;
  timeZone: string | null;
}

/** Bar timestamps are milliseconds; calendar bars preserve the exchange trading date. */
export function formatBarTime(
  timestamp: number,
  timeframe: string,
  preferences: DisplayPreferences
): BarTimeLabel {
  if (!Number.isFinite(timestamp) || Math.abs(timestamp) > 8.64e15)
    return { date: "—", time: null, timeZone: null };
  const display = displayPreferences(preferences);
  const locale = intlLocale(display.locale);
  const intraday = intradayTimeframe(timeframe);
  const timeZone = intraday ? resolveTimeZone(display.timeZone) : "UTC";
  const key = `${locale}:${timeZone}`;
  const date = dateFormatter(
    key,
    () =>
      new Intl.DateTimeFormat(locale, {
        timeZone,
        day: "2-digit",
        month: "2-digit",
        year: "numeric"
      })
  ).format(timestamp);
  if (!intraday) return { date, time: null, timeZone: null };
  const time = timeFormatter(
    key,
    () =>
      new Intl.DateTimeFormat(locale, {
        timeZone,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23"
      })
  ).format(timestamp);
  return { date, time, timeZone: timeZoneOffset(timeZone, timestamp) };
}
