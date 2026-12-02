import type { Drawing } from "../../model/types.js";
import { drawingToolbarSettings } from "../../model/drawing-toolbar.js";
import { drawingVisibleOnInterval } from "../../model/intervals/drawing-visibility.js";
import { drawingRenderList } from "./drawing-settings-preview.js";
import type { TerminalState } from "./state.js";

export function visibleDrawings(state: TerminalState): Drawing[] {
  if (drawingToolbarSettings(state.preferences.chartSettings).drawingsHidden) return [];
  return drawingRenderList(state).filter((drawing) =>
    drawingVisibleOnInterval(drawing.visibility, state.preferences.timeframe)
  );
}
