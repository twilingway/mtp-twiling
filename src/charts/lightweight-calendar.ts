import type { IChartApi, ISeriesPrimitive, Logical, Time } from "lightweight-charts";
import { marketCalendarAxisDisplay } from "../i18n/market-calendar-axis.js";
import { hasCalendarAxis } from "../model/intervals/axis-ticks.js";
import { TradingViewAxisTicksCache } from "../model/intervals/tradingview-axis-ticks.js";
import { chartPalette } from "../model/theme.js";
import type { Candle } from "../model/types.js";
import type { ChartOptions } from "./adapter.js";
import { paintCalendarAxis, paintCalendarGrid } from "./lightweight-calendar-grid.js";
import { CalendarPanRaster } from "./calendar-pan-raster.js";

/** Calendar semantics and overscan pixels share one data revision and native invalidation owner. */
export function lightweightCalendar(
  chart: Pick<IChartApi, "timeScale">,
  options: ChartOptions,
  data: () => readonly Candle[]
) {
  const { timeframe, settings } = options;
  const display = marketCalendarAxisDisplay(timeframe, options, options.row);
  const palette = chartPalette(settings);
  const cache = new TradingViewAxisTicksCache();
  let requestPaint = () => {};
  const axisRaster = new CalendarPanRaster(undefined, () => requestPaint());
  const gridRaster = new CalendarPanRaster(undefined, () => requestPaint());
  let revision = 0;
  let disposed = false;
  const frame = (width: number) => {
    if (disposed) return null;
    const scale = chart.timeScale(),
      range = scale.getVisibleLogicalRange();
    if (!range) {
      cache.clear();
      return null;
    }
    const current = data();
    const coordinate = (index: number) => scale.logicalToCoordinate(index as Logical) ?? NaN;
    const spacing = scale.options?.().barSpacing ?? coordinate(1) - coordinate(0);
    const geometry = {
      from: range.from,
      to: range.to,
      width,
      coordinate,
      spacing,
      fontSize: settings.scaleFontSize ?? 11,
      display,
      revision
    };
    const ticks = cache.get(current, timeframe, geometry);
    return {
      data: current,
      ...geometry,
      origin: coordinate(0),
      ticks,
      gridKey: cache.geometryKey
    };
  };
  const timeAxisPaneViews: NonNullable<ISeriesPrimitive<Time>["timeAxisPaneViews"]> = () =>
    hasCalendarAxis(timeframe)
      ? [
          {
            zOrder: () => "normal",
            renderer: () => ({
              draw: (target) =>
                target.useBitmapCoordinateSpace((scope) => {
                  const {
                    context,
                    horizontalPixelRatio: x,
                    verticalPixelRatio: y,
                    bitmapSize
                  } = scope;
                  const current = frame(bitmapSize.width / x);
                  if (!current) return;
                  context.save();
                  context.scale(x, y);
                  const paint = {
                    ...current,
                    height: bitmapSize.height / y,
                    color: palette.muted,
                    fontSize: settings.scaleFontSize ?? 11,
                    fontFamily:
                      '-apple-system,BlinkMacSystemFont,"Trebuchet MS",Roboto,Ubuntu,sans-serif'
                  };
                  if (
                    !axisRaster.paint(
                      context,
                      {
                        ...current,
                        height: paint.height,
                        ratio: x,
                        verticalRatio: y,
                        key: `${revision}:${current.gridKey}:${paint.color}:${paint.fontSize}`
                      },
                      (target, padding) =>
                        paintCalendarAxis(target, current.data, timeframe, {
                          ...paint,
                          ticks:
                            current.ticks?.map((tick) => ({
                              ...tick,
                              coord: tick.coord + padding
                            })) ?? null
                        })
                    )
                  )
                    paintCalendarAxis(context, current.data, timeframe, paint);
                  context.restore();
                })
            })
          }
        ]
      : [];
  return {
    timeAxisPaneViews,
    setRequestUpdate(request: () => void) {
      requestPaint = request;
    },
    paintGrid(
      context: CanvasRenderingContext2D,
      width: number,
      height: number,
      pixelRatio: number
    ) {
      if (settings.grid === false || !hasCalendarAxis(timeframe)) return;
      const current = frame(width);
      if (current) {
        const paint = {
          ...current,
          height,
          color: palette.grid,
          pixelRatio
        };
        if (
          !gridRaster.paint(
            context,
            {
              ...current,
              height: 1 / pixelRatio,
              ratio: pixelRatio,
              key: `${revision}:${current.gridKey}:${paint.color}`
            },
            (target, padding) =>
              paintCalendarGrid(target, current.data, timeframe, {
                ...paint,
                height: 1 / pixelRatio,
                ticks:
                  current.ticks?.map((tick) => ({ ...tick, coord: tick.coord + padding })) ?? null
              }),
            height
          )
        )
          paintCalendarGrid(context, current.data, timeframe, paint);
      }
    },
    invalidate() {
      revision++;
      cache.clear();
      axisRaster.clear();
      gridRaster.clear();
    },
    dispose() {
      disposed = true;
      requestPaint = () => {};
      cache.dispose();
      axisRaster.clear();
      gridRaster.clear();
    }
  };
}
