import { marketAvailable } from "./market-readiness.js";
import { useEffect, useMemo, useRef } from "react";
import type { RefObject } from "react";
import type { Candle, ChartView, Drawing } from "../../model/types.js";
import { selectedMarketRow } from "../../model/selected-instrument.js";
import { resolveNativeChartType } from "../../model/native-chart-type.js";
import type {
  ChartAdapter,
  ChartOptions,
  TechnicalSupplementalInputs
} from "../../charts/adapter.js";
import { drawingLayer, paintDrawings } from "../../model/drawing-model.js";
import { loadChartView, saveAdapterView, saveChartView } from "../../services/chart-camera.js";
import { loadWorkspaceView, saveWorkspaceView } from "../../services/workspace-camera.js";
import { useTerminal } from "./context.js";
import { viewKey } from "./controller-bridge.js";
import { drawingToolbarSettings } from "../../model/drawing-toolbar.js";
import { chartRenderConfigFromKey, chartRenderConfigKey } from "../../charts/render-config.js";
import { lastPriceLabelColors } from "../../model/last-price-style.js";
import type { TerminalState } from "./state.js";
import { persistIndicatorPaneLayout } from "./indicator-preferences.js";
import { cameraCallbacks } from "./controller-camera-sync.js";
import { watchChartPriceMetadata } from "./chart-price-metadata.js";
import { publishWorkspaceCrosshair } from "./workspace-sync-controller.js";
import { persistTechnicalPaneLayout } from "./technical-indicator-actions.js";
import type { TerminalPreferences } from "./state.js";
import { drawingHandleRadius } from "./chart-drawing-touch.js";
import { observeChartAdapterReady } from "./chart-adapter-ready.js";
import { annotationMeasureText } from "../../model/drawing-annotation-measure.js";
import { workspaceViewReady } from "../../charts/view-camera.js";
import { drawingMarketContext } from "./drawing-market-context.js";
import { notifyChartValues } from "./chart-values-observer.js";

function technicalInputs(preferences: TerminalPreferences) {
  const instances = preferences.technicalIndicators ?? [];
  return drawingToolbarSettings(preferences.chartSettings).indicatorsHidden
    ? instances.map((item) => ({ ...item, visible: false }))
    : instances;
}

export function useChartCanvas(
  ref: RefObject<HTMLDivElement | null>,
  visibleDrawings: (state: TerminalState) => Drawing[],
  supplemental: TechnicalSupplementalInputs,
  drawingProjection?: EventTarget
): void {
  const { controller, state } = useTerminal(),
    dataRef = useRef<Candle[]>([]),
    pendingSavedView = useRef<ChartView | undefined>(undefined),
    fittedWorkspaceHistory = useRef(false),
    dataFallback = useRef(false),
    adapterRef = useRef<ChartAdapter | null>(null),
    adapterReadyRef = useRef<ReturnType<typeof observeChartAdapterReady> | null>(null),
    typeRange = useRef<{
      owner: string;
      revision: number;
      session: ReturnType<typeof controller.sessionKey>;
      key: string;
      uid: string;
      range: { from: number; to: number };
    }>(undefined),
    supplementalRef = useRef(supplemental);
  const p = state.preferences,
    available = marketAvailable(state),
    session = controller.sessionKey(),
    uid = selectedMarketRow(state.rows, p)?.uid,
    chartType = resolveNativeChartType(p.chartSettings),
    renderKey = chartRenderConfigKey(p.chartSettings, p.indicators),
    renderConfig = useMemo(() => chartRenderConfigFromKey(renderKey), [renderKey]),
    drawingsHidden = drawingToolbarSettings(p.chartSettings).drawingsHidden,
    indicatorsHidden = drawingToolbarSettings(p.chartSettings).indicatorsHidden,
    technicalInstances = p.technicalIndicators,
    technicalLayout = p.technicalPaneLayout;
  const colors = lastPriceLabelColors(p.chartSettings);
  useEffect(() => {
    supplementalRef.current = supplemental;
    const adapter = adapterRef.current;
    if (adapter && !adapter.retired) adapter.updateTechnicalInputs?.(supplemental);
  }, [supplemental]);
  useEffect(() => {
    const adapter = adapterRef.current;
    if (adapter && !adapter.retired) adapter.setLastPriceLabelColors?.(colors);
  }, [colors]);
  useEffect(() => {
    const container = ref.current,
      owner = state.owner,
      revision = state.chartRevision,
      key = `${p.symbol}:${p.timeframe}:${p.engine}:${p.rangeDays}`,
      slot = controller.workspaceSlot;
    const saveView = (owner: string, key: string, view: ChartView) =>
      slot === undefined
        ? saveChartView(owner, key, view)
        : saveWorkspaceView(owner, slot, key, view);
    if (!container || !uid || !available || state.importRecoveryRequired) return;
    let cancelled = false,
      layoutWrite = 0,
      stopPriceMetadata = () => {},
      owned: ChartAdapter | null = null;
    const matches = () => {
      const current = controller.getSnapshot();
      return (
        !cancelled &&
        !current.importRecoveryRequired &&
        marketAvailable(current) &&
        controller.sessionKey() === session &&
        current.owner === owner &&
        current.chartRevision === revision &&
        resolveNativeChartType(current.preferences.chartSettings) === chartType &&
        viewKey(current.preferences) === key &&
        selectedMarketRow(current.rows, current.preferences)?.uid === uid
      );
    };
    const readiness = observeChartAdapterReady(
      controller,
      () => (dataRef.current.length ? owned : null),
      () => matches() && owned !== null && controller.chart === owned
    );
    const initialize = async () => {
      const snapshot = controller.getSnapshot(),
        instrument = selectedMarketRow(snapshot.rows, snapshot.preferences);
      if (!instrument || !matches()) return;
      const options: ChartOptions = {
        ...cameraCallbacks(controller, () => owned, matches, saveView),
        ...(p.locale ? { locale: p.locale } : {}),
        ...(p.timeZone ? { timeZone: p.timeZone } : {}),
        container,
        row: instrument,
        timeframe: p.timeframe,
        rangeDays: p.rangeDays,
        indicators: renderConfig.indicators,
        settings: renderConfig.settings,
        indicatorPaneLayout: snapshot.preferences.indicatorPaneLayout,
        technicalIndicators: technicalInputs(snapshot.preferences),
        technicalPaneLayout: snapshot.preferences.technicalPaneLayout ?? [],
        onTechnicalPaneLayout: (layout, capture) => {
          const valid = () =>
            matches() &&
            owned !== null &&
            controller.chart === owned &&
            !owned.retired &&
            !controller.getSnapshot().backupBusy &&
            !controller.getSnapshot().importingBackup;
          void persistTechnicalPaneLayout(controller, layout, valid, capture).catch(
            (error: unknown) => {
              if (valid())
                controller.notify(
                  error instanceof Error ? error.message : "Не удалось сохранить панель индикатора."
                );
            }
          );
        },
        onIndicatorLayout: (layout) => {
          const write = ++layoutWrite;
          const valid = () => {
            const current = controller.getSnapshot();
            return (
              matches() &&
              write === layoutWrite &&
              owned !== null &&
              controller.chart === owned &&
              !owned.retired &&
              // Pane dimensions remain editable while history/camera restoration is pending.
              !current.backupBusy &&
              !current.importingBackup &&
              !current.importRecoveryRequired
            );
          };
          void persistIndicatorPaneLayout(controller, layout, valid).catch((error: unknown) => {
            if (valid())
              controller.notify(
                error instanceof Error ? error.message : "Не удалось сохранить высоту панели."
              );
          });
        },
        onNearStart: () => {
          if (matches()) controller.scheduleOlderHistory();
        },
        onCrosshair: (bar) => {
          if (matches()) {
            controller.setCrosshair(bar);
            publishWorkspaceCrosshair(controller, bar?.timestamp ?? null);
          }
        },
        onIndicatorValuesChanged: () => {
          if (matches() && owned && controller.chart === owned && !owned.retired)
            notifyChartValues(controller);
        },
        paint: (ctx, width, height, project, layer) => {
          if (!matches()) return;
          const current = controller.getSnapshot(),
            items = visibleDrawings(current).filter((item) => drawingLayer(item) === layer);
          paintDrawings(
            ctx,
            [...items, ...(current.preview && layer === "front" ? [current.preview] : [])],
            project,
            width,
            height,
            current.selectedObject ?? current.drawingCreationDraft?.drawing.id ?? null,
            drawingHandleRadius(
              container,
              window.matchMedia?.("(pointer: coarse)").matches ?? false
            ),
            {
              measureText: annotationMeasureText,
              market: drawingMarketContext(controller),
              inverse: (x, y) =>
                controller.chart?.pixelToPoint(x, y, { continuousTime: true }) ?? null,
              hoveredId: current.hoveredDrawingId ?? null,
              selectedIds: current.selectedObjects ?? [],
              previewDrawing: current.activeTool ? current.preview : null,
              formatPrice: drawingMarketContext(controller).formatPrice ?? String
            }
          );
          if (layer === "front") drawingProjection?.dispatchEvent(new Event("change"));
        }
      };
      const [factory, view] = await Promise.all([
        p.engine === "kline"
          ? import("../../charts/kline.js").then((module) => module.makeKline)
          : import("../../charts/lightweight.js").then((module) => module.makeLightweight),
        (slot === undefined
          ? loadChartView(owner, key)
          : loadWorkspaceView(owner, slot, key)
        ).catch(() => undefined)
      ]);
      if (!matches()) return;
      owned = factory(options);
      owned.source = { owner, viewKey: key, uid };
      const current = controller.getSnapshot(),
        ready = !current.importingBackup && current.historyViewReady !== false,
        candles = current.candles,
        showingFallback = ready && candles.length > 0 && current.historyViewFallback === true,
        waitingForSlotView =
          slot !== undefined &&
          !workspaceViewReady(
            view,
            candles,
            current.loading,
            current.workspaceHistoryComplete === true
          );
      owned.persistView = ready && !showingFallback && !waitingForSlotView;
      adapterRef.current = owned;
      adapterReadyRef.current = readiness;
      controller.chart = owned;
      const currentPreferences = controller.getSnapshot().preferences;
      owned.setLastPriceLabelColors?.(lastPriceLabelColors(currentPreferences.chartSettings));
      owned.updateTechnicalIndicators?.(
        technicalInputs(currentPreferences),
        currentPreferences.technicalPaneLayout ?? []
      );
      owned.updateTechnicalInputs?.(supplementalRef.current);
      stopPriceMetadata = watchChartPriceMetadata(controller, owned, matches);
      dataRef.current = ready ? candles : [];
      dataFallback.current = showingFallback;
      const manual = typeRange.current;
      typeRange.current = undefined;
      if (
        manual?.owner === owner &&
        manual.session === session &&
        manual.revision === revision &&
        manual.key === key &&
        manual.uid === uid
      )
        owned.setManualPriceRange?.(manual.range);
      if (ready && candles.length) {
        if (view && !showingFallback && !waitingForSlotView) owned.setView(view);
        owned.setData([...candles], true);
        fittedWorkspaceHistory.current = !current.loading || !!view;
      }
      if (!ready || !candles.length || waitingForSlotView) pendingSavedView.current = view;
      readiness.check();
    };
    void initialize().catch((error: unknown) => {
      if (matches())
        controller.notify(error instanceof Error ? error.message : "Не удалось построить график");
    });
    return () => {
      cancelled = true;
      stopPriceMetadata();
      const current = controller.getSnapshot();
      if (
        owned &&
        !owned.retired &&
        owned.persistView !== false &&
        !current.importingBackup &&
        !current.profileTransition &&
        current.owner === owner &&
        current.chartRevision === revision &&
        controller.sessionKey() === session &&
        viewKey(current.preferences) === key &&
        selectedMarketRow(current.rows, current.preferences)?.uid === uid &&
        resolveNativeChartType(current.preferences.chartSettings) !== chartType
      ) {
        const range = owned.getManualPriceRange?.();
        if (range) typeRange.current = { owner, revision, session, key, uid, range };
      }
      if (
        owned &&
        (current.importingBackup || current.historyViewReady === false) &&
        current.owner === owner &&
        (current.importingBackup ||
          (viewKey(current.preferences) === key &&
            selectedMarketRow(current.rows, current.preferences)?.uid === uid))
      )
        owned.persistView = false;
      if (slot === undefined) {
        void saveAdapterView(owned, owner, key).catch(() => {});
      } else {
        const view =
          owned && !owned.retired && owned.persistView !== false ? owned.getView() : null;
        if (view) void saveView(owner, key, view).catch(() => {});
      }
      owned?.destroy();
      if (owned && controller.chart === owned) {
        controller.chart = null;
      }
      readiness.stop();
      if (adapterReadyRef.current === readiness) adapterReadyRef.current = null;
      adapterRef.current = null;
      dataRef.current = [];
      dataFallback.current = false;
      pendingSavedView.current = undefined;
      fittedWorkspaceHistory.current = false;
    };
  }, [
    controller,
    session,
    ref,
    visibleDrawings,
    drawingProjection,
    uid,
    chartType,
    state.owner,
    available,
    state.chartRevision,
    state.importRecoveryRequired,
    p.engine,
    p.symbol,
    p.timeframe,
    p.rangeDays,
    p.locale,
    p.timeZone,
    renderConfig
  ]);
  useEffect(() => {
    const adapter = adapterRef.current,
      next = state.candles,
      previous = dataRef.current,
      fallback = state.historyViewFallback === true,
      pending = pendingSavedView.current,
      workspace = controller.workspaceSlot !== undefined,
      waitingForSlotView =
        workspace &&
        !workspaceViewReady(pending, next, state.loading, state.workspaceHistoryComplete === true),
      workspaceView = workspace && !waitingForSlotView ? pending : undefined;
    if (adapter?.retired || state.importRecoveryRequired) return;
    const previousPersistView = adapter?.persistView;
    const publishReadiness = () => {
      if (adapter && controller.chart === adapter && previousPersistView !== adapter.persistView)
        adapterReadyRef.current?.check();
    };
    if (adapter)
      adapter.persistView =
        !fallback &&
        !waitingForSlotView &&
        !state.importingBackup &&
        state.historyViewReady !== false;
    if (state.importingBackup || state.historyViewReady === false || !adapter || !next.length) {
      publishReadiness();
      return;
    }
    const firstWorkspaceHistory = workspace && !fittedWorkspaceHistory.current && !pending;
    if (firstWorkspaceHistory && !state.loading) fittedWorkspaceHistory.current = true;
    if (next === previous && !workspaceView) {
      publishReadiness();
      return;
    }
    const incremental =
      previous.length > 0 &&
      next.length >= previous.length &&
      next.length <= previous.length + 1 &&
      previous.every((bar, i) => i >= previous.length - 1 || bar === next[i]);
    if (workspaceView) {
      if (next !== previous) adapter.setData([...next], !previous.length);
      if (!fallback) adapter.setView(workspaceView);
      fittedWorkspaceHistory.current = true;
    } else if (firstWorkspaceHistory || (fallback && !dataFallback.current)) {
      adapter.setData([...next], true);
    } else if (incremental && previous[0]?.timestamp === next[0]?.timestamp) {
      const last = next.at(-1);
      if (last) adapter.updateBar(last);
    } else {
      const view = previous.length ? adapter.getView() : null;
      if (!fallback && pending && !waitingForSlotView) adapter.setView(pending);
      adapter.setData([...next], !previous.length);
      if (view) adapter.setView(view);
    }
    dataRef.current = next;
    dataFallback.current = fallback;
    if (!waitingForSlotView) pendingSavedView.current = undefined;
    if (!previous.length && controller.chart === adapter) adapterReadyRef.current?.check();
    else publishReadiness();
  }, [
    controller,
    state.candles,
    state.historyViewReady,
    state.historyViewFallback,
    state.workspaceHistoryComplete,
    state.loading,
    state.importingBackup,
    state.importRecoveryRequired
  ]);
  useEffect(() => {
    const adapter = adapterRef.current;
    if (!adapter || adapter.retired || state.importingBackup || state.importRecoveryRequired)
      return;
    try {
      const instances = technicalInstances ?? [];
      adapter.updateTechnicalIndicators?.(
        indicatorsHidden ? instances.map((item) => ({ ...item, visible: false })) : instances,
        technicalLayout ?? []
      );
    } catch (error: unknown) {
      controller.notify(error instanceof Error ? error.message : "Не удалось обновить индикатор.");
    }
  }, [
    controller,
    technicalInstances,
    technicalLayout,
    indicatorsHidden,
    state.importingBackup,
    state.importRecoveryRequired
  ]);
  useEffect(() => {
    adapterRef.current?.redrawDrawings();
  }, [
    state.drawings,
    state.drawingSettingsPreview,
    state.preview,
    state.selectedObject,
    state.selectedObjects,
    state.hoveredDrawingId,
    drawingsHidden
  ]);
}
