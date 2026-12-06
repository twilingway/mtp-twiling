import { useLayoutEffect, useMemo } from "react";
import { drawingToolbarSettings } from "../../model/drawing-toolbar.js";
import { useTerminal } from "./context.js";
import { drawingVisibleOnInterval } from "../../model/intervals/drawing-visibility.js";
import { chartDateFormat } from "../../i18n/format.js";
import { drawingRenderList } from "./drawing-settings-preview.js";
import { drawingAxisPoints, drawingPriceTargets } from "../../model/drawing-price-labels.js";
import { selectedMarketRow } from "../../model/selected-instrument.js";
import { precision } from "../../charts/adapter.js";
import type { ChartAdapter, DrawingAxisLabels as AxisLabels } from "../../charts/adapter.js";
import { intlLocale } from "../../i18n/preferences.js";
import { drawingPriceLabelStyle } from "../../model/last-price-style.js";
import { drawingMarketContext } from "./drawing-market-context.js";
import { resolveDrawingSpace, localDrawingChart } from "./drawing-space.js";
import type { DrawingDraft } from "../../model/types.js";
import { annotationMeasureText } from "../../model/drawing-annotation-measure.js";

export function DrawingAxisLabels({ drawingProjection }: { drawingProjection: EventTarget }) {
  const { controller, state } = useTerminal();
  const { timeframe, chartSettings } = state.preferences;
  const drawingsHidden = drawingToolbarSettings(chartSettings).drawingsHidden;
  const drawings = drawingRenderList(state);
  const visible = useMemo(() => {
    if (drawingsHidden) return [];
    return drawings.filter(
      (item) => item.visible !== false && drawingVisibleOnInterval(item.visibility, timeframe)
    );
  }, [drawings, drawingsHidden, timeframe]);
  const selected = drawingsHidden
    ? undefined
    : (state.preview ?? visible.find((item) => item.id === state.selectedObject));
  const row = selectedMarketRow(state.rows, state.preferences);
  const digits = row ? precision(row) : 2;
  const locale = intlLocale(state.preferences.locale);
  const labels = useMemo(
    () =>
      (chart: ChartAdapter | null): AxisLabels => {
        const date = chartDateFormat(timeframe, state.preferences);
        const projectionFor = (drawing: DrawingDraft) => {
          const space = chart && resolveDrawingSpace(chart, drawing.binding);
          if (!chart || !space) return null;
          const local = localDrawingChart(chart, space);
          return {
            ...local.plotSize(),
            project: (point: Parameters<ChartAdapter["pointToPixel"]>[0]) =>
              local.pointToPixel(point),
            inverse: (x: number, y: number) => local.pixelToPoint(x, y, { continuousTime: true }),
            market: drawingMarketContext(controller, space),
            measureText: annotationMeasureText
          };
        };
        const items =
          selected && !visible.some((drawing) => drawing.id === selected.id)
            ? [...visible, selected]
            : visible;
        return {
          prices: items.flatMap((drawing) => {
            const projection = projectionFor(drawing);
            if (!projection) return [];
            const space = chart && resolveDrawingSpace(chart, drawing.binding);
            const precision = drawing.binding ? (space?.precision ?? digits) : digits;
            const number = new Intl.NumberFormat(locale, {
              minimumFractionDigits: Math.max(0, Math.min(20, precision)),
              maximumFractionDigits: Math.max(0, Math.min(20, precision))
            });
            return drawingPriceTargets(
              [drawing],
              selected?.id === drawing.id ? selected : undefined,
              projection
            ).map((target) => {
              const style = drawingPriceLabelStyle(chartSettings, target.color);
              return {
                ...target,
                ...(drawing.binding ? { binding: drawing.binding } : {}),
                text: number.format(target.point.value),
                color: style.color,
                fill: style.fill,
                textColor: style.text
              };
            });
          }),
          times: [
            ...new Set(
              (selected && projectionFor(selected)
                ? drawingAxisPoints(selected, projectionFor(selected)!)
                : []
              ).map(({ timestamp }) => timestamp)
            )
          ].flatMap((timestamp) =>
            Number.isFinite(new Date(timestamp).getTime())
              ? [{ timestamp, text: date.format(timestamp) }]
              : []
          ),
          timeStyle: { fill: "#2962ff", textColor: "#fff" }
        };
      },
    [controller, visible, selected, digits, locale, timeframe, state.preferences, chartSettings]
  );
  useLayoutEffect(() => {
    let attached: ChartAdapter | null = null;
    let signature = "";
    const update = () => {
      const current = controller.chart;
      const next = current && !current.retired ? current : null;
      if (next !== attached) {
        if (attached && !attached.retired) attached.setDrawingAxisLabels?.(null);
        attached = next;
        signature = "";
      }
      if (!next) return;
      const value = labels(next);
      const serialized = JSON.stringify(value);
      // Axis updates may schedule a paint, which publishes another projection event.
      if (serialized === signature) return;
      signature = serialized;
      next.setDrawingAxisLabels?.(value);
    };
    drawingProjection.addEventListener("change", update);
    update();
    return () => {
      drawingProjection.removeEventListener("change", update);
      if (attached && !attached.retired) attached.setDrawingAxisLabels?.(null);
    };
  }, [controller, drawingProjection, labels, state.chartRevision]);
  return null;
}
