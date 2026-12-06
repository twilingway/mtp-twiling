import type {
  OutputStyle,
  TechnicalIndicatorDefinition
} from "../../model/technical-indicators/types.js";

interface OutputStyleProps {
  definition: TechnicalIndicatorDefinition;
  english: boolean;
  styleOutputs: readonly { id: string; title: string; color: string }[];
  displayStyle: (id: string) => OutputStyle;
  style: (id: string, patch: Partial<OutputStyle>) => void;
}

/** A pure renderer shared with the settings form; owns no state or persistence. */
export function renderTechnicalOutputStyles({
  definition,
  english,
  styleOutputs,
  displayStyle,
  style
}: OutputStyleProps) {
  const instance = { definitionId: definition.id };
  const text = (ru: string, en: string) => (english ? en : ru);
  return styleOutputs.map((output) => {
    const value = displayStyle(output.id);
    const title =
      instance.definitionId === "keltner-channels"
        ? text(
            output.id === "basis"
              ? "Основа"
              : output.id === "upper"
                ? "Верхняя граница"
                : "Нижняя граница",
            output.title
          )
        : undefined;
    const background = output.id === "background";
    const referenceTitle =
      output.id === "upperBand"
        ? text("Верхняя граница", "Upper Band")
        : output.id === "middleBand"
          ? text("Средняя граница", "Middle Band")
          : output.id === "lowerBand"
            ? text("Нижняя граница", "Lower Band")
            : background
              ? text("Фон", "Background")
              : undefined;
    const cross = definition.presentation?.plots.some(
      (plot) => plot.id === output.id && plot.geometry.kind === "cross"
    );
    return (
      <div key={output.id} className="technical-output-style">
        <label>
          <input
            type="checkbox"
            checked={value.visible}
            onChange={(event) => style(output.id, { visible: event.target.checked })}
          />
          {referenceTitle ??
            title ??
            (output.id === "upTrend"
              ? text("Восходящий тренд", "Up Trend")
              : output.id === "downTrend"
                ? text("Нисходящий тренд", "Down Trend")
                : output.id === "longExit"
                  ? text("Выход из длинной позиции", "Long Exit")
                  : output.id === "shortExit"
                    ? text("Выход из короткой позиции", "Short Exit")
                    : output.title)}
        </label>
        <label>
          {text("Цвет", "Color")}
          <input
            type="color"
            value={value.color}
            onChange={(event) => style(output.id, { color: event.target.value })}
          />
        </label>
        {!background && (
          <label>
            {cross ? text("Размер", "Size") : text("Толщина", "Width")}
            <input
              type="number"
              min="1"
              max="4"
              required
              value={value.width}
              onChange={(event) => style(output.id, { width: Number(event.target.value) })}
            />
          </label>
        )}
        {!background && !cross && (
          <label>
            {text("Линия", "Line")}
            <select
              value={value.lineStyle}
              onChange={(event) =>
                style(output.id, {
                  lineStyle: event.target.value as NonNullable<OutputStyle["lineStyle"]>
                })
              }
            >
              <option value="solid">━━━━</option>
              <option value="dashed">╍ ╍ ╍</option>
              <option value="dotted">· · · · ·</option>
            </select>
          </label>
        )}
        {definition.id === "atr" && (
          <>
            <label>
              <span>{text("Отображение", "Plot style")}</span>
              <select
                value={value.plotStyle ?? "line"}
                onChange={(event) =>
                  style(output.id, {
                    plotStyle: event.target.value as NonNullable<OutputStyle["plotStyle"]>
                  })
                }
              >
                {[
                  ["line", "Линия", "Line"],
                  ["line-breaks", "Линия с разрывами", "Line with breaks"],
                  ["step-line", "Ступенчатая линия", "Step line"],
                  ["step-line-breaks", "Ступенчатая линия с разрывами", "Step line with breaks"],
                  ["step-line-diamonds", "Ступенчатая линия с ромбами", "Step line with diamonds"],
                  ["histogram", "Гистограмма", "Histogram"],
                  ["cross", "Перекрестия", "Cross"],
                  ["area", "Область", "Area"],
                  ["area-breaks", "Область с разрывами", "Area with breaks"],
                  ["columns", "Столбцы", "Columns"],
                  ["circles", "Окружности", "Circles"],
                  ["horizontal-segments", "Горизонтальные отрезки", "Horizontal segments"]
                ].map(([id, ru, en]) => (
                  <option key={id} value={id}>
                    {text(ru!, en!)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{text("Линия цены", "Price line")}</span>
              <input
                type="checkbox"
                checked={value.priceLine ?? false}
                onChange={(event) => style(output.id, { priceLine: event.target.checked })}
              />
            </label>
          </>
        )}
        <label className="technical-opacity">
          {text("Непрозрачность", "Opacity")}
          <input
            type="range"
            min="0"
            max="100"
            value={Math.round((value.opacity ?? 1) * 100)}
            onChange={(event) => style(output.id, { opacity: Number(event.target.value) / 100 })}
          />
          <output>{Math.round((value.opacity ?? 1) * 100)}%</output>
        </label>
        <svg width="100%" height={cross ? 16 : 12} aria-hidden="true">
          <path
            d={
              cross
                ? [12, 40, 68]
                    .map((x) => {
                      const arm = 2 + value.width;
                      return `M${x - arm} 8H${x + arm}M${x} ${8 - arm}V${8 + arm}`;
                    })
                    .join("")
                : "M2 6H220"
            }
            stroke={value.color}
            strokeWidth={cross ? Math.max(1, value.width / 2) : value.width}
            opacity={value.opacity}
            strokeDasharray={
              !cross && value.lineStyle === "dashed"
                ? "8 5"
                : !cross && value.lineStyle === "dotted"
                  ? "2 4"
                  : undefined
            }
          />
        </svg>
      </div>
    );
  });
}
