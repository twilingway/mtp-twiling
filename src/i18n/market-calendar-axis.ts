import type { MarketRow } from "../model/types.js";
import { calendarAxisDisplay } from "./calendar-axis.js";
import type { CalendarAxisDisplay } from "./calendar-axis.js";
import { intradayTimeframe } from "./format.js";
import type { DisplayPreferences } from "./preferences.js";

const exchangeName = (value: string | undefined) => value?.trim().toUpperCase() ?? "";
const moexExchange = (value: string) => /^MOEX(?:$|_)/.test(value);
const unspecifiedExchange = (value: string) =>
  !value || /^(?:REAL_EXCHANGE_)?(?:UNKNOWN|UNSPECIFIED)$/.test(value);

/** Use explicit instrument metadata, never currency or a ticker spelling, to identify a venue. */
function marketTimeZone(row: Partial<MarketRow> | undefined): string | undefined {
  if (
    row?.providerRef?.provider === "bybit" ||
    row?.providerRef?.provider === "okx" ||
    row?.type === "crypto" ||
    row?.assetClass === "crypto"
  )
    return "UTC";
  const exchange = exchangeName(row?.exchange);
  const realExchange = exchangeName(row?.realExchange);
  if (realExchange === "REAL_EXCHANGE_MOEX" || moexExchange(exchange)) return "Europe/Moscow";
  const classCode = exchangeName(row?.classCode);
  if (
    (classCode === "TQBR" || classCode === "TQTF") &&
    unspecifiedExchange(exchange) &&
    unspecifiedExchange(realExchange)
  )
    return "Europe/Moscow";
  return undefined;
}

/** Trading dates and crossed buckets belong to the market; clock text belongs to the viewer.
 * Loaded bars identify each day's first available candle without an assumed session opening.
 * This formatter does not turn the existing approximate future projection into a trading schedule.
 */
export function marketCalendarAxisDisplay(
  timeframe: string,
  preferences: DisplayPreferences,
  row?: Partial<MarketRow>
): CalendarAxisDisplay {
  const intraday = intradayTimeframe(timeframe);
  const user = calendarAxisDisplay(intraday ? timeframe : "1m", preferences);
  const marketZone = marketTimeZone(row);
  if (intraday && !marketZone) return user;
  const calendar = calendarAxisDisplay(
    timeframe,
    intraday && marketZone ? { ...preferences, timeZone: marketZone } : preferences
  );
  return { ...calendar, clock: (instant) => user.clock(instant) };
}
