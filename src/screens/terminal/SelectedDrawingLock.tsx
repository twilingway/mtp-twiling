import { useState } from "react";
import { t } from "../../i18n/messages.js";
import { drawingToolbarSettings } from "../../model/drawing-toolbar.js";
import { drawingObjectLocked } from "../../model/drawing-lock.js";
import { drawingVisibleOnInterval } from "../../model/intervals/drawing-visibility.js";
import { useTerminal } from "./context.js";
import { LockIcon } from "./VisibilityIcon.js";
import { DrawingToolIcon } from "./DrawingToolIcon.js";
import { toggleToolbarLock } from "./drawing-toolbar-lock.js";

export function SelectedDrawingLock() {
  const { controller, state } = useTerminal();
  const [saving, setSaving] = useState(false);
  const drawing = state.drawings.find((item) => item.id === state.selectedObject);
  const tools = drawingToolbarSettings(state.preferences.chartSettings);
  if (
    !drawing ||
    drawing.visible === false ||
    tools.drawingsHidden ||
    !drawingVisibleOnInterval(drawing.visibility, state.preferences.timeframe)
  )
    return null;
  const locked = drawingObjectLocked(drawing, state.preferences.chartSettings);
  const label = locked ? t("Разблокировать объект") : t("Заблокировать объект");
  return (
    <button
      className="selected-drawing-lock"
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={locked}
      disabled={saving}
      onClick={() => {
        setSaving(true);
        void toggleToolbarLock(controller)
          .catch((error: unknown) =>
            controller.notify(
              error instanceof Error ? error.message : t("Не удалось сохранить объект.")
            )
          )
          .finally(() => setSaving(false));
      }}
    >
      <LockIcon locked={locked} />
      <span>{label}</span>
      {locked && <DrawingToolIcon name="check" />}
    </button>
  );
}
