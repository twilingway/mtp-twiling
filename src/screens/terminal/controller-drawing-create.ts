import { drawingToolbarSettings } from "../../model/drawing-toolbar.js";
import { selectedMarketRow } from "../../model/selected-instrument.js";
import type { Drawing } from "../../model/types.js";
import type { TerminalController } from "./controller.js";
import { captureDrawingPattern } from "../../model/drawing-history-pattern.js";
import { isDrawing } from "../../model/backup-format.js";
import { drawingMarketContext } from "./drawing-market-context.js";
import { withInitialDrawingLock } from "../../model/drawing-lock.js";

export async function addControllerDrawing(
  controller: TerminalController,
  drawing: Drawing
): Promise<void> {
  const state = controller.getSnapshot(),
    owner = state.owner,
    activeTool = state.activeTool,
    creationToken = state.drawingCreationDraft?.token,
    symbol = state.preferences.symbol,
    uid = selectedMarketRow(state.rows, state.preferences)?.uid;
  const captured = captureDrawingPattern(
    withInitialDrawingLock(drawing, state.preferences.chartSettings),
    drawingMarketContext(controller)
  );
  if (!isDrawing(captured)) throw new Error("Некорректные данные объекта рисования.");
  await controller.setDrawings([...state.drawings, captured]);
  const current = controller.getSnapshot();
  if (
    owner === current.owner &&
    (!current.drawingCreationDraft || current.drawingCreationDraft.token === creationToken) &&
    (!current.preview || current.preview.id === drawing.id) &&
    activeTool === current.activeTool &&
    symbol === current.preferences.symbol &&
    uid === selectedMarketRow(current.rows, current.preferences)?.uid
  )
    controller.update({
      selectedObject: drawing.id,
      activeTool: drawingToolbarSettings(current.preferences.chartSettings).stayInDrawingMode
        ? current.activeTool
        : null,
      preview: null
    });
}
