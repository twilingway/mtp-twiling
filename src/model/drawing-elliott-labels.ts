import type { ChartPatternTool } from "./drawing-chart-pattern-types.js";
import type { StudyLabel } from "./drawing-study-geometry.js";

export const DEFAULT_ELLIOTT_DEGREE = 7;
export interface ElliottDegree {
  value: number;
  titleEn: string;
  titleRu: string;
  fontSize: number;
  bold: boolean;
  decoration: "circle" | "parentheses" | "plain";
  circleDiameter: number;
}
const names = [
  ["Supermillennium", "Сверхтысячелетие"],
  ["Millennium", "Тысячелетие"],
  ["Submillennium", "Субтысячелетие"],
  ["GrandSupercycle", "Большой суперцикл"],
  ["Supercycle", "Суперцикл"],
  ["Cycle", "Цикл"],
  ["Primary", "Первичная"],
  ["Intermediate", "Промежуточная"],
  ["Minor", "Малая"],
  ["Minute", "Минутная"],
  ["Minuette", "Минуэтта"],
  ["Subminuette", "Субминуэтта"],
  ["Micro", "Микро"],
  ["Submicro", "Субмикро"],
  ["Minuscule", "Минимальная"]
] as const;
export const ELLIOTT_DEGREES: readonly ElliottDegree[] = names.map(([titleEn, titleRu], value) => {
  const group = Math.floor(value / 3);
  return {
    value,
    titleEn,
    titleRu,
    fontSize: [24, 20, 18, 16, 11][group]!,
    bold: group === 0 || group === 4,
    decoration: (["circle", "parentheses", "plain"] as const)[value % 3]!,
    circleDiameter: [36, 28, 22, 22, 14][group]!
  };
});

/** Local metadata and number formatting, independently authored from behavior facts. */
export function elliottLabelPresentation(
  tool: ChartPatternTool,
  label: string,
  degreeValue = DEFAULT_ELLIOTT_DEGREE
): Pick<StudyLabel, "text" | "fontSize" | "bold" | "decoration" | "circleDiameter"> {
  const degree = ELLIOTT_DEGREES[degreeValue] ?? ELLIOTT_DEGREES[DEFAULT_ELLIOTT_DEGREE]!;
  const group = Math.floor(degree.value / 3);
  let text = label;
  if (tool === "elliottImpulse" && label !== "0" && (group === 1 || group === 3)) {
    text = ["I", "II", "III", "IV", "V"][Number(label) - 1] ?? label;
    if (group === 3) text = text.toLowerCase();
  } else if (tool !== "elliottImpulse" && (group === 1 || group === 3)) text = label.toLowerCase();
  if (degree.decoration === "parentheses") text = `(${text})`;
  return {
    text,
    fontSize: degree.fontSize,
    bold: degree.bold,
    ...(degree.decoration === "circle"
      ? { decoration: "circle" as const, circleDiameter: degree.circleDiameter }
      : {})
  };
}
