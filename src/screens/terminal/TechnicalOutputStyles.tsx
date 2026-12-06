import type {
  OutputStyle,
  TechnicalIndicatorDefinition
} from "../../model/technical-indicators/types.js";
import { TechnicalPlotStyleSelect } from "./TechnicalPlotStyleSelect.js";

/** An undefined color is an editor command to delete the optional saved override. */
export type TechnicalOutputStylePatch = Omit<Partial<OutputStyle>, "priceLineColor"> & {
  priceLineColor?: string | undefined;
};

interface OutputStyleProps {
  definition: TechnicalIndicatorDefinition;
  english: boolean;
  styleOutputs: readonly { id: string; title: string; color: string }[];
  displayStyle: (id: string) => OutputStyle;
  style: (id: string, patch: TechnicalOutputStylePatch) => void;
  disabled?: boolean;
}

/** Layout only; changes remain drafts owned by the settings form until Save. */
export function renderTechnicalOutputStyles({
  definition,
  english,
  styleOutputs,
  displayStyle,
  style,
  disabled
}: OutputStyleProps) {
  const text = (ru: string, en: string) => (english ? en : ru);
  return styleOutputs.map((output) => {
    const value = displayStyle(output.id);
    const background = output.id === "background";
    const cross = definition.presentation?.plots.some(
      (plot) => plot.id === output.id && plot.geometry.kind === "cross"
    );
    const titles: Record<string, readonly [string, string]> = {
      upperBand: ["Верхняя граница", "Upper Band"],
      middleBand: ["Средняя граница", "Middle Band"],
      lowerBand: ["Нижняя граница", "Lower Band"],
      background: ["Фон", "Background"],
      upTrend: ["Восходящий тренд", "Up Trend"],
      downTrend: ["Нисходящий тренд", "Down Trend"],
      longExit: ["Выход из длинной позиции", "Long Exit"],
      shortExit: ["Выход из короткой позиции", "Short Exit"]
    };
    if (definition.id === "keltner-channels") {
      titles.basis = ["Основа", "Basis"];
      titles.upper = ["Верхняя граница", "Upper"];
      titles.lower = ["Нижняя граница", "Lower"];
    }
    const title = titles[output.id];
    return (
      <div key={output.id} className="technical-output-style">
        <div className="technical-output-toolbar">
          <label className="technical-output-visible">
            <input
              type="checkbox"
              checked={value.visible}
              onChange={(event) => style(output.id, { visible: event.target.checked })}
            />
            <span>{title ? text(title[0], title[1]) : output.title}</span>
          </label>
          <label className="technical-style-color">
            <span className="technical-control-caption">{text("Цвет", "Color")}</span>
            <input
              type="color"
              aria-label={`${output.title}: ${text("Цвет", "Color")}`}
              value={value.color}
              onChange={(event) => style(output.id, { color: event.target.value })}
            />
          </label>
          {!background && (
            <label className="technical-style-width">
              <span className="technical-control-caption">
                {cross ? text("Размер", "Size") : text("Толщина", "Width")}
              </span>
              <input
                type="number"
                aria-label={`${output.title}: ${cross ? text("Размер", "Size") : text("Толщина", "Width")}`}
                min="1"
                max="4"
                required
                value={value.width}
                onChange={(event) => style(output.id, { width: Number(event.target.value) })}
              />
            </label>
          )}
          {definition.id === "atr" && (
            <div className="technical-style-plot">
              <span className="technical-control-caption">{text("Отображение", "Plot style")}</span>
              <TechnicalPlotStyleSelect
                value={value.plotStyle ?? "line"}
                label={text("Отображение", "Plot style")}
                english={english}
                disabled={!!disabled}
                onChange={(plotStyle) => style(output.id, { plotStyle })}
              />
            </div>
          )}
        </div>
        {!background && !cross && (
          <label className="technical-setting-row technical-style-pattern">
            <span>{text("Линия", "Line")}</span>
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
        <label className="technical-opacity">
          <span>{text("Непрозрачность", "Opacity")}</span>
          <input
            type="range"
            min="0"
            max="100"
            value={Math.round((value.opacity ?? 1) * 100)}
            onChange={(event) => style(output.id, { opacity: Number(event.target.value) / 100 })}
          />
          <output>{Math.round((value.opacity ?? 1) * 100)}%</output>
        </label>
        {(definition.id === "atr" ||
          value.priceLine !== undefined ||
          value.priceLineColor !== undefined) &&
          !background &&
          !cross && (
            <div className="technical-price-line-settings">
              <label className="technical-flag">
                <span>{text("Линия цены", "Price line")}</span>
                <input
                  type="checkbox"
                  checked={value.priceLine ?? false}
                  onChange={(event) => style(output.id, { priceLine: event.target.checked })}
                />
              </label>
              <label className="technical-setting-row">
                <span>{text("Цвет линии цены", "Price line color")}</span>
                <input
                  type="color"
                  aria-label={`${output.title}: ${text("Цвет линии цены", "Price line color")}`}
                  value={value.priceLineColor ?? value.color}
                  onChange={(event) => style(output.id, { priceLineColor: event.target.value })}
                />
              </label>
              <button
                type="button"
                className="technical-price-line-reset"
                disabled={value.priceLineColor === undefined}
                onClick={() => style(output.id, { priceLineColor: undefined })}
              >
                {text("Как у индикатора", "Match indicator")}
              </button>
            </div>
          )}
        <svg
          className="technical-output-preview"
          width="100%"
          height={cross ? 16 : 12}
          aria-hidden="true"
        >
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
