import type { ChartSettings } from "./types.js";

export interface DrawingLockState {
  lock?: boolean;
  globalLockExempt?: boolean;
}

/** An individual unlock leaves the shared lock mode active for every other object. */
export function drawingObjectLocked(
  object: DrawingLockState | undefined,
  settings: ChartSettings
): boolean {
  return (
    !!object &&
    (!!object.lock || (!!settings.drawingTools?.drawingsLocked && !object.globalLockExempt))
  );
}

export function toggledDrawingLock(
  object: DrawingLockState,
  settings: ChartSettings
): Required<DrawingLockState> {
  const locked = !drawingObjectLocked(object, settings);
  return {
    lock: locked,
    globalLockExempt: !locked && !!settings.drawingTools?.drawingsLocked
  };
}
