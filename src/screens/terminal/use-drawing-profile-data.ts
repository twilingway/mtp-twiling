import { useEffect, useRef } from "react";
import {
  drawingProfileRequest,
  loadDrawingProfileData
} from "../../services/drawing-profile-data.js";
import type { DrawingProfileHistory } from "../../services/drawing-profile-data.js";
import type { MarketRow } from "../../model/types.js";
import type { TerminalController } from "./controller.js";
import type { TerminalState } from "./state.js";
import { marketAvailable } from "./market-readiness.js";
import { visibleDrawings } from "./visible-drawings.js";
import {
  clearDrawingProfileData,
  drawingProfileScope,
  publishDrawingProfileData
} from "./drawing-profile-store.js";

interface Cached {
  session: ReturnType<TerminalController["sessionKey"]>;
  value: DrawingProfileHistory;
  at: number;
}
const REFRESH_MS = 60_000;
const CACHE_LIMIT = 6;

export function useDrawingProfileData(
  controller: TerminalController,
  state: TerminalState,
  row: MarketRow | undefined
): void {
  const cache = useRef(new Map<string, Cached>());
  const session = controller.sessionKey();
  const scope = drawingProfileScope(controller);
  const uid = row?.uid;
  const symbol = row?.symbol;
  const drawings = [...visibleDrawings(state), ...(state.preview ? [state.preview] : [])];
  const request = drawingProfileRequest(
    drawings,
    state.candles,
    state.preferences.timeframe,
    Math.floor(Date.now() / REFRESH_MS) * REFRESH_MS
  );
  // The key changes for geometry/range edits, never for hover, price ticks, or pan.
  const requestKey = request ? JSON.stringify(request) : null;
  const enabled =
    marketAvailable(state) &&
    !state.profileTransition &&
    !state.importingBackup &&
    !state.importRecoveryRequired &&
    state.historyViewReady !== false;

  useEffect(() => {
    if (!enabled || !session || !uid || !symbol || !requestKey) {
      clearDrawingProfileData(controller);
      return;
    }
    const range = JSON.parse(requestKey) as NonNullable<ReturnType<typeof drawingProfileRequest>>;
    const key = `${scope}:${uid}:${requestKey}`;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const live = () =>
      !abort.signal.aborted &&
      controller.sessionKey() === session &&
      drawingProfileScope(controller) === scope;
    const publish = (value: DrawingProfileHistory) => {
      if (!live()) return;
      publishDrawingProfileData(controller, scope, session, {
        profileCandles: value.candles,
        profileTimeframe: value.timeframe,
        profileIntervalMs: value.intervalMs,
        profileStatus: value.status
      });
    };
    const existing = cache.current.get(key);
    if (existing?.session === session) publish(existing.value);
    else publishDrawingProfileData(controller, scope, session, { profileStatus: "loading" });
    const update = async () => {
      const recent = cache.current.get(key);
      if (recent?.session === session && Date.now() - recent.at < REFRESH_MS) {
        publish(recent.value);
        return;
      }
      const value = await loadDrawingProfileData(session, symbol, uid, range, abort.signal);
      if (!live()) return;
      cache.current.delete(key);
      cache.current.set(key, { session, value, at: Date.now() });
      while (cache.current.size > CACHE_LIMIT)
        cache.current.delete(cache.current.keys().next().value!);
      publish(value);
    };
    const run = () => {
      void update()
        .catch(() => {
          if (live())
            publishDrawingProfileData(controller, scope, session, { profileStatus: "unavailable" });
        })
        .finally(() => {
          if (live() && range.to >= Date.now() - REFRESH_MS) timer = setTimeout(run, REFRESH_MS);
        });
    };
    // Debounce drag previews; one in-flight request per chart, aborted on context changes.
    timer = setTimeout(run, 250);
    return () => {
      abort.abort();
      clearTimeout(timer);
      clearDrawingProfileData(controller);
    };
  }, [controller, enabled, requestKey, scope, session, symbol, uid]);
}
