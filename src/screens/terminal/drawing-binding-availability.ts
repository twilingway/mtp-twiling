import { useCallback, useSyncExternalStore } from "react";
import type { DrawingBinding } from "../../model/types.js";
import { drawingToolbarSettings } from "../../model/drawing-toolbar.js";
import { getTechnicalIndicatorDefinition } from "../../model/technical-indicators/definitions.js";
import { technicalIndicatorVisibleOnInterval } from "../../model/technical-indicators/display.js";
import { scalarMtpPeriods } from "../../model/technical-indicators/scalar-mtp.js";
import type { TerminalController } from "./controller.js";
import { resolveDrawingSpace } from "./drawing-space.js";
import { chartAdapterReadySignal } from "./chart-adapter-ready.js";
import { subscribeChartValues } from "./chart-values-observer.js";

/** Preferences are authoritative even before the native adapter reconciles its previous outputs. */
export function drawingBindingAvailable(
  controller: TerminalController,
  binding: DrawingBinding
): boolean {
  const { preferences } = controller.getSnapshot();
  if (drawingToolbarSettings(preferences.chartSettings).indicatorsHidden) return false;
  if (binding.kind === "legacy-volume") {
    if (!preferences.indicators.volume) return false;
  } else {
    const instance = preferences.technicalIndicators?.find(
      (item) => item.id === binding.instanceId
    );
    if (!instance || !technicalIndicatorVisibleOnInterval(instance, preferences.timeframe))
      return false;
    const definition = getTechnicalIndicatorDefinition(instance.definitionId);
    if (definition?.status !== "computed" || instance.styles?.[binding.outputId]?.visible === false)
      return false;
    const active =
      instance.definitionId === "mtp"
        ? scalarMtpPeriods(instance.params.preset).some(
            (period) => binding.outputId === `sma-${period}`
          )
        : definition.outputs.some((output) => output.id === binding.outputId);
    if (!active) return false;
  }
  return Boolean(controller.chart && resolveDrawingSpace(controller.chart, binding));
}

/** Subscribe only bound badges; market/crosshair state never invalidates the enclosing object tree. */
export function observeDrawingBindingAvailability(
  controller: TerminalController,
  binding: DrawingBinding,
  listener: () => void
): () => void {
  let preferences = controller.getSnapshot().preferences;
  let chart = controller.chart;
  let available = drawingBindingAvailable(controller, binding);
  const check = () => {
    const next = drawingBindingAvailable(controller, binding);
    if (next === available) return;
    available = next;
    listener();
  };
  const stateChanged = () => {
    const next = controller.getSnapshot().preferences;
    if (preferences === next && chart === controller.chart) return;
    preferences = next;
    chart = controller.chart;
    check();
  };
  const stopState = controller.subscribe(stateChanged);
  const stopValues = subscribeChartValues(controller, check);
  const stopReady = chartAdapterReadySignal(controller).subscribe(check);
  return () => {
    stopState();
    stopValues();
    stopReady();
  };
}

export function useDrawingBindingAvailability(
  controller: TerminalController,
  binding: DrawingBinding
): boolean {
  const subscribe = useCallback(
    (listener: () => void) => observeDrawingBindingAvailability(controller, binding, listener),
    [controller, binding]
  );
  const snapshot = useCallback(
    () => drawingBindingAvailable(controller, binding),
    [controller, binding]
  );
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
