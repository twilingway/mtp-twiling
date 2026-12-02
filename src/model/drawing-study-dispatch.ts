import type { StudyGeometry, StudyGeometryInput } from "./drawing-study-geometry.js";
import { drawingTrendGeometry } from "./drawing-trend-geometry.js";
import { drawingPlanningGeometry } from "./drawing-planning-geometry.js";
import { drawingPatternGeometry } from "./drawing-pattern-geometry.js";
import { drawingVolumeGeometry } from "./drawing-volume-geometry.js";
import { drawingChartPatternGeometry } from "./drawing-chart-pattern-geometry.js";

export function drawingStudyGeometry(input: StudyGeometryInput): StudyGeometry | null {
  return (
    drawingChartPatternGeometry(input) ??
    drawingTrendGeometry(input) ??
    drawingPlanningGeometry(input) ??
    drawingPatternGeometry(input) ??
    drawingVolumeGeometry(input)
  );
}
