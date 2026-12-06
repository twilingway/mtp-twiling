import type {
  TechnicalIndicatorDisplay,
  TechnicalIndicatorVisibility,
  TechnicalIndicatorVisibilityRanges
} from "../../model/technical-indicators/types.js";

interface DisplayProps {
  english: boolean;
  display: TechnicalIndicatorDisplay | undefined;
  onChange: (value: TechnicalIndicatorDisplay) => void;
  crosshairOnly?: boolean;
}

export function renderTechnicalDisplaySettings({
  english,
  display,
  onChange,
  crosshairOnly
}: DisplayProps) {
  const text = (ru: string, en: string) => (english ? en : ru);
  const flag = (
    key: Exclude<keyof TechnicalIndicatorDisplay, "precision">,
    ru: string,
    en: string
  ) => (
    <label key={key} className="technical-flag">
      <span>{text(ru, en)}</span>
      <input
        type="checkbox"
        checked={display?.[key] ?? key !== "priceScaleLabels"}
        onChange={(event) => onChange({ ...display, [key]: event.target.checked })}
      />
    </label>
  );
  const crosshair = flag("crosshairValues", "Значения под перекрестием", "Values under crosshair");
  if (crosshairOnly) return crosshair;
  return (
    <>
      <label className="technical-setting-row">
        <span>{text("Точность", "Precision")}</span>
        <select
          value={display?.precision ?? "default"}
          onChange={(event) => {
            const rest = { ...display };
            delete rest.precision;
            onChange(
              event.target.value === "default"
                ? rest
                : { ...rest, precision: Number(event.target.value) }
            );
          }}
        >
          <option value="default">{text("По умолчанию", "Default")}</option>
          {Array.from({ length: 9 }, (_, i) => (
            <option key={i} value={i}>
              {i}
            </option>
          ))}
        </select>
      </label>
      {flag("priceScaleLabels", "Метки на ценовой шкале", "Labels on price scale")}
      {flag("statusLineValues", "Значения в строке состояния", "Values in status line")}
      {flag("statusLineInputs", "Аргументы в строке состояния", "Inputs in status line")}
      {crosshair}
    </>
  );
}

interface VisibilityProps {
  english: boolean;
  visibility: TechnicalIndicatorVisibility | undefined;
  onChange: (value: TechnicalIndicatorVisibility) => void;
  ranges: TechnicalIndicatorVisibilityRanges | undefined;
  onRangesChange: (value: TechnicalIndicatorVisibilityRanges) => void;
}

export function renderTechnicalVisibilitySettings({
  english,
  visibility,
  onChange,
  ranges,
  onRangesChange
}: VisibilityProps) {
  const units: readonly [keyof TechnicalIndicatorVisibility, string, string][] = [
    ["seconds", "Секунды", "Seconds"],
    ["minutes", "Минуты", "Minutes"],
    ["hours", "Часы", "Hours"],
    ["days", "Дни", "Days"],
    ["weeks", "Недели", "Weeks"],
    ["months", "Месяцы", "Months"],
    ["ranges", "Диапазоны", "Ranges"]
  ];
  return units.map(([key, ru, en]) => (
    <div key={key} className="technical-visibility-range">
      <label className="technical-flag">
        <span>{english ? en : ru}</span>
        <input
          type="checkbox"
          checked={visibility?.[key] ?? true}
          onChange={(event) => onChange({ ...visibility, [key]: event.target.checked })}
        />
      </label>
      {key !== "ranges" &&
        (["min", "max"] as const).map((edge) => (
          <label key={edge}>
            <span>{english ? (edge === "min" ? "From" : "To") : edge === "min" ? "От" : "До"}</span>
            <input
              type="number"
              min="1"
              max={
                key === "seconds" || key === "minutes"
                  ? 59
                  : key === "hours"
                    ? 24
                    : key === "days"
                      ? 366
                      : key === "weeks"
                        ? 52
                        : 12
              }
              step="1"
              required
              aria-label={`${english ? en : ru}: ${english ? edge : edge === "min" ? "от" : "до"}`}
              value={
                ranges?.[key]?.[edge] ??
                (edge === "min"
                  ? 1
                  : key === "seconds" || key === "minutes"
                    ? 59
                    : key === "hours"
                      ? 24
                      : key === "days"
                        ? 366
                        : key === "weeks"
                          ? 52
                          : 12)
              }
              onChange={(event) =>
                onRangesChange({
                  ...ranges,
                  [key]: {
                    min: ranges?.[key]?.min ?? 1,
                    max:
                      ranges?.[key]?.max ??
                      (key === "seconds" || key === "minutes"
                        ? 59
                        : key === "hours"
                          ? 24
                          : key === "days"
                            ? 366
                            : key === "weeks"
                              ? 52
                              : 12),
                    [edge]: Number(event.target.value)
                  }
                })
              }
            />
          </label>
        ))}
    </div>
  ));
}
