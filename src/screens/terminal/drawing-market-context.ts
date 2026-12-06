import type { DrawingDataContext } from "../../model/drawing-study-geometry.js";
import { TIMEFRAMES } from "../../model/market-model.js";
import { selectedMarketRow } from "../../model/selected-instrument.js";
import { chartPriceFormat, nativePriceStep } from "../../charts/price-format.js";
import { readDrawingProfileData } from "./drawing-profile-store.js";
import { formatChartDate } from "../../i18n/format.js";
import type { TerminalController } from "./controller.js";
import type { DrawingSpace } from "../../charts/adapter.js";

/** Read the controller synchronously: adapter setData/updateBar can paint before React renders. */
export function drawingMarketContext(
  controller: TerminalController,
  space?: DrawingSpace
): DrawingDataContext {
  const state = controller.getSnapshot();
  const row = selectedMarketRow(state.rows, state.preferences);
  const precision = chartPriceFormat(row ?? { symbol: "", step: null }).precision;
  if (space?.binding)
    return {
      timeframe: state.preferences.timeframe,
      intervalMs: TIMEFRAMES[state.preferences.timeframe].ms,
      priceStep: null,
      formatPrice: (value) => value.toFixed(Math.max(0, Math.min(20, space.precision)))
    };
  return {
    candles: state.candles,
    timeframe: state.preferences.timeframe,
    intervalMs: TIMEFRAMES[state.preferences.timeframe].ms,
    priceStep: row ? nativePriceStep(row) : null,
    historyComplete: state.workspaceHistoryComplete === true,
    formatPrice: (value) => value.toFixed(precision),
    formatTime: (timestamp) =>
      Math.abs(timestamp) <= 8.64e15
        ? formatChartDate(timestamp, state.preferences.timeframe)
        : String(timestamp),
    ...readDrawingProfileData(controller)
  };
}
