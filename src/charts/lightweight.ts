import { ColorType, CrosshairMode, createChart } from "lightweight-charts";
import { indicatorPointReaders } from "./indicator-point-readers.js";
import type { Logical, Time, UTCTimestamp } from "lightweight-charts";
import { MtpModel, activeMtpPeriods } from "../model/mtp.js";
import { lightweightLegacyOrder } from "./lightweight-legacy-order.js";
import { TIMEFRAMES } from "../model/history-codec.js";
import type { Candle, ChartView, DrawingPoint } from "../model/types.js";
import { logicalForTime } from "./adapter.js";
import { chartPriceFormat, lightweightPriceFormat } from "./price-format.js";
import type { ChartAdapter, ChartOptions } from "./adapter.js";
import { lightweightViewRestore } from "./lightweight-view-restore.js";
import { drawingToolbarSettings } from "../model/drawing-toolbar.js";
import { chartPalette } from "../model/theme.js";
import { lightweightAxisLabels } from "./lightweight-axis-labels.js";
import { hasCalendarAxis } from "../model/intervals/axis-ticks.js";
import { lightweightCalendar } from "./lightweight-calendar.js";
import { lightweightDateFormatters } from "../i18n/chart-formatters.js";
import { intlLocale } from "../i18n/preferences.js";
import { lightweightNavigation } from "./lightweight-navigation.js";
import { UserCameraEvents } from "./camera-events.js";
import { lightweightLegacy } from "./lightweight-legacy.js";
import { legacyCrosshairValues } from "./legacy-crosshair-values.js";
import { observeLightweightTouchScroll } from "./workspace-touch.js";
import { lightweightTechnical } from "./lightweight-technical.js";
import { lightweightDrawingX } from "./lightweight-drawing-projection.js";
import { createDrawingInverse } from "./drawing-inverse-projection.js";
import {
  lightweightDrawingSpaces,
  lightweightBaseDrawingSources
} from "./lightweight-drawing-spaces.js";
import { lightweightDrawingLayers } from "./lightweight-drawing-layers.js";
import type { LightweightDrawingSource } from "./lightweight-drawing-spaces.js";
import { lightweightBarTime as time, lightweightMainSeries } from "./lightweight-main-series.js";
import { lightweightLoadedFit } from "./lightweight-loaded-fit.js";
import { lightweightLink } from "./lightweight-link.js";
import { measurePriceAxisLabels, priceAxisWidthLimit } from "./price-axis-layout.js";
import { attachPriceAxisResize } from "./price-axis-resize.js";
import { PRICE_LABEL_FONT } from "./last-price-label.js";
import {
  preserveLightweightCamera,
  preserveLightweightProjection,
  projectedBaseDelta
} from "./lightweight-preserve-camera.js";
export function makeLightweight(options: ChartOptions): ChartAdapter {
  const camera = new UserCameraEvents(options);
  const { container, row, settings, indicators, timeframe } = options;
  const instrumentUid = row.uid;
  let priceFormat = chartPriceFormat(row);
  let data: Candle[] = [],
    settingData = false;
  let pendingPriceRange: { from: number; to: number } | undefined;
  const palette = chartPalette(settings);
  const fontSize = settings.scaleFontSize ?? 11;
  const dateFormatters = lightweightDateFormatters(timeframe, options);
  const formatTick = (time: Time, type: number) =>
    hasCalendarAxis(timeframe) ? "" : dateFormatters.tickMarkFormatter(time, type);
  const chart = createChart(container, {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: palette.background },
      textColor: palette.text,
      fontFamily: PRICE_LABEL_FONT,
      fontSize,
      attributionLogo: false
    },
    grid: {
      vertLines: {
        color: palette.grid,
        visible: settings.grid !== false && !hasCalendarAxis(timeframe)
      },
      horzLines: { color: palette.grid, visible: settings.grid !== false }
    },
    rightPriceScale: {
      borderColor: palette.border,
      scaleMargins: { top: 0.08, bottom: 0.22 }
    },
    timeScale: {
      borderColor: palette.border,
      timeVisible: !["1d", "1w", "1M"].includes(timeframe),
      tickMarkFormatter: formatTick,
      rightOffset: 8
    },
    crosshair: {
      mode:
        drawingToolbarSettings(settings).cursor === "crosshair"
          ? CrosshairMode.Normal
          : CrosshairMode.Hidden,
      vertLine: {
        color: palette.crosshair,
        style: 2,
        labelBackgroundColor: palette.labelBackground
      },
      horzLine: {
        color: palette.crosshair,
        style: 2,
        labelBackgroundColor: palette.labelBackground
      }
    },
    localization: {
      locale: intlLocale(options.locale),
      timeFormatter: dateFormatters.timeFormatter
    }
  });
  let manualWidth: number | null = null;
  let labelWidth = 0;
  let appliedWidth = 0;
  let axisResizeFrame: number | null = null;
  const updateAxisWidth = () => {
    const minimumWidth = Math.min(
      priceAxisWidthLimit(container.clientWidth),
      Math.max(labelWidth, manualWidth ?? 0)
    );
    if (appliedWidth === minimumWidth) return;
    appliedWidth = minimumWidth;
    chart.applyOptions({ rightPriceScale: { minimumWidth } });
  };
  const axisResize = attachPriceAxisResize(
    container,
    "right",
    () => ({
      width: chart.priceScale("right").width(),
      height: container.clientHeight - chart.timeScale().height()
    }),
    (width) => {
      manualWidth = width;
      camera.programmatic(updateAxisWidth);
    },
    options.locale === "en" ? "Price scale width" : "Ширина шкалы цен"
  );
  const stopTouchScroll = observeLightweightTouchScroll(container, chart);
  const calendar = lightweightCalendar(chart, options, () => data);
  const main = lightweightMainSeries(chart, settings, priceFormat);
  const { series } = main;
  const axisLabels = lightweightAxisLabels(
    series,
    settings,
    () => data,
    () => priceFormat,
    pointToPixel,
    (timestamp) =>
      lightweightDrawingX(
        chart.timeScale(),
        logicalForTime(data, timestamp, TIMEFRAMES[timeframe].ms)
      ),
    () => ({
      width: chart.timeScale().width(),
      height: technical.metrics()[0]?.height ?? container.clientHeight - 28
    }),
    measurePriceAxisLabels(container, fontSize),
    (width) => {
      labelWidth = width;
      updateAxisWidth();
    }
  );
  const legacy = lightweightLegacy(chart, options, lightweightPriceFormat(priceFormat));
  series.setSeriesOrder(3);
  const model = new MtpModel();
  if (settings.indicatorOptions) model.styles = settings.indicatorOptions;
  model.styleKey = indicators.mtpAll ? "mtpAll" : undefined;
  const mtp = lightweightLegacyOrder(
    chart,
    series,
    model,
    container,
    settings,
    indicators,
    legacy.orderEntries()
  );
  const drawingSources = (): LightweightDrawingSource[] => [
    ...lightweightBaseDrawingSources(
      series,
      priceFormat,
      indicators.volume ? legacy.volumeSeries : undefined
    ),
    ...technical.drawingSources()
  ];
  const spaces = lightweightDrawingSpaces(
    chart,
    () => data,
    TIMEFRAMES[timeframe].ms,
    () => technical.metrics(),
    drawingSources
  );
  const drawingLayers = lightweightDrawingLayers(
    options,
    drawingSources,
    (source) => spaces.resolve(source.binding),
    calendar
  );
  series.attachPrimitive(axisLabels.primitive);
  const loadedFit = lightweightLoadedFit(
    chart.timeScale(),
    () => data.length,
    options.onNearStart,
    camera.nativeChanged
  );
  function pointToPixel(point: DrawingPoint) {
    const x = lightweightDrawingX(
        chart.timeScale(),
        logicalForTime(data, point.timestamp, TIMEFRAMES[timeframe].ms)
      ),
      y = series.priceToCoordinate(point.value);
    return x == null || y == null ? null : { x, y };
  }
  const viewRestore = lightweightViewRestore(
    () => !settingData && data.length > 0 && chart.timeScale().width() > 0,
    restoreView
  );
  function restoreView(view: ChartView) {
    const scale = chart.timeScale(),
      spacing = view.camera?.barSpace ?? view.barSpace ?? scale.options().barSpacing;
    if (view.anchor || view.camera || view.barSpace) {
      // Public scale setters are queued until RAF. Compute the complete camera
      // from saved values instead of reading old geometry after queued writes.
      const rightOffset = view.anchor
        ? logicalForTime(data, view.anchor.timestamp, TIMEFRAMES[timeframe].ms) -
          (data.length - 1) +
          (scale.width() * (1 - view.anchor.xFraction) - 1) / spacing -
          0.5
        : view.camera?.rightOffsetBars;
      scale.applyOptions({
        barSpacing: spacing,
        ...(rightOffset != null ? { rightOffset: rightOffset - projectionDelta() } : {})
      });
    } else if (view.from != null && view.to != null && view.from < view.to) {
      scale.setVisibleRange({ from: view.from as UTCTimestamp, to: view.to as UTCTimestamp });
    }
    drawingLayers.redraw();
  }
  chart.timeScale().subscribeSizeChange(() => {
    if (axisResizeFrame === null) {
      // The SDK announces plot sizing before publishing the new price-axis width.
      axisResizeFrame = requestAnimationFrame(() => {
        axisResizeFrame = null;
        axisResize.refresh();
        updateAxisWidth();
      });
    }
    viewRestore.schedule();
  });
  const projectionDelta = () =>
    technical.hasProjectedPlots() ? projectedBaseDelta(chart.timeScale(), data.length) : 0;
  const link = lightweightLink(
    chart,
    series,
    timeframe,
    () => technical.metrics()[0]?.height ?? container.clientHeight - 28,
    projectionDelta,
    options.onCrosshair,
    () => data
  );
  const adapter: ChartAdapter = {
    setDrawingAxisLabels(next) {
      if (!live.retired) {
        axisLabels.setDrawings(next);
        drawingLayers.setAxisLabels(next);
      }
    },
    setCandleCountdown(next) {
      if (!live.retired) camera.programmatic(() => axisLabels.setCountdown(next));
    },
    setLastPriceLabelColors(colors) {
      if (!live.retired) camera.programmatic(() => axisLabels.setColors(colors));
    },
    updatePriceFormat(metadata) {
      if (
        live.retired ||
        !instrumentUid ||
        metadata.uid !== instrumentUid ||
        live.source?.uid !== metadata.uid ||
        live.source.owner !== metadata.owner
      )
        return;
      const next = chartPriceFormat(
        { symbol: row.symbol, step: metadata.step, price: metadata.priceHint },
        priceFormat
      );
      if (next.minMove === priceFormat.minMove && next.precision === priceFormat.precision) return;
      camera.programmatic(() => {
        const format = lightweightPriceFormat(next);
        series.applyOptions({ priceFormat: format });
        legacy.setPriceFormat(format);
      });
      priceFormat = next;
      axisLabels.refresh();
      technical.refreshNativeMetadata();
    },
    ...lightweightNavigation(
      chart,
      series,
      () => data.length,
      () => {
        loadedFit.cancel();
        return !live.retired && !settingData && !viewRestore.pending();
      },
      projectionDelta,
      () => ({ data, timeframe, minMove: priceFormat.minMove })
    ),
    setData(next, fit) {
      if (live.retired) return;
      settingData = true;
      calendar.invalidate();
      data = [...next];
      model.reset(data, activeMtpPeriods(indicators));
      main.setData(data);
      loadedFit.updateMinimum();
      if (data.length && pendingPriceRange) {
        series.priceScale().setVisibleRange(pendingPriceRange);
        pendingPriceRange = undefined;
      }
      axisLabels.refresh();
      legacy.setData(data);
      preserveLightweightProjection(chart, () => technical.setData(data), projectionDelta);
      mtp.update();
      drawingLayers.redraw();
      if (fit && data.length) {
        const first =
            data.find((bar) => bar.timestamp >= Date.now() - options.rangeDays * 86400000) ??
            data[0]!,
          last = data.at(-1)!;
        chart.timeScale().setVisibleRange({ from: time(first), to: time(last) });
      }
      settingData = false;
      loadedFit.refresh();
      viewRestore.schedule();
    },
    updateBar(bar) {
      if (live.retired) return;
      const index = data.findIndex((item) => item.timestamp === bar.timestamp);
      const historical = bar.timestamp < (data.at(-1)?.timestamp ?? bar.timestamp);
      if (index >= 0) data[index] = bar;
      else {
        calendar.invalidate();
        data.push(bar);
        if (historical) data.sort((a, b) => a.timestamp - b.timestamp);
      }
      if (historical) model.reset(data, activeMtpPeriods(indicators));
      else model.update(data);
      if (historical && index < 0) main.setData(data);
      else main.update(bar, historical);
      if (index < 0) loadedFit.updateMinimum();
      axisLabels.refresh();
      if (historical && index < 0) legacy.setData(data);
      else legacy.update(data, bar, historical);
      preserveLightweightProjection(chart, () => technical.setData(data), projectionDelta);
      mtp.update();
      loadedFit.refresh();
    },
    getView() {
      if (!data.length || viewRestore.pending() || loadedFit.pending()) return null;
      const scale = chart.timeScale(),
        range = scale.getVisibleLogicalRange();
      if (!range || !scale.width()) return null;
      const index = Math.max(0, Math.min(data.length - 1, Math.round((range.from + range.to) / 2))),
        bar = data[index],
        x = scale.logicalToCoordinate(index as Logical),
        view = scale.getVisibleRange(),
        lastCandle = time(data.at(-1)!);
      return {
        camera: {
          barSpace: scale.options().barSpacing,
          rightOffsetBars: scale.scrollPosition() + projectionDelta()
        },
        ...(bar && x != null
          ? { anchor: { timestamp: bar.timestamp, xFraction: x / scale.width() } }
          : {}),
        ...(view &&
        typeof view.from === "number" &&
        typeof view.to === "number" &&
        view.from <= lastCandle
          ? { from: view.from, to: Math.min(view.to, lastCandle) }
          : {})
      };
    },
    setView(view: ChartView) {
      loadedFit.cancel();
      viewRestore.stage(view);
    },
    getManualPriceRange() {
      if (live.retired || !data.length) return null;
      const scale = series.priceScale();
      return scale.options().autoScale ? null : scale.getVisibleRange();
    },
    setManualPriceRange(range) {
      if (live.retired || !Number.isFinite(range.to - range.from) || range.to <= range.from) return;
      if (data.length) camera.programmatic(() => series.priceScale().setVisibleRange(range));
      else pendingPriceRange = range;
    },
    setLinkedCrosshair(timestamp, value) {
      if (!live.retired) link.setCrosshair(data, timestamp, value);
    },
    setInspectionCrosshair: link.setInspectionCrosshair,
    setLinkedTimeWindow(window) {
      if (!live.retired && !settingData && !viewRestore.pending() && !loadedFit.pending())
        camera.programmatic(() => link.setTimeWindow(data, window));
    },
    pointToPixel,
    drawingSpace: (binding) => (live.retired ? null : spaces.resolve(binding)),
    drawingSpaceAt: (x, y) => (live.retired ? null : spaces.at(x, y)),
    ...indicatorPointReaders(() => ({ owner: technical, retired: live.retired })),
    getLegacyIndicatorValues: (timestamp) =>
      live.retired
        ? []
        : legacyCrosshairValues(data, timestamp, indicators, settings, model, legacy.valueAt),
    technicalPaneMetrics: () => technical.metrics(),
    setTechnicalPaneFocus(focus) {
      if (!live.retired)
        camera.programmatic(() =>
          preserveLightweightCamera(chart, series, () => technical.setFocus(focus), projectionDelta)
        );
    },
    timeAxisTop: () => technical.timeAxisTop(),
    updateTechnicalInputs(inputs) {
      if (!live.retired)
        camera.programmatic(() =>
          preserveLightweightCamera(
            chart,
            series,
            () => technical.updateInputs(inputs),
            projectionDelta
          )
        );
    },
    updateTechnicalIndicators: (instances, layout) => {
      if (!live.retired)
        camera.programmatic(() =>
          preserveLightweightCamera(
            chart,
            series,
            () => technical.update(instances, layout),
            projectionDelta
          )
        );
    },
    beginPan() {
      loadedFit.cancel();
      const scale = series.priceScale(),
        range = scale.getVisibleRange();
      if (!range) return;
      scale.applyOptions({ autoScale: false });
      scale.setVisibleRange(range);
    },
    pixelToPoint: createDrawingInverse(
      () => data,
      TIMEFRAMES[timeframe].ms,
      () => technical.metrics()[0],
      (x, y) => [chart.timeScale().coordinateToLogical(x), series.coordinateToPrice(y)],
      (index) => chart.timeScale().logicalToCoordinate(index as Logical)
    ),
    plotSize: () => ({
      width: chart.timeScale().width(),
      height: technical.metrics()[0]?.height ?? container.clientHeight - 28
    }),
    fit() {
      viewRestore.cancel();
      mtp.forceRender();
      series.priceScale().applyOptions({ autoScale: true });
      loadedFit.fit();
    },
    renderPending: () => loadedFit.pending() || mtp.pending(),
    redrawDrawings: () => drawingLayers.redraw(),
    destroy() {
      calendar.dispose();
      main.dispose();
      axisResize.dispose();
      if (axisResizeFrame !== null) cancelAnimationFrame(axisResizeFrame);
      stopTouchScroll();
      link.dispose();
      loadedFit.dispose();
      viewRestore.cancel();
      mtp.destroy();
      drawingLayers.dispose();
      technical.dispose();
      chart.remove();
    }
  };
  const live = camera.wrap(adapter);
  live.beginViewInteraction = (changed, held) => {
    loadedFit.cancel();
    camera.begin(changed, held);
  };
  const focusPoints = live.focusPoints?.bind(live);
  live.focusPoints = (points) => {
    loadedFit.cancel();
    focusPoints?.(points);
  };
  const technical = lightweightTechnical(
    chart,
    options,
    () => !live.retired,
    () => series,
    () => {
      spaces.refresh();
      drawingLayers.refresh();
    },
    (series) => drawingLayers.releaseSeries(series)
  );
  technical.update(options.technicalIndicators ?? [], options.technicalPaneLayout);
  return live;
}
