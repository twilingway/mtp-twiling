import { registerXAxis } from "klinecharts";
import type { Chart } from "klinecharts";
import { TradingViewAxisTicksCache } from "../model/intervals/tradingview-axis-ticks.js";
import type { Timeframe, Candle } from "../model/types.js";
import type { CalendarAxisDisplay } from "../i18n/calendar-axis.js";

/** Only XAxis tick selection changes; crosshair and tooltip date formatters stay intact. */
export function attachCalendarXAxis(
  chart: Chart,
  getData: () => readonly Candle[],
  timeframe: Timeframe,
  display?: CalendarAxisDisplay
): () => void {
  const source = {
    chart: chart as Chart | null,
    getData,
    timeframe,
    display,
    cache: new TradingViewAxisTicksCache(),
    revision: 0,
    previous: null as WeakRef<readonly Candle[]> | null,
    length: -1,
    last: NaN
  };
  const name = "personal-calendar-boundaries";
  registerXAxis({ name, createTicks: calendarTicks(new WeakRef(source)) });
  chart.setPaneOptions({ id: "x_axis_pane", axisOptions: { name } });
  return () => {
    source.chart = null;
    source.getData = () => [];
    source.previous = null;
    source.cache.dispose();
  };
}
/** v9 axis callbacks have no extendData argument. A weak context keeps old callbacks owner-isolated. */
function calendarTicks(
  weak: WeakRef<{
    chart: Chart | null;
    getData: () => readonly Candle[];
    timeframe: Timeframe;
    display: CalendarAxisDisplay | undefined;
    cache: TradingViewAxisTicksCache;
    revision: number;
    previous: WeakRef<readonly Candle[]> | null;
    length: number;
    last: number;
  }>
): Parameters<typeof registerXAxis>[0]["createTicks"] {
  return ({ bounding, defaultTicks }) => {
    const source = weak.deref(),
      chart = source?.chart;
    if (!source || !chart) return defaultTicks;
    const range = chart.getVisibleRange();
    const data = source.getData();
    const last = data.at(-1)?.timestamp ?? NaN;
    // setData replaces the array; append and historical insertions change its length.
    if (
      source.previous?.deref() !== data ||
      source.length !== data.length ||
      !Object.is(source.last, last)
    ) {
      source.revision++;
      source.previous = new WeakRef(data);
      source.length = data.length;
      source.last = last;
    }
    const spacing = typeof chart.getBarSpace === "function" ? chart.getBarSpace() : undefined;
    return (
      source.cache
        .get(data, source.timeframe, {
          from: range.realFrom,
          to: range.realTo,
          width: bounding.width,
          revision: source.revision,
          exactCoordinates: true,
          fontSize:
            typeof chart.getStyles === "function" ? chart.getStyles().xAxis.tickText.size : 11,
          ...(spacing !== undefined ? { spacing } : {}),
          coordinate: (index) => {
            const point = chart.convertToPixel({ dataIndex: index }, { paneId: "candle_pane" });
            return !Array.isArray(point) && typeof point.x === "number" ? point.x : NaN;
          },
          ...(source.display ? { display: source.display } : {})
        })
        ?.slice() ?? defaultTicks
    );
  };
}
