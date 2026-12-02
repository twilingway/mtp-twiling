import { useEffect } from "react";
import type { TerminalController } from "./controller.js";
import type { TerminalState } from "./state.js";
import { ensureEmojiFont } from "./emoji-font-loader.js";
/** Canvas does not request web fonts itself; repaint when persisted symbols have loaded. */
export function useEmojiFont(controller: TerminalController, state: TerminalState): void {
  const glyphs = [...state.drawings, ...(state.preview ? [state.preview] : [])]
    .filter((drawing) => drawing.name === "emoji")
    .map((drawing) => drawing.settings?.text ?? "😀")
    .join("");
  useEffect(() => {
    let active = true;
    if (glyphs)
      void ensureEmojiFont(glyphs)
        .then(() => {
          if (active) controller.chart?.redrawDrawings();
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [controller, glyphs]);
}
