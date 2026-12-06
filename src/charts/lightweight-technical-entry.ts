import { HistogramSeries, LineSeries } from "lightweight-charts";
import type {
  IChartApi,
  IPaneApi,
  IPriceLine,
  ISeriesApi,
  Time,
  UTCTimestamp
} from "lightweight-charts";
import type { TechnicalRenderOutput } from "./technical-render-data.js";
import { LightweightTechnicalPrimitive } from "./lightweight-technical-primitives.js";
import { lightweightTechnicalPriceLine } from "./lightweight-technical-price-line.js";
import { primitiveTechnicalPlot } from "./lightweight-technical-options.js";
import type { lightweightTechnicalOutputOptions } from "./lightweight-technical-options.js";
import { presentationColor } from "../model/technical-indicators/presentation.js";
import { lineColor } from "../model/candle-palette.js";

export type LightweightTechnicalSeries = ISeriesApi<"Line"> | ISeriesApi<"Histogram">;
export interface LightweightTechnicalEntry {
  series: LightweightTechnicalSeries;
  kind: string;
  presented: boolean;
  levels: IPriceLine[];
  levelKey: string;
  priceLine: ReturnType<typeof lightweightTechnicalPriceLine>;
  primitive?: LightweightTechnicalPrimitive;
}
export function disposeLightweightTechnicalEntry(
  chart: IChartApi,
  entry: LightweightTechnicalEntry
) {
  entry.priceLine.dispose();
  if (entry.primitive) {
    entry.primitive.dispose();
    entry.series.detachPrimitive(entry.primitive);
  }
  chart.removeSeries(entry.series);
}
export function updateLightweightTechnicalEntry(
  chart: IChartApi,
  pane: IPaneApi<Time>,
  entry: LightweightTechnicalEntry | undefined,
  output: TechnicalRenderOutput,
  options: ReturnType<typeof lightweightTechnicalOutputOptions>,
  alive: () => boolean,
  decorated: Set<string>,
  project?: (value: number) => number | null
): LightweightTechnicalEntry {
  if (!entry) {
    const series =
      output.kind === "histogram"
        ? chart.addSeries(HistogramSeries, options, pane.paneIndex())
        : chart.addSeries(LineSeries, options, pane.paneIndex());
    entry = {
      series,
      kind: output.kind,
      presented: !!output.presentation,
      levels: [],
      levelKey: "",
      priceLine: lightweightTechnicalPriceLine(series)
    };
  }
  if (entry.series.getPane() !== pane) entry.series.moveToPane(pane.paneIndex());
  entry.series.applyOptions(options);
  if (primitiveTechnicalPlot(output)) {
    if (!entry.primitive) {
      entry.primitive = new LightweightTechnicalPrimitive(chart, entry.series, alive);
      entry.series.attachPrimitive(entry.primitive);
    }
    entry.primitive.updatePlot(output, project);
  } else if (entry.primitive) {
    entry.primitive.dispose();
    entry.series.detachPrimitive(entry.primitive);
    delete entry.primitive;
  }
  entry.series.setData(
    output.timestamps.map((timestamp, index) => {
      const time = Math.floor(timestamp / 1000) as UTCTimestamp,
        value = output.values[index];
      if (value == null || !Number.isFinite(value)) return { time };
      const color =
        output.presentation?.geometry.kind === "columns"
          ? output.style.visible
            ? (presentationColor(output.presentation, index) ?? "transparent")
            : "transparent"
          : null;
      return color
        ? { time, value, color: lineColor(color, output.style.opacity) }
        : { time, value };
    })
  );
  entry.priceLine.update(output);
  const levels = output.style.visible
    ? output.levels.filter((price) => {
        const key = `${output.paneKey}:${price}`;
        if (decorated.has(key)) return false;
        decorated.add(key);
        return true;
      })
    : [];
  const levelKey = JSON.stringify(levels);
  if (levelKey !== entry.levelKey) {
    for (const level of entry.levels) entry.series.removePriceLine(level);
    entry.levels = levels.map((price) =>
      entry.series.createPriceLine({
        price,
        color: "#787b8666",
        lineStyle: 2,
        lineWidth: 1,
        axisLabelVisible: false,
        title: ""
      })
    );
    entry.levelKey = levelKey;
  }
  return entry;
}
