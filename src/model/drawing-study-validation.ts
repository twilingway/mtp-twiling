import type { DrawingStudySettings } from "./drawing-study-settings.js";
import { isPatternSnapshot } from "./drawing-history-pattern.js";

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const between = (min: number, max: number) => (value: unknown) =>
  finite(value) && value >= min && value <= max;
const positive = (value: unknown) => finite(value) && value > 0 && value <= 1e15;
const boolean = (value: unknown) => typeof value === "boolean";
const member =
  (...values: string[]) =>
  (value: unknown) =>
    typeof value === "string" && values.includes(value);
const checks: Record<keyof DrawingStudySettings, (value: unknown) => boolean> = {
  disjointGeometry: member("opposed"),
  source: member("open", "high", "low", "close", "hl2", "hlc3", "ohlc4"),
  waveDegree: (value) => between(0, 14)(value) && Number.isInteger(value),
  showWave: boolean,
  labelBold: boolean,
  labelItalic: boolean,
  fillColor: (value) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value),
  upperDeviation: between(0, 100),
  lowerDeviation: between(0, 100),
  showMedian: boolean,
  quantity: positive,
  riskAmount: positive,
  pointValue: positive,
  lotSize: positive,
  profileRows: (value) => between(2, 200)(value) && Number.isInteger(value),
  valueAreaPercent: between(1, 100),
  profilePlacement: member("left", "right"),
  profileWidthPercent: between(1, 100),
  profileExtendRight: boolean,
  profileMode: member("total", "upDown", "delta"),
  pattern: isPatternSnapshot,
  mirrored: boolean,
  flipped: boolean,
  patternMode: member("bars", "candles", "line"),
  ghostAverageTicks: (value) => finite(value) && value > 0 && value <= 1e9,
  ghostVarianceTicks: between(0, 1e9)
};
export function isDrawingStudySettings(value: unknown): value is DrawingStudySettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype) return false;
  return Reflect.ownKeys(value).every((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return (
      typeof key === "string" &&
      Object.hasOwn(checks, key) &&
      !!descriptor &&
      "value" in descriptor &&
      checks[key as keyof DrawingStudySettings](descriptor.value)
    );
  });
}
