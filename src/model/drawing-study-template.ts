import type { DrawingSettings } from "./types.js";

/** Templates describe appearance; historical source bars belong to individual objects. */
export function stripDrawingPattern<T extends DrawingSettings>(settings: T): T {
  const next = structuredClone(settings);
  if (next.study) {
    delete next.study.pattern;
    if (Object.keys(next.study).length === 0) delete next.study;
  }
  return next;
}

/** Applying or resetting a style must preserve the object's captured source bars. */
export function retainDrawingPattern<T extends DrawingSettings>(
  settings: T,
  original?: DrawingSettings
): T {
  const next = stripDrawingPattern(settings);
  const pattern = original?.study?.pattern;
  if (pattern) next.study = { ...next.study, pattern: structuredClone(pattern) };
  return next;
}
