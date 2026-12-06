import type { IndicatorKey } from "../../model/types.js";
import type { TerminalController } from "./controller.js";
import { importWritable } from "./controller-transfer-guard.js";

export async function removeLegacyIndicator(
  controller: TerminalController,
  key: IndicatorKey
): Promise<void> {
  const initial = controller.getSnapshot();
  const session = controller.sessionKey();
  let crossedBoundary = false;
  const boundary = () => {
    const state = controller.getSnapshot();
    return (
      !crossedBoundary &&
      importWritable(state, initial.owner) &&
      !state.backupBusy &&
      state.chartRevision === initial.chartRevision &&
      controller.sessionKey() === session
    );
  };
  if (!boundary()) return;
  const unsubscribe = controller.subscribe(() => {
    if (!boundary()) crossedBoundary = true;
  });
  try {
    const settings = initial.preferences.chartSettings;
    await controller.setPreferences(
      {
        indicators: { ...initial.preferences.indicators, [key]: false },
        chartSettings: {
          ...settings,
          removedIndicators: [...new Set([...(settings.removedIndicators ?? []), key])]
        }
      },
      false,
      () => boundary() && controller.getSnapshot().preferences === initial.preferences
    );
  } finally {
    unsubscribe();
  }
}
