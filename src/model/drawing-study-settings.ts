import type { Candle, DrawingPoint } from "./types.js";

export type DrawingPriceSource = "open" | "high" | "low" | "close" | "hl2" | "hlc3" | "ohlc4";
export interface DrawingPatternSnapshot {
  version: 1;
  sourceIntervalMs: number | null;
  sourceTimeframe?: string;
  sourceFrom: number;
  sourceTo: number;
  anchors: DrawingPoint[];
  bars: Candle[];
}
export interface DrawingStudySettings {
  /** Missing keeps the historical translated parallel Disjoint contour. */
  disjointGeometry?: "opposed";
  source?: DrawingPriceSource;
  upperDeviation?: number;
  lowerDeviation?: number;
  showMedian?: boolean;
  quantity?: number;
  riskAmount?: number;
  pointValue?: number;
  lotSize?: number;
  profileRows?: number;
  valueAreaPercent?: number;
  profilePlacement?: "left" | "right";
  profileWidthPercent?: number;
  profileExtendRight?: boolean;
  profileMode?: "total" | "upDown" | "delta";
  pattern?: DrawingPatternSnapshot;
  mirrored?: boolean;
  flipped?: boolean;
  patternMode?: "bars" | "candles" | "line";
  ghostAverageTicks?: number;
  ghostVarianceTicks?: number;
  waveDegree?: number;
  showWave?: boolean;
  labelBold?: boolean;
  labelItalic?: boolean;
  fillColor?: string;
}
