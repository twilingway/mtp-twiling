import type { ChartSettings } from "./types.js";

export interface DrawingLockState {
  lock?: boolean;
  globalLockExempt?: boolean;
}

/** Fresh objects remain editable without changing the shared lock mode or older objects. */
export function initialDrawingLock(settings: ChartSettings): Required<DrawingLockState> {
  return { lock: false, globalLockExempt: !!settings.drawingTools?.drawingsLocked };
}

/** Direct creation entry points preserve an explicit choice made in the creation editor. */
export function withInitialDrawingLock<T extends DrawingLockState>(
  object: T,
  settings: ChartSettings
): T {
  return object.lock !== undefined || object.globalLockExempt !== undefined
    ? object
    : { ...object, ...initialDrawingLock(settings) };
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
