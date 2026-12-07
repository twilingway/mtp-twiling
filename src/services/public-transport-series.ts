import { nativeInterval } from "./providers/bybit/market.js";
import { okxNativeInterval } from "./providers/okx/market.js";
import { providerSeriesId } from "../model/market-provider.js";
import type { MarketProviderRef } from "../model/market-provider.js";
import type { MarketRow, Timeframe } from "../model/types.js";
import type { BybitStream } from "./providers/bybit/websocket.js";

export type PublicStream = Pick<BybitStream, "setSubscriptions" | "start" | "dispose"> &
  Partial<Pick<BybitStream, "wake">>;

export type PublicSeries = { uid: string; ref: MarketProviderRef; timeframe: Timeframe };

export function candleSeries(row: MarketRow, timeframe: Timeframe): PublicSeries {
  const ref = row.providerRef;
  if (!ref || !row.uid || providerSeriesId(ref) !== row.uid)
    throw new Error("Источник криптокотировок недоступен.");
  (ref.provider === "okx" ? okxNativeInterval : nativeInterval)(timeframe);
  return { uid: row.uid, ref, timeframe };
}
