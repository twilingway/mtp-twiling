import { historyRequestWindow } from "../../model/intervals/calendar.js";
import type { Candle, MarketRow, Timeframe } from "../../model/types.js";
import type { MarketClient } from "../../services/market-client.js";
import { registerHistoryTailTarget } from "./history-tail-reconciler.js";

export interface WorkspaceHistoryRoute {
  readonly owner: string;
  readonly row: MarketRow & { uid: string };
  readonly market: MarketClient;
  readonly timeframe: Timeframe;
  readonly rangeDays: number;
}

/** A tail merge owns candles only; the panel keeps its feed, camera and history cursor. */
export function registerWorkspaceHistoryTail(
  route: WorkspaceHistoryRoute,
  current: () => boolean,
  snapshot: () => { loading: boolean; candles: Candle[] },
  replace: (candles: Candle[]) => void
) {
  return registerHistoryTailTarget({
    client: route.market,
    owner: route.owner,
    uid: route.row.uid,
    symbol: route.row.symbol,
    timeframe: route.timeframe,
    ...(route.row.providerRef ? { providerRef: { ...route.row.providerRef } } : {}),
    current,
    ready: () => current() && !snapshot().loading,
    readCandles: () => snapshot().candles,
    rangeFloor: (now) =>
      historyRequestWindow(
        { from: Math.max(0, now - route.rangeDays * 86_400_000), to: now },
        route.timeframe
      ).from,
    replaceCandles: (candles) => {
      if (current()) replace(candles);
    }
  });
}

export function workspaceKnownRows(
  current: MarketRow[],
  latest: MarketRow[],
  selected?: MarketRow & { uid: string }
): MarketRow[] {
  if (current.length !== latest.length) return latest;
  const same = current.every((row, index) => {
    const next = latest[index]!;
    return selected && row.uid === selected.uid
      ? row === next
      : row.uid === next.uid &&
          row.symbol === next.symbol &&
          row.ticker === next.ticker &&
          row.name === next.name &&
          row.classCode === next.classCode;
  });
  return same ? current : latest;
}
