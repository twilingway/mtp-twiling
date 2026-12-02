import type { DrawingPoint } from "./types.js";

export const CHART_PATTERN_TOOLS = {
  xabcdPattern: { count: 5, title: "Паттерн XABCD" },
  cypherPattern: { count: 5, title: "Паттерн Cypher" },
  headAndShoulders: { count: 7, title: "Голова и плечи" },
  abcdPattern: { count: 4, title: "Паттерн ABCD" },
  trianglePattern: { count: 4, title: "Паттерн треугольник" },
  threeDrivesPattern: { count: 7, title: "Паттерн трёх движений" },
  elliottImpulse: { count: 6, title: "Импульсная волна Эллиотта (1·2·3·4·5)" },
  elliottCorrection: { count: 4, title: "Коррекционная волна Эллиотта (A·B·C)" },
  elliottTriangle: { count: 6, title: "Треугольник в волнах Эллиотта (A·B·C·D·E)" },
  elliottDoubleCombo: { count: 4, title: "Двойная комбинация Эллиотта (W·X·Y)" },
  elliottTripleCombo: { count: 6, title: "Тройная комбинация Эллиотта (W·X·Y·X·Z)" },
  cyclicLines: { count: 2, title: "Разделение циклов" },
  timeCycles: { count: 2, title: "Циклы времени" },
  sineLine: { count: 2, title: "Синусоида" }
} as const;
export type ChartPatternTool = keyof typeof CHART_PATTERN_TOOLS;
export type ChartPatternDrawingShape = { name: ChartPatternTool; points: DrawingPoint[] };
export function isChartPatternTool(tool: string): tool is ChartPatternTool {
  return Object.hasOwn(CHART_PATTERN_TOOLS, tool);
}
