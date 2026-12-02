import type { DrawingPoint } from "./types.js";

export type SingleStudyTool = "crossLine" | "anchoredVwap" | "anchoredVolumeProfile";
export type DoubleStudyTool =
  | "infoLine"
  | "trendAngle"
  | "regressionTrend"
  | "forecast"
  | "barsPattern"
  | "priceRange"
  | "dateRange"
  | "dateAndPriceRange"
  | "fixedRangeVolumeProfile";
export type TripleStudyTool =
  | "parallelChannel"
  | "flatTopBottom"
  | "disjointChannel"
  | "pitchfork"
  | "schiffPitchfork"
  | "modifiedSchiffPitchfork"
  | "insidePitchfork"
  | "longPosition"
  | "shortPosition"
  | "projection";
export type StudyDrawingTool = SingleStudyTool | DoubleStudyTool | TripleStudyTool | "ghostFeed";
export type StudyDrawingShape =
  | { name: SingleStudyTool; points: [DrawingPoint] }
  | { name: DoubleStudyTool; points: [DrawingPoint, DrawingPoint] }
  | { name: TripleStudyTool; points: [DrawingPoint, DrawingPoint, DrawingPoint] }
  | { name: "ghostFeed"; points: DrawingPoint[] };

export const STUDY_TOOL_NAMES: Record<StudyDrawingTool, string> = {
  infoLine: "Линия данных",
  trendAngle: "Угол тренда",
  crossLine: "Перекрещенные линии",
  parallelChannel: "Параллельный канал",
  regressionTrend: "Регрессионный тренд",
  flatTopBottom: "Плоский верх/низ",
  disjointChannel: "Расходящийся канал",
  pitchfork: "Вилы",
  schiffPitchfork: "Вилы Шифа",
  modifiedSchiffPitchfork: "Видоизмененные вилы Шифа",
  insidePitchfork: "Вилы (внутрь)",
  longPosition: "Длинная позиция",
  shortPosition: "Короткая позиция",
  forecast: "Прогноз позиции",
  projection: "Сектор",
  priceRange: "Диапазон цены",
  dateRange: "Диапазон времени",
  dateAndPriceRange: "Диапазон цены и времени",
  barsPattern: "Шаблон баров",
  ghostFeed: "Проекция цены",
  anchoredVwap: "Взвешенная по объёму средняя цена с привязкой",
  fixedRangeVolumeProfile: "Профиль объёма в заданном диапазоне",
  anchoredVolumeProfile: "Профиль объёма с привязкой"
};
export const STUDY_TOOLS = Object.keys(STUDY_TOOL_NAMES) as StudyDrawingTool[];
export function isStudyTool(tool: DrawingToolLike): tool is StudyDrawingTool {
  return Object.hasOwn(STUDY_TOOL_NAMES, tool);
}
type DrawingToolLike = string;
export const FORK_TOOLS = [
  "pitchfork",
  "schiffPitchfork",
  "modifiedSchiffPitchfork",
  "insidePitchfork"
];
