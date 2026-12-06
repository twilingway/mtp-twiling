import { lightweightTechnicalOutputOptions } from "./lightweight-technical-options.js";
import { lightweightReferenceContext } from "./lightweight-reference-context.js";
import { lightweightReferenceLevels } from "./lightweight-reference-levels.js";
import type {
  IChartApi,
  IPaneApi,
  ISeriesApi,
  SeriesType,
  Time,
  UTCTimestamp
} from "lightweight-charts";
import type { LightweightDrawingSource } from "./lightweight-drawing-spaces.js";
import { lightweightTechnicalMtp } from "./lightweight-technical-mtp.js";
import {
  disposeLightweightTechnicalEntry,
  updateLightweightTechnicalEntry
} from "./lightweight-technical-entry.js";
import type {
  LightweightTechnicalEntry as Entry,
  LightweightTechnicalSeries as Series
} from "./lightweight-technical-entry.js";
import type { Candle } from "../model/types.js";
import type { TechnicalIndicatorInstance } from "../model/technical-indicators/types.js";
import type {
  TechnicalIndicatorGroup,
  TechnicalPanePreference
} from "../model/technical-indicator-layout.js";
import type {
  ChartOptions,
  TechnicalPaneFocus,
  TechnicalPaneMetric,
  TechnicalSupplementalInputs
} from "./adapter.js";
import { TechnicalRenderData } from "./technical-render-data.js";
import { hasVisibleAverage, technicalCalculationContext } from "./technical-calculation-context.js";
import type { TechnicalRenderOutput } from "./technical-render-data.js";
import {
  captureTechnicalPaneLayout,
  expandedFocusedTechnicalPane,
  technicalPaneGeometry
} from "./technical-pane-geometry.js";
import { attachTechnicalPaneEvents } from "./technical-pane-events.js";
import { chartPalette } from "../model/theme.js";
import { LightweightTechnicalPrimitive } from "./lightweight-technical-primitives.js";
import { lightweightCompactCrosshair } from "./technical-compact-crosshair.js";
import { lightweightCalendarRegions } from "./lightweight-calendar-regions.js";
import type { LightweightMainSeries } from "./lightweight-main-series.js";
import { drawingToolbarSettings } from "../model/drawing-toolbar.js";

export function lightweightTechnical(
  chart: IChartApi,
  options: ChartOptions,
  alive: () => boolean,
  primary?: () => LightweightMainSeries,
  onPanesChanged?: () => void,
  onSeriesRemoved?: (series: ISeriesApi<SeriesType>) => void
) {
  const calculation = new TechnicalRenderData(
    technicalCalculationContext(options.timeframe, options.row)
  );
  const calendar = lightweightCalendarRegions(chart, options, alive, primary);
  const owned = new Map<string, Entry>(),
    panes = new Map<string, IPaneApi<Time>>();
  const mtp = lightweightTechnicalMtp(chart, () => !disposed && alive(), onSeriesRemoved);
  let outputs: readonly TechnicalRenderOutput[] = [];
  const fills = new Map<string, { primitive: LightweightTechnicalPrimitive; series: Series }>();
  let instances: readonly TechnicalIndicatorInstance[] = [],
    layout: readonly TechnicalPanePreference[] = [],
    focus: TechnicalPaneFocus | null = null;
  let groups: TechnicalIndicatorGroup[] = [],
    disposed = false,
    lastMetrics = "",
    candleCount = 0,
    projected = false,
    viewportFrame = 0;
  let candleTail: { index: number; timestamp: number } | undefined;
  let events: ReturnType<typeof attachTechnicalPaneEvents> | undefined;
  const nativePanes = () => (typeof chart.panes === "function" ? chart.panes() : []);
  const referenceContext = lightweightReferenceContext(chart, () => primary?.());
  const referenceLevels = lightweightReferenceLevels(
    chart,
    referenceContext,
    () => !disposed && alive()
  );
  const timeHeight = () =>
    typeof chart.timeScale().height === "function" ? chart.timeScale().height() : 28;
  const metrics = (): TechnicalPaneMetric[] => {
    if (disposed) return [];
    const all = nativePanes();
    const width = chart.timeScale().width();
    if (!all.length)
      return [
        {
          key: "price",
          top: 0,
          height: Math.max(0, options.container.clientHeight - timeHeight()),
          width
        }
      ];
    const reverse = new Map([...panes].map(([key, pane]) => [pane, key]));
    let top = 0;
    return all.flatMap((pane, index) => {
      const height = pane.getHeight(),
        y = top;
      top += height + (index < all.length - 1 ? 1 : 0);
      const key = index === 0 ? "price" : reverse.get(pane);
      // New model panes get their widgets on LW's next animation frame.
      // Their shared time-scale width is already available; paneSize can throw here.
      return key ? [{ key, top: y, height, width }] : [];
    });
  };
  const crosshair = lightweightCompactCrosshair(
    chart,
    options.container,
    metrics,
    alive,
    (index) => {
      if (index === 0) return "price";
      const pane = nativePanes()[index];
      return [...panes].find(([, value]) => value === pane)?.[0];
    }
  );
  const changed = () => {
    if (disposed || !alive()) return;
    const next = metrics(),
      key = JSON.stringify(next);
    crosshair.refresh(next);
    if (key !== lastMetrics) {
      lastMetrics = key;
      options.onTechnicalPaneMetrics?.(next);
    }
  };
  const apply = () => {
    if (disposed || !alive() || events?.dragging() || !panes.size) return;
    const targets = technicalPaneGeometry(
      options.container.clientHeight,
      groups,
      null,
      timeHeight(),
      focus
    );
    const price = nativePanes()[0];
    for (const item of targets) {
      const pane = item.key === "price" ? price : panes.get(item.key);
      pane?.setStretchFactor(item.height);
    }
  };
  function listen() {
    if (
      events ||
      disposed ||
      (!options.onTechnicalPaneMetrics && !options.onTechnicalPaneLayout && !groups.length)
    )
      return;
    events = attachTechnicalPaneEvents(options.container, {
      metrics,
      apply,
      changed,
      capture(before, after) {
        if (disposed || !alive()) return;
        if (focus) {
          apply();
          return;
        }
        const next = captureTechnicalPaneLayout(layout, before, after);
        if (next) {
          layout = next.layout;
          groups = calculation.compile(instances, layout).groups;
          options.onTechnicalPaneLayout?.(next.layout, next.context);
        }
      }
    });
    for (const pane of nativePanes()) {
      const element = pane.getHTMLElement();
      if (element) events.observe(element);
    }
  }
  const outputOptions = (output: TechnicalRenderOutput, fillCarrier = false) =>
    lightweightTechnicalOutputOptions(
      output,
      fillCarrier,
      primary,
      referenceContext,
      () => !disposed && alive()
    );
  function removeEntry(entry: Entry) {
    onSeriesRemoved?.(entry.series);
    for (const [key, fill] of fills)
      if (fill.series === entry.series) {
        fill.primitive.dispose();
        fill.series.detachPrimitive(fill.primitive);
        fills.delete(key);
      }
    disposeLightweightTechnicalEntry(chart, entry);
  }
  const readViewport = () => {
    const range = chart.timeScale().getVisibleLogicalRange?.();
    return calculation.setVisibleBars(range?.from ?? Infinity, range?.to ?? -Infinity);
  };
  const onViewportChange = () => {
    if (disposed || !alive() || viewportFrame || !hasVisibleAverage(instances)) return;
    viewportFrame = requestAnimationFrame(() => {
      viewportFrame = 0;
      if (!disposed && alive() && hasVisibleAverage(instances) && readViewport()) reconcile();
    });
  };
  chart.timeScale().subscribeVisibleLogicalRangeChange?.(onViewportChange);
  function reconcile() {
    if (disposed || !alive()) return;
    if (hasVisibleAverage(instances)) readViewport();
    const compiled = calculation.compile(instances, expandedFocusedTechnicalPane(layout, focus));
    projected = compiled.outputs.some((output) => output.timestamps.length > candleCount);
    calendar.update(compiled.priceRegions, candleTail);
    groups = compiled.groups;
    outputs = compiled.outputs;
    const nativeOutputs = outputs.filter((output) => !output.rasterBatchKey);
    const lower = groups.filter((group) => group.key !== "price");
    const activePanes = new Set(lower.map((group) => group.key));
    const activeSeries = new Set(nativeOutputs.map((output) => output.key));
    for (const [key, entry] of owned)
      if (!activeSeries.has(key)) {
        removeEntry(entry);
        owned.delete(key);
      }
    for (const group of lower) if (!panes.has(group.key)) panes.set(group.key, chart.addPane(true));
    const decorated = new Set<string>();
    for (const output of nativeOutputs) {
      const pane = output.paneKey === "price" ? nativePanes()[0]! : panes.get(output.paneKey)!;
      let entry = owned.get(output.key);
      if (entry && (entry.kind !== output.kind || entry.presented !== !!output.presentation)) {
        removeEntry(entry);
        owned.delete(output.key);
        entry = undefined;
      }
      const fillCarrier = compiled.fills.some(
        (fill) => fill.scalePlotKey === output.key && fill.visible
      );
      entry = updateLightweightTechnicalEntry(
        chart,
        pane,
        entry,
        output,
        outputOptions(output, fillCarrier),
        alive,
        decorated,
        output.presentation?.precisionPolicy === "fixed-2"
          ? (value) => referenceContext.project(output.instanceId, output.paneKey, value)
          : undefined
      );
      owned.set(output.key, entry);
    }
    mtp.update(compiled.mtpBatches ?? [], (key) =>
      key === "price" ? nativePanes()[0]! : panes.get(key)!
    );
    referenceContext.update(
      compiled.outputs,
      new Map(
        outputs.flatMap((output) => {
          const series = output.rasterBatchKey
            ? mtp.series(output.rasterBatchKey)
            : owned.get(output.key)?.series;
          return series ? [[output.key, series] as const] : [];
        })
      )
    );
    referenceLevels.update(compiled.references ?? [], compiled.fills, (key) =>
      key === "price" ? 0 : panes.get(key)!.paneIndex()
    );
    const activeFills = new Set(
      compiled.fills.filter((fill) => fill.extent !== "pane").map((fill) => fill.key)
    );
    for (const [key, fill] of fills)
      if (!activeFills.has(key)) {
        fill.primitive.dispose();
        fill.series.detachPrimitive(fill.primitive);
        fills.delete(key);
      }
    for (const fill of compiled.fills) {
      if (fill.extent === "pane") continue;
      const carrier = owned.get(fill.scalePlotKey);
      if (!carrier) continue;
      let entry = fills.get(fill.key);
      if (!entry || entry.series !== carrier.series) {
        if (entry) {
          entry.primitive.dispose();
          entry.series.detachPrimitive(entry.primitive);
        }
        const primitive = new LightweightTechnicalPrimitive(chart, carrier.series, alive);
        carrier.series.attachPrimitive(primitive);
        entry = { primitive, series: carrier.series };
        fills.set(fill.key, entry);
      }
      const coordinates = [
        carrier.series,
        ...compiled.outputs
          .filter(
            (output) =>
              output.instanceId === fill.instanceId &&
              output.paneKey === fill.paneKey &&
              output.key !== fill.scalePlotKey
          )
          .flatMap((output) => {
            const series = owned.get(output.key)?.series;
            return series ? [series] : [];
          })
      ];
      entry.primitive.updateFill(fill, (value) => {
        for (const series of coordinates) {
          const coordinate = series.priceToCoordinate(value);
          if (coordinate !== null && Number.isFinite(coordinate)) return coordinate;
        }
        return null;
      });
    }
    for (const [key, pane] of panes)
      if (!activePanes.has(key)) {
        chart.removePane(pane.paneIndex());
        panes.delete(key);
      }
    lower.forEach((group, index) => {
      const pane = panes.get(group.key)!;
      if (pane.paneIndex() !== index + 1) pane.moveTo(index + 1);
      // Keep a collapsed strip's range and width; it has no visible data scale to label.
      const axis = pane.priceScale("right"),
        color = group.preference?.collapsed ? "transparent" : chartPalette(options.settings).text;
      if (axis.options().textColor !== color) axis.applyOptions({ textColor: color });
    });
    const allOwned = new Set(
      [...owned.values()].map((entry) => entry.series).concat(mtp.allSeries())
    );
    for (const group of groups) {
      const pane = group.key === "price" ? nativePanes()[0]! : panes.get(group.key)!;
      const base = pane.getSeries().filter((series) => !allOwned.has(series as Series)).length;
      const ordered = outputs
        .filter((output) => output.paneKey === group.key)
        .flatMap((output) => {
          const series = output.rasterBatchKey
            ? mtp.series(output.rasterBatchKey)
            : owned.get(output.key)?.series;
          return series ? [series] : [];
        });
      [...new Set(ordered)].forEach((series, index) => series.setSeriesOrder(base + index));
    }
    listen();
    for (const pane of nativePanes()) {
      const element = pane.getHTMLElement();
      if (element) events?.observe(element);
    }
    apply();
    changed();
    events?.schedule();
    onPanesChanged?.();
    options.onIndicatorValuesChanged?.();
  }
  function sourceFor(output: TechnicalRenderOutput) {
    const own = output.rasterBatchKey
      ? mtp.series(output.rasterBatchKey)
      : owned.get(output.key)?.series;
    return output.presentation?.precisionPolicy === "fixed-2"
      ? referenceContext.coordinateSeries(output.instanceId, output.paneKey, own)
      : own;
  }
  function drawingSources(): LightweightDrawingSource[] {
    if (disposed || !alive() || drawingToolbarSettings(options.settings).indicatorsHidden)
      return [];
    return outputs.flatMap((output) => {
      if (
        !output.style.visible ||
        groups.find((group) => group.key === output.paneKey)?.preference?.collapsed
      )
        return [];
      const series = sourceFor(output);
      if (!series) return [];
      const format = series.options().priceFormat;
      const precision =
        output.precision ?? (format?.type === "custom" ? undefined : format?.precision) ?? 6;
      return [
        {
          binding: {
            kind: "indicator" as const,
            instanceId: output.instanceId,
            outputId: output.outputId
          },
          key: output.paneKey,
          series,
          precision,
          minMove: format?.minMove > 0 ? format.minMove : 10 ** -precision
        }
      ];
    });
  }
  return {
    valuesAt: (timestamp: number) => calculation.valuesAt(timestamp),
    dataWindowValuesAt: (timestamp: number) => calculation.dataWindowValuesAt(timestamp),
    pointAt(timestamp: number, instanceId: string, outputId: string) {
      if (disposed || !alive() || drawingToolbarSettings(options.settings).indicatorsHidden)
        return null;
      const sample = calculation.sampleAt(timestamp, instanceId, outputId);
      if (!sample) return null;
      const series = sourceFor(sample.output),
        metric = metrics().find((pane) => pane.key === sample.output.paneKey);
      if (!series || !metric || metric.height <= 0) return null;
      const x = chart.timeScale().timeToCoordinate(Math.floor(timestamp / 1000) as UTCTimestamp),
        y =
          sample.output.presentation?.precisionPolicy === "fixed-2"
            ? referenceContext.project(instanceId, sample.output.paneKey, sample.value)
            : series.priceToCoordinate(sample.value);
      return typeof x === "number" &&
        Number.isFinite(x) &&
        typeof y === "number" &&
        Number.isFinite(y)
        ? { x, y: metric.top + y }
        : null;
    },
    updateInputs(inputs: TechnicalSupplementalInputs) {
      if (!disposed && alive() && calculation.setSupplementalInputs(inputs, options.row.uid))
        reconcile();
    },
    setData(data: readonly Candle[]) {
      if (disposed || !alive()) return;
      candleCount = data.length;
      const last = data.at(-1);
      candleTail =
        last === undefined ? undefined : { index: data.length - 1, timestamp: last.timestamp };
      calculation.setData(data);
      reconcile();
    },
    update(
      next: readonly TechnicalIndicatorInstance[],
      nextLayout: readonly TechnicalPanePreference[] = []
    ) {
      if (disposed || !alive()) return;
      events?.cancel();
      instances = next;
      layout = nextLayout;
      reconcile();
    },
    setFocus(next: TechnicalPaneFocus | null) {
      if (disposed || !alive() || (focus?.key === next?.key && focus?.height === next?.height))
        return;
      events?.cancel();
      focus = next;
      reconcile();
    },
    drawingSources,
    metrics,
    hasProjectedPlots: () => projected,
    timeAxisTop: () => {
      if (disposed) return 0;
      const all = nativePanes();
      return all.length
        ? all.reduce((sum, pane) => sum + pane.getHeight(), 0) + all.length - 1
        : options.container.clientHeight - timeHeight();
    },
    refreshNativeMetadata: reconcile,
    dispose() {
      calendar.dispose();
      referenceLevels.dispose();
      crosshair.dispose();
      disposed = true;
      chart.timeScale().unsubscribeVisibleLogicalRangeChange?.(onViewportChange);
      if (viewportFrame) cancelAnimationFrame(viewportFrame);
      events?.dispose();
      calculation.dispose();
      mtp.dispose();
      for (const entry of owned.values()) removeEntry(entry);
      for (const pane of [...panes.values()].sort((a, b) => b.paneIndex() - a.paneIndex()))
        chart.removePane(pane.paneIndex());
      owned.clear();
      panes.clear();
      instances = [];
      layout = [];
      groups = [];
    }
  };
}
