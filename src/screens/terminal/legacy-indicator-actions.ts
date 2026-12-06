import type { IndicatorKey } from "../../model/types.js";
import { reorderLegacyIndicators } from "../../model/indicator-order.js";
import type { TerminalController } from "./controller.js";
import { importWritable } from "./controller-transfer-guard.js";

type Controller = Pick<
  TerminalController,
  "getSnapshot" | "setPreferences" | "sessionKey" | "subscribe"
>;
const queues = new WeakMap<Controller, Promise<void>>();

/** Read the latest settings inside a queue so rapid moves cannot overwrite one another. */
export function moveLegacyIndicator(
  controller: Controller,
  moved: IndicatorKey,
  target: IndicatorKey,
  placement: "before" | "after" = "before"
): Promise<void> {
  const initial = controller.getSnapshot(),
    session = controller.sessionKey();
  let crossedBoundary = false;
  const boundary = () => {
    const state = controller.getSnapshot();
    return (
      !crossedBoundary &&
      importWritable(state, initial.owner) &&
      !state.backupBusy &&
      state.chartRevision === initial.chartRevision &&
      controller.sessionKey() === session &&
      state.preferences.symbol === initial.preferences.symbol &&
      state.preferences.instrumentUid === initial.preferences.instrumentUid &&
      state.preferences.timeframe === initial.preferences.timeframe &&
      state.preferences.engine === initial.preferences.engine
    );
  };
  const unsubscribe = controller.subscribe(() => {
    if (!boundary()) crossedBoundary = true;
  });
  const operation = (queues.get(controller) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      if (!boundary()) return;
      const settings = controller.getSnapshot().preferences.chartSettings,
        next = reorderLegacyIndicators(settings, moved, target, placement);
      if (next === settings) return;
      await controller.setPreferences(
        { chartSettings: next },
        false,
        () => boundary() && controller.getSnapshot().preferences.chartSettings === settings
      );
    });
  queues.set(controller, operation);
  return operation.finally(unsubscribe);
}
