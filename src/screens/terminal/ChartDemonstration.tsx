import { useEffect, useRef } from "react";
import { drawingToolbarSettings } from "../../model/drawing-toolbar.js";
import { useTerminal } from "./context.js";
import { startChartDemonstration } from "./chart-demonstration.js";

export function ChartDemonstration({
  active,
  drawingProjection
}: {
  active: boolean;
  drawingProjection: EventTarget;
}) {
  const { controller, state } = useTerminal();
  const canvas = useRef<HTMLCanvasElement>(null);
  const enabled =
    active &&
    !state.activeTool &&
    !state.dialog &&
    !state.profileTransition &&
    !state.backupBusy &&
    !state.importingBackup &&
    !state.importRecoveryRequired &&
    drawingToolbarSettings(state.preferences.chartSettings).cursor === "demonstration";

  useEffect(() => {
    const overlay = canvas.current;
    const host = overlay?.parentElement;
    const chart = host?.querySelector<HTMLElement>(":scope > .chart-canvas");
    if (!enabled || !overlay || !host || !chart) return;
    return startChartDemonstration(
      overlay,
      host,
      chart,
      () => (controller.chart?.retired ? null : controller.chart),
      drawingProjection
    );
  }, [
    controller,
    drawingProjection,
    enabled,
    state.chartRevision,
    state.owner,
    state.preferences.symbol,
    state.preferences.instrumentUid,
    state.preferences.timeframe,
    state.preferences.engine
  ]);

  return <canvas ref={canvas} className="chart-demonstration" aria-hidden="true" />;
}
