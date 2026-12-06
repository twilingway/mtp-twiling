import { LineSeries } from "lightweight-charts";
import type { IChartApi, ISeriesApi, Logical, UTCTimestamp } from "lightweight-charts";
import { lightweightMtp } from "../model/mtp.js";
import type { MtpModel, MtpPrimitive } from "../model/mtp.js";
import { MtpLayerModel } from "../model/mtp-layer.js";
import type { ChartSettings, IndicatorFlags, IndicatorKey, MtpKey } from "../model/types.js";
import { orderedLegacyIndicators } from "../model/indicator-order.js";
import type { LightweightMainSeries } from "./lightweight-main-series.js";

type OrderedSeries = { setSeriesOrder(index: number): void };
export interface LegacyOrderEntry {
  key: IndicatorKey;
  series: OrderedSeries;
}

/** Explicit custom order gives each MTP group a native carrier alongside MA/EMA/VOL. */
export function lightweightLegacyOrder(
  chart: IChartApi,
  primary: LightweightMainSeries,
  model: MtpModel,
  container: HTMLElement,
  settings: ChartSettings,
  flags: IndicatorFlags,
  legacyEntries: readonly LegacyOrderEntry[]
) {
  const projection = {
    timeScale: () => ({
      getVisibleLogicalRange: () => chart.timeScale().getVisibleLogicalRange(),
      logicalToCoordinate: (index: number) =>
        chart.timeScale().logicalToCoordinate(index as Logical)
    })
  };
  if (!settings.indicatorOrder) return lightweightMtp(projection, primary, model, container);
  const keys = orderedLegacyIndicators(settings),
    active = keys.filter(
      (key): key is MtpKey =>
        key.startsWith("mtp") && (flags.mtpAll ? key === "mtpAll" : key !== "mtpAll" && flags[key])
    ),
    layers: {
      model: MtpLayerModel;
      series: ISeriesApi<"Line">;
      raster: ReturnType<typeof lightweightMtp>;
    }[] = [];
  for (const key of active) {
    const view = new MtpLayerModel(model, key),
      series = chart.addSeries(LineSeries, {
        color: "transparent",
        lineVisible: false,
        crosshairMarkerVisible: false,
        lastValueVisible: false,
        priceLineVisible: false
      });
    const attached = new Map<MtpPrimitive, MtpPrimitive>();
    const raster = lightweightMtp(
      projection,
      {
        priceToCoordinate: (price) => primary.priceToCoordinate(price),
        priceScale: () => primary.priceScale(),
        attachPrimitive(primitive) {
          const foreground: MtpPrimitive = {
            ...primitive,
            paneViews: () =>
              primitive.paneViews().map((pane) => ({
                ...pane,
                renderer: () => {
                  const renderer = pane.renderer();
                  return { draw: (target) => renderer.drawBackground(target), drawBackground() {} };
                }
              }))
          };
          attached.set(primitive, foreground);
          series.attachPrimitive(foreground);
        },
        detachPrimitive(primitive) {
          const foreground = attached.get(primitive);
          if (foreground) series.detachPrimitive(foreground);
          attached.delete(primitive);
        }
      },
      view,
      container
    );
    layers.push({ model: view, series, raster });
  }
  const entries = [
    ...legacyEntries,
    ...layers.map((layer, index) => ({ key: active[index]!, series: layer.series }))
  ];
  let position = 0;
  for (const key of keys)
    for (const entry of entries.filter((entry) => entry.key === key))
      entry.series.setSeriesOrder(position++);
  primary.setSeriesOrder(position);
  return {
    forceRender: () => layers.forEach((layer) => layer.raster.forceRender()),
    pending: () => layers.some((layer) => layer.raster.pending()),
    workerStatus: () => layers[0]?.raster.workerStatus(),
    update() {
      for (const layer of layers) {
        layer.model.sync();
        const first = model.data[0],
          last = model.data.at(-1),
          endpoints = first && last ? (first === last ? [first] : [first, last]) : [];
        layer.series.setData(
          endpoints.map((bar) => ({
            time: Math.floor(bar.timestamp / 1000) as UTCTimestamp,
            value: bar.close
          }))
        );
        layer.raster.update();
      }
    },
    destroy() {
      for (const layer of layers) {
        layer.raster.destroy();
        chart.removeSeries(layer.series);
      }
    }
  };
}
