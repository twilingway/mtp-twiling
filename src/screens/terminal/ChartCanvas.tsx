import { useRef } from "react";
import type { TechnicalSupplementalInputs } from "../../charts/adapter.js";
import { chartBackground } from "../../model/theme.js";
import { useChartCanvas } from "./chart-lifecycle.js";
import { useTerminal } from "./context.js";
import { visibleDrawings } from "./visible-drawings.js";

export function ChartCanvas({
  slot = 1,
  supplemental,
  drawingProjection
}: {
  slot?: number;
  supplemental: TechnicalSupplementalInputs;
  drawingProjection?: EventTarget;
}) {
  const { state } = useTerminal(),
    ref = useRef<HTMLDivElement>(null);
  useChartCanvas(ref, visibleDrawings, supplemental, drawingProjection);
  return (
    <div
      id={slot === 1 ? "chart" : `chart-${slot}`}
      className="chart-canvas"
      ref={ref}
      style={{ background: chartBackground(state.preferences.chartSettings) }}
    />
  );
}
