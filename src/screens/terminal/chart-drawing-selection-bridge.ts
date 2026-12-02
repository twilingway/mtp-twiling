import type { RefObject } from "react";
import type { PixelPoint } from "../../model/types.js";
import type { TerminalController } from "./controller.js";
import { createDrawingSelection } from "./chart-drawing-selection.js";
import { visibleDrawings } from "./visible-drawings.js";
import { drawingMarketContext } from "./drawing-market-context.js";
import { annotationMeasureText } from "../../model/drawing-annotation-measure.js";

export function createChartDrawingSelection(
  controller: TerminalController,
  box: RefObject<HTMLSpanElement | null>,
  drag: RefObject<unknown>,
  pan: RefObject<unknown>,
  input: { pending(): boolean },
  hit: (point: PixelPoint) => unknown,
  measurementActive: () => boolean
) {
  return createDrawingSelection({
    chart: () => controller.chart,
    scope: () => {
      const current = controller.getSnapshot(),
        p = current.preferences;
      return JSON.stringify([
        current.owner,
        p.symbol,
        p.instrumentUid,
        p.timeframe,
        current.chartRevision
      ]);
    },
    enabled: () => {
      const current = controller.getSnapshot();
      return (
        !current.activeTool &&
        !current.dialog &&
        !current.profileTransition &&
        !current.importingBackup &&
        !current.importRecoveryRequired &&
        !current.drawingCreationDraft &&
        !current.backupBusy &&
        !measurementActive() &&
        !drag.current &&
        !pan.current &&
        !input.pending() &&
        !controller.chart?.retired
      );
    },
    hit: (point) => Boolean(hit(point)),
    drawings: () => visibleDrawings(controller.getSnapshot()),
    geometryOptions: () => ({
      market: drawingMarketContext(controller),
      measureText: annotationMeasureText
    }),
    show: (bounds) => {
      const element = box.current;
      if (!element) return;
      element.hidden = !bounds;
      if (bounds)
        Object.assign(element.style, {
          left: `${bounds.left}px`,
          top: `${bounds.top}px`,
          width: `${bounds.right - bounds.left}px`,
          height: `${bounds.bottom - bounds.top}px`
        });
    },
    select: (ids) => controller.selectObjects(ids),
    closeMenu: () => controller.setContext(null)
  });
}
