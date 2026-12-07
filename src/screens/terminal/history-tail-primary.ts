import type { HistoryBridge } from "./controller-bridge.js";
import { selectedMarketRow } from "../../model/selected-instrument.js";
import { historyFirstDate } from "../../model/history-view-range.js";
import { historyRequestWindow } from "../../model/intervals/calendar.js";
import { registerHistoryTailTarget } from "./history-tail-reconciler.js";

/** Primary history changes its generation on full load/clear, independently of chart rendering. */
export function registerPrimaryHistoryTail(
  bridge: HistoryBridge,
  generationCurrent: () => boolean
) {
  const state = bridge.getState(),
    client = bridge.getClient();
  const row = selectedMarketRow(state.rows, state.preferences);
  if (!client || !row?.uid) return undefined;
  const owner = state.owner,
    { symbol, timeframe, rangeDays } = state.preferences;
  const current = () => {
    const next = bridge.getState();
    return (
      generationCurrent() &&
      bridge.isAlive() &&
      !client.closed &&
      !client.cachePaused &&
      bridge.getClient() === client &&
      next.owner === owner &&
      !next.profileTransition &&
      !next.importingBackup &&
      !next.importRecoveryRequired &&
      next.preferences.symbol === symbol &&
      next.preferences.timeframe === timeframe &&
      next.preferences.rangeDays === rangeDays &&
      selectedMarketRow(next.rows, next.preferences)?.uid === row.uid
    );
  };
  return registerHistoryTailTarget({
    client,
    owner,
    uid: row.uid,
    symbol,
    timeframe,
    ...(row.providerRef ? { providerRef: { ...row.providerRef } } : {}),
    current,
    ready: () => current() && !bridge.getState().loading,
    readCandles: () => bridge.getState().candles,
    rangeFloor: (now) =>
      Math.max(
        historyFirstDate(row, timeframe) ?? 0,
        historyRequestWindow(
          { from: Math.max(0, now - rangeDays * 86_400_000), to: now },
          timeframe
        ).from
      ),
    replaceCandles: (candles) => {
      if (current()) bridge.update({ candles });
    }
  });
}
