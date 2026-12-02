import type { DrawingTool } from "../../../model/types.js";
import type { DrawingStudySettings } from "../../../model/drawing-study-settings.js";
import { isChartPatternTool } from "../../../model/drawing-chart-pattern-types.js";
import { DEFAULT_ELLIOTT_DEGREE, ELLIOTT_DEGREES } from "../../../model/drawing-elliott-labels.js";
import { currentDisplayPreferences } from "../../../i18n/preferences.js";
import { studyText as text } from "./drawing-study-messages.js";

const filledPatterns = new Set([
  "xabcdPattern",
  "cypherPattern",
  "headAndShoulders",
  "trianglePattern",
  "timeCycles"
]);
const labeledPatterns = new Set([
  "xabcdPattern",
  "cypherPattern",
  "headAndShoulders",
  "abcdPattern",
  "trianglePattern",
  "threeDrivesPattern"
]);

export function DrawingChartPatternFields({
  name,
  color,
  study,
  onChange
}: {
  name: DrawingTool;
  color: string;
  study: DrawingStudySettings;
  onChange: (study: DrawingStudySettings) => void;
}) {
  if (!isChartPatternTool(name)) return null;
  const patch = (value: Partial<DrawingStudySettings>) => onChange({ ...study, ...value });
  const check = (
    key: "showWave" | "labelBold" | "labelItalic",
    label: string,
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
  const russian = currentDisplayPreferences().locale === "ru";
  return (
    <>
      {name.startsWith("elliott") && (
        <>
          <label className="setting-row">
            <span>{text("Степень волны")}</span>
            <select
              name="study-waveDegree"
              value={study.waveDegree ?? DEFAULT_ELLIOTT_DEGREE}
              onChange={(event) => {
                const degree = ELLIOTT_DEGREES.find(
                  (entry) => entry.value === Number(event.currentTarget.value)
                );
                if (degree) patch({ waveDegree: degree.value });
              }}
            >
              {ELLIOTT_DEGREES.map((degree) => (
                <option key={degree.value} value={degree.value}>
                  {russian ? degree.titleRu : degree.titleEn}
                </option>
              ))}
            </select>
          </label>
          {check("showWave", "Показывать волну", true)}
        </>
      )}
      {labeledPatterns.has(name) && (
        <>
          {check("labelBold", "Жирные подписи")}
          {check("labelItalic", "Курсивные подписи")}
        </>
      )}
      {filledPatterns.has(name) && (
        <label className="setting-row">
          <span>{text("Цвет заливки")}</span>
          <input
            type="color"
            name="study-fillColor"
            aria-label={text("Цвет заливки")}
            value={study.fillColor ?? color}
            onChange={(event) => patch({ fillColor: event.currentTarget.value })}
          />
        </label>
      )}
    </>
  );
}
