import type { TerminalState } from "./state.js";

/** Selection belongs to the current view and never enters portable storage. */
export function normalizeDrawingSelection(
  previous: TerminalState,
  next: TerminalState,
  patch: Partial<TerminalState>
): TerminalState {
  const contextChanged =
    previous.owner !== next.owner ||
    previous.preferences.symbol !== next.preferences.symbol ||
    previous.preferences.instrumentUid !== next.preferences.instrumentUid ||
    previous.preferences.timeframe !== next.preferences.timeframe ||
    previous.activeTool !== next.activeTool ||
    (!!next.importingBackup && !previous.importingBackup) ||
    (!!next.importRecoveryRequired && !previous.importRecoveryRequired) ||
    (!!next.profileTransition && !previous.profileTransition);
  if (contextChanged) return { ...next, selectedObject: null, selectedObjects: [] };

  const explicitGroup = Object.hasOwn(patch, "selectedObjects");
  if (
    !explicitGroup &&
    !Object.hasOwn(patch, "selectedObject") &&
    previous.drawings === next.drawings &&
    previous.images === next.images &&
    previous.selectedObject === next.selectedObject &&
    previous.selectedObjects === next.selectedObjects
  )
    return next;
  const ids = explicitGroup
    ? (next.selectedObjects ?? [])
    : Object.hasOwn(patch, "selectedObject")
      ? []
      : (next.selectedObjects ?? []);
  const drawings = new Set(next.drawings.map((item) => item.id));
  const selected = [...new Set(ids)].filter((id) => drawings.has(id));
  const same =
    selected.length === next.selectedObjects?.length &&
    selected.every((id, index) => id === next.selectedObjects?.[index]);
  const selectedObjects = same && next.selectedObjects ? next.selectedObjects : selected;
  const scalar =
    explicitGroup || ids.length > 0
      ? selected.length === 1
        ? selected[0]!
        : selected.length === 0 && Object.hasOwn(patch, "selectedObject")
          ? next.selectedObject
          : null
      : next.selectedObject;
  const selectedObject =
    scalar && (drawings.has(scalar) || next.images.some((item) => item.id === scalar))
      ? scalar
      : null;
  return selectedObject === next.selectedObject && selectedObjects === next.selectedObjects
    ? next
    : { ...next, selectedObject, selectedObjects };
}
