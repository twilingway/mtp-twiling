import type { DrawingDataContext } from "../../model/drawing-study-geometry.js";
import type { TerminalController } from "./controller.js";

export type DrawingProfileData = Pick<
  DrawingDataContext,
  "profileCandles" | "profileIntervalMs" | "profileTimeframe" | "profileStatus"
>;
interface Observation {
  scope: string;
  session: ReturnType<TerminalController["sessionKey"]>;
  value: DrawingProfileData;
}
const observations = new WeakMap<TerminalController, Observation>();

export function drawingProfileScope(controller: TerminalController): string {
  const { owner, preferences } = controller.getSnapshot();
  return JSON.stringify([
    owner,
    preferences.symbol,
    preferences.instrumentUid,
    preferences.timeframe,
    preferences.providerRef,
    controller.workspaceSlot
  ]);
}

export function readDrawingProfileData(controller: TerminalController): DrawingProfileData {
  const observation = observations.get(controller);
  return observation?.scope === drawingProfileScope(controller) &&
    observation.session === controller.sessionKey()
    ? observation.value
    : {};
}

export function publishDrawingProfileData(
  controller: TerminalController,
  scope: string,
  session: ReturnType<TerminalController["sessionKey"]>,
  value: DrawingProfileData
): void {
  if (scope !== drawingProfileScope(controller) || session !== controller.sessionKey()) return;
  observations.set(controller, { scope, session, value });
  controller.chart?.redrawDrawings();
}

export function clearDrawingProfileData(controller: TerminalController): void {
  observations.delete(controller);
  controller.chart?.redrawDrawings();
}
