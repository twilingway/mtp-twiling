import type { DrawingSettings } from "./types.js";

/** Templates describe appearance; historical bars and geometry mode belong to individual objects. */
export function stripDrawingPattern<T extends DrawingSettings>(settings: T): T {
  const next = structuredClone(settings);
  if (next.study) {
    delete next.study.pattern;
    delete next.study.disjointGeometry;
    if (Object.keys(next.study).length === 0) delete next.study;
  }
  return next;
}

/** Applying or resetting a style preserves captured bars and the object's geometry mode. */
export function retainDrawingPattern<T extends DrawingSettings>(
  settings: T,
  original?: DrawingSettings
): T {
  const next = stripDrawingPattern(settings);
  const pattern = original?.study?.pattern;
  if (pattern) next.study = { ...next.study, pattern: structuredClone(pattern) };
  const disjointGeometry = original?.study?.disjointGeometry;
  if (disjointGeometry) next.study = { ...next.study, disjointGeometry };
  return next;
}
