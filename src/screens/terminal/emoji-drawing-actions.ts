import { annotationDefaults } from "../../model/drawing-annotation.js";
import { emojiEntry } from "../../model/emoji-catalog.js";
import type { TerminalController } from "./controller.js";
import { ensureEmojiFont } from "./emoji-font-loader.js";

/** Preserve explicit emoji preferences while arming a separate one-click tool. */
export async function chooseDrawingEmoji(
  controller: TerminalController,
  glyph: string,
  signal?: AbortSignal
): Promise<void> {
  if (!emojiEntry(glyph)) return;
  const state = controller.getSnapshot(),
    owner = state.owner,
    scope = controller.tools.scopeKey();
  const session = controller.sessionKey();
  const timeframe = state.preferences.timeframe;
  const activeTool = state.activeTool;
  const current = () =>
    controller.getSnapshot().owner === owner &&
    controller.tools.scopeKey() === scope &&
    controller.sessionKey() === session &&
    controller.getSnapshot().preferences.timeframe === timeframe &&
    controller.getSnapshot().activeTool === activeTool &&
    !signal?.aborted;
  await ensureEmojiFont(glyph);
  if (!current()) return;
  const templates = controller.getSnapshot().preferences.chartSettings.drawingTemplates ?? {};
  const existing = templates["default:emoji"];
  const defaults = annotationDefaults("emoji");
  await controller.setChartSettings(
    {
      drawingTemplates: {
        ...templates,
        "default:emoji": {
          ...existing,
          settings: {
            ...defaults,
            ...existing?.settings,
            text: glyph,
            textEnabled: true,
            annotation: {
              ...defaults.annotation,
              ...existing?.settings?.annotation,
              screenAnchored: false,
              offsetX: 0,
              offsetY: 0
            }
          }
        }
      }
    },
    current
  );
  if (current()) await controller.tools.choose("emoji");
}
