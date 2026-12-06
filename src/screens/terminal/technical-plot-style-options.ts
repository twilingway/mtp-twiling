import type { OutputStyle } from "../../model/technical-indicators/types.js";

export type TechnicalPlotStyle = NonNullable<OutputStyle["plotStyle"]>;
export const technicalPlotStyleOptions: readonly {
  value: TechnicalPlotStyle;
  ru: string;
  en: string;
  path: string;
  fill?: boolean;
}[] = [
  { value: "line", ru: "Линия", en: "Line", path: "M2 17 10 8l7 6 13-11" },
  {
    value: "line-breaks",
    ru: "Линия с разрывами",
    en: "Line with breaks",
    path: "M2 17 10 8m7 6L30 3"
  },
  { value: "step-line", ru: "Ступенчатая линия", en: "Step line", path: "M2 17h8V9h10V3h10" },
  {
    value: "step-line-breaks",
    ru: "Ступенчатая линия с разрывами",
    en: "Step line with breaks",
    path: "M2 17h8V9m10 0V3h10"
  },
  {
    value: "step-line-diamonds",
    ru: "Ступенчатая линия с ромбами",
    en: "Step line with diamonds",
    path: "M2 17h8V9h10V3h10M7 9l3-3 3 3-3 3zM17 3l3-3 3 3-3 3z"
  },
  {
    value: "histogram",
    ru: "Гистограмма",
    en: "Histogram",
    path: "M3 19V9m6 10V4m7 15V12m7 7V2m6 17V7"
  },
  {
    value: "cross",
    ru: "Перекрестия",
    en: "Cross",
    path: "M2 14h8m-4-4v8m8-13h8m-4-4v8m6 5h8m-4-4v8"
  },
  { value: "area", ru: "Область", en: "Area", path: "M2 19V14l8-6 7 5L30 2v17z", fill: true },
  {
    value: "area-breaks",
    ru: "Область с разрывами",
    en: "Area with breaks",
    path: "M2 19V14l8-6v11zm16 0v-6L30 2v17z",
    fill: true
  },
  {
    value: "columns",
    ru: "Столбцы",
    en: "Columns",
    path: "M2 19V9h5v10zm11 0V3h5v16zm11 0V7h5v12z",
    fill: true
  },
  {
    value: "circles",
    ru: "Окружности",
    en: "Circles",
    path: "M8 14a3 3 0 1 0-6 0 3 3 0 0 0 6 0m11-8a3 3 0 1 0-6 0 3 3 0 0 0 6 0m11 7a3 3 0 1 0-6 0 3 3 0 0 0 6 0"
  },
  {
    value: "horizontal-segments",
    ru: "Горизонтальные отрезки",
    en: "Horizontal segments",
    path: "M2 16h6m4-8h6m4 5h6"
  }
];

/** Fixed coordinates stay inside the visible viewport, including the mobile keyboard inset. */
export function technicalPlotStylePopupPosition(
  anchor: { left: number; top: number; bottom: number; width: number },
  viewport: { left: number; top: number; width: number; height: number }
) {
  const margin = 8;
  const width = Math.max(0, Math.min(328, viewport.width - margin * 2));
  const left = Math.max(
    viewport.left + margin,
    Math.min(anchor.left + anchor.width - width, viewport.left + viewport.width - width - margin)
  );
  const availableBelow = viewport.top + viewport.height - anchor.bottom - margin - 4;
  const availableAbove = anchor.top - viewport.top - margin - 4;
  const below = availableBelow >= Math.min(264, availableAbove);
  const maxHeight = Math.max(
    0,
    Math.min(472, viewport.height - margin * 2, below ? availableBelow : availableAbove)
  );
  const preferredTop = below ? anchor.bottom + 4 : anchor.top - maxHeight - 4;
  const top = Math.max(
    viewport.top + margin,
    Math.min(preferredTop, viewport.top + viewport.height - margin - maxHeight)
  );
  return { left, top, width, maxHeight };
}

export function nextTechnicalPlotStyleIndex(index: number, key: string): number {
  const count = technicalPlotStyleOptions.length;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowDown") return (index + 1) % count;
  if (key === "ArrowUp") return (index - 1 + count) % count;
  return index;
}
