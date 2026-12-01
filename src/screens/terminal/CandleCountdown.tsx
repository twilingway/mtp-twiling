import { t } from "../../i18n/messages.js";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { candleCloseAt, formatCountdown, publicCandleCloseAt } from "../../model/candle-clock.js";
import { selectedMarketRow } from "../../model/selected-instrument.js";
import type { TradingCalendarDay } from "../../model/candle-clock.js";
import { useTerminal } from "./context.js";
import { viewKey } from "./controller-bridge.js";
import { marketAvailable } from "./market-readiness.js";

const browserOnline = () => navigator.onLine;
const serverOnline = () => false;
function watchOnline(update: () => void): () => void {
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  return () => {
    window.removeEventListener("online", update);
    window.removeEventListener("offline", update);
  };
}

export function CandleCountdown({ drawingProjection }: { drawingProjection: EventTarget }) {
  const { controller, state } = useTerminal();
  const [now, setNow] = useState(Date.now);
  const [retry, setRetry] = useState(0);
  const online = useSyncExternalStore(watchOnline, browserOnline, serverOnline);
  const [calendar, setCalendar] = useState<{
    key: string;
    days: readonly TradingCalendarDay[];
  } | null>(null);
  const { owner, preferences } = state;
  const { timeframe, chartSettings } = preferences;
  const chartKey = viewKey(preferences);
  const row = selectedMarketRow(state.rows, preferences);
  const uid = row?.uid;
  const publicSource = !!row?.providerRef;
  const bar = state.candles.at(-1);
  const timestamp = bar?.timestamp;
  const enabled =
    !!uid &&
    chartSettings.showCandleCountdown !== false &&
    !state.profileTransition &&
    !state.importingBackup &&
    !state.importRecoveryRequired;
  const bankActive =
    enabled && !publicSource && state.authenticated && state.status === "connected";
  const publicActive = enabled && publicSource && marketAvailable(state) && online;
  const active = (bankActive || publicActive) && timestamp !== undefined;
  const day = Math.floor(now / 86400000);
  const key = JSON.stringify([owner, uid, timeframe, timestamp, day]);
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(publicSource ? Date.now() : controller.marketNow());
    const id = setInterval(tick, 1000);
    tick();
    return () => clearInterval(id);
  }, [controller, active, publicSource]);
  useEffect(() => {
    if (!bankActive || !uid || timestamp === undefined) return;
    const abort = new AbortController();
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const requestedAt = controller.marketNow();
    void controller
      .loadCandleCalendar(uid, timestamp, timeframe, requestedAt, abort.signal)
      .then((days) => {
        if (!abort.signal.aborted) {
          setCalendar({ key, days });
          retryTimer = setTimeout(
            () => setRetry((value) => value + 1),
            days.length ? 300000 : 60000
          );
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          setCalendar(null);
          retryTimer = setTimeout(() => setRetry((value) => value + 1), 60000);
        }
      });
    return () => {
      abort.abort();
      clearTimeout(retryTimer);
    };
  }, [controller, bankActive, uid, timestamp, timeframe, key, retry]);
  const closesAt =
    publicActive && bar
      ? publicCandleCloseAt(bar, timeframe, now)
      : bankActive && timestamp !== undefined && calendar?.key === key
        ? candleCloseAt(timestamp, timeframe, now, calendar.days)
        : null;
  const countdown = closesAt ? formatCountdown(closesAt - now).replace("д", t("д")) : null;
  useLayoutEffect(() => {
    let attached: typeof controller.chart = null;
    const update = () => {
      const chart = controller.chart;
      if (!chart || chart.retired || attached === chart) return;
      const source = chart.source;
      if (source && (source.owner !== owner || source.uid !== uid || source.viewKey !== chartKey))
        return;
      attached = chart;
      chart.setCandleCountdown?.(
        timestamp !== undefined && countdown ? { timestamp, text: countdown } : null
      );
    };
    drawingProjection.addEventListener("change", update);
    update();
    return () => drawingProjection.removeEventListener("change", update);
  }, [
    controller,
    drawingProjection,
    owner,
    uid,
    chartKey,
    timestamp,
    countdown,
    state.chartRevision
  ]);
  useEffect(() => () => controller.chart?.setCandleCountdown?.(null), [controller]);
  if (!closesAt || !countdown) return null;
  return (
    <time
      className="candle-countdown"
      role="timer"
      aria-live="off"
      aria-label={t("До закрытия свечи: ") + countdown}
      dateTime={new Date(closesAt).toISOString()}
    >
      {countdown}
    </time>
  );
}
