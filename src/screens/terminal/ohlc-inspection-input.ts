import { useEffect, useMemo, useState } from "react";
import type { PointerEvent, RefObject } from "react";
import type { PixelPoint } from "../../model/types.js";
import { createOhlcInspection } from "../../model/ohlc-inspection.js";
import { ohlcHitTimestamp } from "../../model/ohlc-hit-test.js";
import { ohlcCandleIndex, ohlcDisplayMode } from "../../model/ohlc-legend.js";
import type { TerminalController } from "./controller.js";
import type { TerminalState } from "./state.js";
import { chartRangeZoomSession } from "./chart-range-zoom-input.js";
import { chartMeasurement } from "./chart-measurement-session.js";
import { publishWorkspaceCrosshair } from "./workspace-sync-controller.js";
import { createTouchInspectionContext, observeInspectionTouch } from "./chart-touch-inspection.js";
import { valueStripTarget } from "./chart-control-target.js";

type PlotPointer = PointerEvent<HTMLDivElement>;

export function useOhlcInspection(
  controller: TerminalController,
  state: TerminalState,
  pixel: (event: PlotPointer) => PixelPoint,
  ignored: string,
  body: RefObject<HTMLDivElement | null>,
  onTouchActivate: () => void
) {
  const { owner, activeTool, preferences } = state;
  const { chartSettings, engine, symbol, instrumentUid, timeframe } = preferences;
  const { chartType, bodyVisible, borderVisible, wickVisible } = chartSettings;
  const mode = ohlcDisplayMode(chartSettings);
  const hold = chartSettings?.ohlcOnHold === true;
  const zoom = chartRangeZoomSession(controller);
  const ruler = chartMeasurement(controller);
  const context = useMemo(createTouchInspectionContext, []);
  const touchPosition = useMemo(() => ({ point: null as PixelPoint | null }), []);
  const [selection, setSelection] = useState<{
    scope: object;
    timestamp: number | null;
  }>();
  const scope = useMemo(
    () => ({
      owner,
      engine,
      symbol,
      instrumentUid,
      timeframe,
      chartType,
      bodyVisible,
      borderVisible,
      wickVisible,
      mode,
      hold,
      blocked: Boolean(
        state.dialog ||
        state.contextMenu ||
        state.activeTool ||
        state.profileTransition ||
        state.importingBackup ||
        state.importRecoveryRequired
      )
    }),
    [
      owner,
      engine,
      symbol,
      instrumentUid,
      timeframe,
      chartType,
      bodyVisible,
      borderVisible,
      wickVisible,
      mode,
      hold,
      state.dialog,
      state.contextMenu,
      state.activeTool,
      state.profileTransition,
      state.importingBackup,
      state.importRecoveryRequired
    ]
  );
  const native = useMemo(() => ({ scope, discard: () => {} }), [scope]);
  const inspection = useMemo(() => {
    let linked = false;
    let timestamp: number | null = null;
    let frame = 0;
    const paint = (next: number | null) => {
      if (!linked) return;
      const current = controller.getSnapshot();
      const chart = controller.chart;
      const point = touchPosition.point;
      const quote = point && chart?.pixelToPoint(point.x, point.y);
      const plot = chart?.plotSize();
      const inside =
        point &&
        plot &&
        quote &&
        Number.isFinite(quote.timestamp) &&
        Number.isFinite(quote.value) &&
        point.x >= 0 &&
        point.y >= 0 &&
        point.x <= plot.width &&
        point.y <= plot.height;
      const bar =
        next === null || !inside
          ? null
          : (current.candles[ohlcCandleIndex(current.candles, next)] ?? null);
      if (next === null || !inside) {
        chart?.setInspectionCrosshair?.(null);
        chart?.setLinkedCrosshair?.(null);
      } else if (bar) chart?.setLinkedCrosshair?.(next, quote.value);
      else chart?.setInspectionCrosshair?.(point);
      controller.setCrosshair(bar);
      publishWorkspaceCrosshair(controller, bar?.timestamp ?? null);
    };
    const input = createOhlcInspection(
      scope.hold,
      (next) => {
        timestamp = next;
        paint(next);
        if (next === null && !input.active()) linked = false;
        const selected =
          next !== null && ohlcCandleIndex(controller.getSnapshot().candles, next) >= 0
            ? next
            : null;
        setSelection((current) =>
          current?.scope === scope && current.timestamp === selected
            ? current
            : { scope, timestamp: selected }
        );
      },
      (run, delay) => {
        const timer = window.setTimeout(run, delay);
        return () => window.clearTimeout(timer);
      },
      (next) => {
        linked = true;
        onTouchActivate();
        paint(next);
      }
    );
    return {
      ...input,
      repaint: () => paint(timestamp),
      handoff: () => {
        input.clear();
        paint(null);
        linked = false;
      },
      afterRelease() {
        window.cancelAnimationFrame(frame);
        if (timestamp === null) {
          paint(null);
          linked = false;
          return;
        }
        frame = window.requestAnimationFrame(() => {
          frame = 0;
          paint(timestamp);
        });
      },
      clear: () => {
        native.discard();
        window.cancelAnimationFrame(frame);
        input.clear();
        paint(null);
        linked = false;
      }
    };
  }, [scope, controller, onTouchActivate, touchPosition, native]);
  useEffect(() => {
    const releaseTouch = body.current
      ? observeInspectionTouch(
          body.current,
          inspection.active,
          inspection.clear,
          inspection.touchPress,
          valueStripTarget
        )
      : () => {};
    native.discard = "discard" in releaseTouch ? (releaseTouch.discard as () => void) : () => {};
    const unsubscribeZoom = zoom.subscribe(() => {
      if (zoom.isArmed()) inspection.clear();
    });
    const unsubscribeRuler = ruler.subscribe(() => {
      if (ruler.isActive()) inspection.clear();
    });
    window.addEventListener("blur", inspection.clear);
    return () => {
      unsubscribeZoom();
      unsubscribeRuler();
      releaseTouch();
      window.removeEventListener("blur", inspection.clear);
      inspection.clear();
    };
  }, [inspection, mode, ruler, zoom, body, native]);
  useEffect(() => {
    if (activeTool) inspection.clear();
  }, [inspection, activeTool]);

  const enabled = (event: PlotPointer) =>
    (mode === "candle" || event.pointerType === "touch") &&
    !scope.blocked &&
    !zoom.isArmed() &&
    !event.defaultPrevented &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.metaKey &&
    !(
      event.target instanceof Element &&
      event.target.closest(`${ignored},button,input,select,textarea,a`)
    );
  const sample = (point: PixelPoint, touch: boolean) => {
    const current = controller.getSnapshot();
    const chart = controller.chart;
    if (
      !chart ||
      chart.retired ||
      current.activeTool ||
      current.importingBackup ||
      current.importRecoveryRequired ||
      current.profileTransition ||
      current.historyViewReady === false
    )
      return null;
    const quote = chart.pixelToPoint(point.x, point.y);
    const plot = chart.plotSize();
    if (touch) {
      return quote &&
        Number.isFinite(quote.timestamp) &&
        Number.isFinite(quote.value) &&
        point.x >= 0 &&
        point.y >= 0 &&
        point.x <= plot.width &&
        point.y <= plot.height
        ? quote.timestamp
        : null;
    }
    return quote
      ? ohlcHitTimestamp(
          current.candles,
          point,
          quote,
          (tick) => chart.pointToPixel(tick),
          current.preferences.chartSettings,
          current.preferences.engine,
          touch
        )
      : null;
  };
  const touch = (event: PlotPointer) => event.pointerType !== "mouse";
  return {
    timestamp:
      mode === "candle" && !activeTool && selection?.scope === scope ? selection.timestamp : null,
    clear: inspection.clear,
    leave: inspection.leave,
    touchPress: inspection.touchPress,
    active: inspection.active,
    owns: inspection.owns,
    suppressContext: context.suppress,
    keyboardMenu: context.keyboard,
    track(event: PlotPointer) {
      context.down(event);
      if (!event.isPrimary && event.pointerType === "touch") inspection.handoff();
    },
    down(event: PlotPointer, blocked: boolean) {
      if (!event.isPrimary && event.pointerType === "touch") {
        inspection.handoff();
        return;
      }
      if (!event.isPrimary || blocked || !enabled(event)) {
        inspection.clear();
        return;
      }
      if (event.button !== 0) return;
      const point = pixel(event);
      const isTouch = touch(event);
      if (isTouch) touchPosition.point = point;
      inspection.down(
        { id: event.pointerId, point, touch: isTouch, startedAt: event.timeStamp },
        sample(point, isTouch)
      );
    },
    move(event: PlotPointer, blocked: boolean) {
      if (blocked || !enabled(event)) {
        if (blocked && enabled(event) && !inspection.active()) inspection.handoff();
        else inspection.clear();
        return;
      }
      const point = pixel(event);
      const isTouch = touch(event);
      if (isTouch) touchPosition.point = point;
      if (inspection.hasPress(event.pointerId))
        inspection.move(event.pointerId, point, () => sample(point, isTouch));
      else if (!isTouch && event.buttons === 0) inspection.hover(sample(point, false));
      if (inspection.active()) inspection.repaint();
    },
    up(event: PlotPointer, blocked: boolean) {
      context.up(event);
      if (!inspection.hasPress(event.pointerId)) return;
      if (blocked || !enabled(event)) {
        inspection.clear();
        return;
      }
      const point = pixel(event);
      if (touch(event)) touchPosition.point = point;
      const owned = inspection.owns(event.pointerId);
      const next = sample(point, touch(event));
      const selected =
        next !== null && ohlcCandleIndex(controller.getSnapshot().candles, next) >= 0 ? next : null;
      inspection.up(event.pointerId, point, selected, event.timeStamp);
      if (owned) inspection.afterRelease();
    },
    cancel(event: PlotPointer) {
      context.up(event);
      if (inspection.hasPress(event.pointerId)) inspection.clear();
      if (!inspection.active()) inspection.repaint();
    }
  };
}
