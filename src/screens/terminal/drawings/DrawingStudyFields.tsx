import type { DrawingTool } from "../../../model/types.js";
import type {
  DrawingPriceSource,
  DrawingStudySettings
} from "../../../model/drawing-study-settings.js";
import { draftNumber } from "./drawing-settings-model.js";
import { studyText as text } from "./drawing-study-messages.js";
import type { DrawingStudyMessage as Text } from "./drawing-study-messages.js";
import { DrawingChartPatternFields } from "./DrawingChartPatternFields.js";

type Numeric = {
  [K in keyof DrawingStudySettings]: DrawingStudySettings[K] extends number | undefined ? K : never;
}[keyof DrawingStudySettings] &
  string;
const sources: readonly (readonly [DrawingPriceSource, string])[] = [
  ["open", "Открытие"],
  ["high", "Максимум"],
  ["low", "Минимум"],
  ["close", "Закрытие"],
  ["hl2", "HL2"],
  ["hlc3", "HLC3"],
  ["ohlc4", "OHLC4"]
];
const medianTools = new Set([
  "regressionTrend",
  "parallelChannel",
  "flatTopBottom",
  "disjointChannel",
  "pitchfork",
  "schiffPitchfork",
  "modifiedSchiffPitchfork",
  "insidePitchfork"
]);

export function DrawingStudyFields({
  name,
  color = "#f4df30",
  study = {},
  onChange
}: {
  name: DrawingTool;
  color?: string;
  study?: DrawingStudySettings | undefined;
  onChange: (study: DrawingStudySettings) => void;
}) {
  const regression = name === "regressionTrend";
  const position = name === "longPosition" || name === "shortPosition";
  const profile = name === "fixedRangeVolumeProfile" || name === "anchoredVolumeProfile";
  const pattern = name === "barsPattern" || name === "ghostFeed";
  const patch = (value: Partial<DrawingStudySettings>) => onChange({ ...study, ...value });
  const numeric = (
    key: Numeric,
    label: Text,
    fallback: number | undefined,
    min: number,
    max: number,
    step: number | "any" = "any",
    placeholder?: Text
  ) => {
    const value = study[key] ?? fallback;
    return (
      <label className="setting-row">
        <span>{text(label)}</span>
        <input
          type="number"
          name={`study-${key}`}
          min={min}
          max={max}
          step={step}
          value={value !== undefined && Number.isFinite(value) ? value : ""}
          placeholder={placeholder ? text(placeholder) : undefined}
          onChange={(event) => {
            const next = { ...study };
            if (!event.currentTarget.value.trim() && fallback === undefined) delete next[key];
            else next[key] = draftNumber(event.currentTarget.value);
            onChange(next);
          }}
        />
      </label>
    );
  };
  const checked = (
    key: "showMedian" | "profileExtendRight" | "mirrored" | "flipped",
    label: Text,
    fallback = false
  ) => (
    <label className="checkbox-label">
      <input
        type="checkbox"
        name={`study-${key}`}
        checked={study[key] ?? fallback}
        onChange={(event) => patch({ [key]: event.currentTarget.checked })}
      />
      {text(label)}
    </label>
  );
  const choice = <K extends "source" | "profilePlacement" | "profileMode" | "patternMode">(
    key: K,
    label: Text,
    fallback: NonNullable<DrawingStudySettings[K]>,
    options: readonly (readonly [NonNullable<DrawingStudySettings[K]>, string])[]
  ) => (
    <label className="setting-row">
      <span>{text(label)}</span>
      <select
        name={`study-${key}`}
        value={study[key] ?? fallback}
        onChange={(event) => {
          const option = options.find(([value]) => value === event.currentTarget.value);
          if (option) patch({ [key]: option[0] });
        }}
      >
        {options.map(([value, title]) => (
          <option key={value} value={value}>
            {text(title)}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <>
      <DrawingChartPatternFields name={name} color={color} study={study} onChange={onChange} />
      {(regression || name === "anchoredVwap" || (pattern && study.patternMode === "line")) &&
        choice("source", "Источник цены", name === "anchoredVwap" ? "hlc3" : "close", sources)}
      {regression && (
        <>
          {numeric("upperDeviation", "Верхнее отклонение", 2, 0, 100)}
          {numeric("lowerDeviation", "Нижнее отклонение", 2, 0, 100)}
        </>
      )}
      {medianTools.has(name) && checked("showMedian", "Средняя линия", true)}
      {position && (
        <>
          {numeric(
            "quantity",
            "Количество",
            undefined,
            0.00000001,
            1e15,
            "any",
            "Автоматический расчёт"
          )}
          {numeric(
            "riskAmount",
            "Риск в денежных единицах",
            undefined,
            0.00000001,
            1e15,
            "any",
            "Не задано"
          )}
          {numeric(
            "pointValue",
            "Стоимость пункта (вручную)",
            undefined,
            0.00000001,
            1e15,
            "any",
            "Не задано"
          )}
          {numeric("lotSize", "Размер лота", 1, 0.00000001, 1e15)}
          <p>
            {text(
              "Денежный расчёт доступен после ввода стоимости пункта. Валюта не определяется автоматически."
            )}
          </p>
        </>
      )}
      {profile && (
        <>
          {numeric("profileRows", "Строк профиля", 24, 2, 200, 1)}
          {numeric("valueAreaPercent", "Область стоимости, %", 70, 1, 100)}
          {choice("profilePlacement", "Сторона профиля", "right", [
            ["left", "Слева"],
            ["right", "Справа"]
          ])}
          {numeric("profileWidthPercent", "Ширина профиля, %", 40, 1, 100)}
          {name === "fixedRangeVolumeProfile" &&
            checked("profileExtendRight", "Продолжить расчёт вправо")}
          {choice("profileMode", "Объём профиля", "total", [
            ["total", "Общий объём"],
            ["upDown", "Вверх/вниз по направлению свечей"],
            ["delta", "Дельта по направлению свечей"]
          ])}
          <p>
            {text(
              "Профиль приближённо распределяет OHLCV младших свечей по ценам. Направление свечи не означает покупки или продажи."
            )}
          </p>
        </>
      )}
      {pattern && (
        <>
          {choice("patternMode", "Вид шаблона", name === "ghostFeed" ? "candles" : "bars", [
            ["bars", "Бары"],
            ["candles", "Свечи"],
            ["line", "Линия"]
          ])}
          {checked("mirrored", "Зеркально по времени")}
          {checked("flipped", "Перевернуть по цене")}
          {name === "ghostFeed" && (
            <>
              {numeric(
                "ghostAverageTicks",
                "Средний размер свечи, тиков",
                undefined,
                0.00000001,
                1e9,
                "any",
                "Исторический масштаб"
              )}
              {numeric(
                "ghostVarianceTicks",
                "Отклонение от маршрута, тиков",
                undefined,
                0,
                1e9,
                "any",
                "Исторический масштаб"
              )}
            </>
          )}
          <p>
            {text(
              name === "ghostFeed"
                ? "Это сценарий на основе исторических свечей, а не будущие котировки."
                : "Исторический снимок сохраняется вместе с рисунком."
            )}
          </p>
        </>
      )}
    </>
  );
}
