import type { ChartAdapter, DrawingSpace } from "../../charts/adapter.js";
import { drawingLayer, paintDrawings, type DrawingProjector } from "../../model/drawing-model.js";
import { annotationMeasureText } from "../../model/drawing-annotation-measure.js";
import type { Drawing } from "../../model/types.js";
import {
  drawingBindingKey,
  drawingToolSupportsBinding
} from "../../model/drawing-binding-policy.js";
import type { TerminalController } from "./controller.js";
import { drawingMarketContext } from "./drawing-market-context.js";
import { localDrawingChart, resolveDrawingSpace } from "./drawing-space.js";

/** A native pane is painted once; each persisted binding retains its own output projection. */
export function paintChartDrawings(
  controller: TerminalController,
  chart: ChartAdapter | null,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  fallback: DrawingProjector,
  layer: "front" | "back",
  drawings: readonly Drawing[],
  handleRadius: number,
  pane?: DrawingSpace
): void {
  const state = controller.getSnapshot();
  const items = [
    ...drawings.filter((drawing) => drawingLayer(drawing) === layer),
    ...(state.preview && layer === "front" ? [state.preview] : [])
  ];
  const spaces = new Map<string, DrawingSpace | null>();
  for (const drawing of items) {
    const key = drawingBindingKey(drawing.binding);
    if (!spaces.has(key))
      spaces.set(key, chart ? resolveDrawingSpace(chart, drawing.binding) : null);
    const space = spaces.get(key);
    if ((!space && drawing.binding) || (pane && space?.key !== pane.key)) continue;
    if (!drawingToolSupportsBinding(drawing.name, drawing.binding)) continue;
    const local = chart && space ? localDrawingChart(chart, space) : null;
    const size = local?.plotSize() ?? { width, height };
    const market = drawingMarketContext(controller, space ?? undefined);
    paintDrawings(
      ctx,
      [drawing],
      local ? (point) => local.pointToPixel(point) : fallback,
      size.width,
      size.height,
      state.selectedObject ?? state.drawingCreationDraft?.drawing.id ?? null,
      handleRadius,
      {
        measureText: annotationMeasureText,
        market,
        inverse: (x, y) =>
          local
            ? local.pixelToPoint(x, y, { continuousTime: true })
            : (chart?.pixelToPoint(x, y, { continuousTime: true }) ?? null),
        hoveredId: state.hoveredDrawingId ?? null,
        selectedIds: state.selectedObjects ?? [],
        previewDrawing: state.activeTool ? state.preview : null,
        formatPrice: market.formatPrice ?? String
      }
    );
  }
}
