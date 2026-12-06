import { registerFigure, registerOverlay } from "klinecharts";
import type { Chart, OverlayCreateFiguresCallbackParams } from "klinecharts";
import {
  paintDrawingPriceLabels,
  paintDrawingPriceTicks,
  paintDrawingTimeLabels
} from "./drawing-axis-labels.js";
import type { DrawingAxisFrame } from "./drawing-axis-labels.js";

const overlayName = "PERSONAL_DRAWING_AXIS_LABELS";
let registered = false;
type FigureData = { frame: DrawingAxisFrame; width: number; height: number };
function register(): void {
  if (registered) return;
  registered = true;
  for (const [name, draw] of [
    [
      "personalDrawingPrices",
      (ctx: CanvasRenderingContext2D, data: FigureData) =>
        paintDrawingPriceLabels(ctx, data.frame, data.width)
    ],
    [
      "personalDrawingTicks",
      (ctx: CanvasRenderingContext2D, data: FigureData) => paintDrawingPriceTicks(ctx, data.frame)
    ],
    [
      "personalDrawingTimes",
      (ctx: CanvasRenderingContext2D, data: FigureData) =>
        paintDrawingTimeLabels(ctx, data.frame, data.width, data.height)
    ]
  ] as const)
    registerFigure<FigureData, never>({ name, draw, checkEventOn: () => false });
  const figure = (type: string, params: OverlayCreateFiguresCallbackParams) => [
    {
      type,
      attrs: {
        frame: (params.overlay.extendData as () => DrawingAxisFrame)(),
        width: params.bounding.width,
        height: params.bounding.height
      },
      ignoreEvent: true
    }
  ];
  registerOverlay({
    name: overlayName,
    totalStep: 1,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: (params) => figure("personalDrawingTicks", params),
    createYAxisFigures: (params) => figure("personalDrawingPrices", params),
    createXAxisFigures: (params) => figure("personalDrawingTimes", params)
  });
}

export function klineDrawingAxisLabels(
  chart: Pick<Chart, "createOverlay" | "overrideOverlay" | "removeOverlay">,
  frame: () => DrawingAxisFrame,
  frames: () => readonly { paneId: string; frame: () => DrawingAxisFrame }[] = () => [
    { paneId: "candle_pane", frame }
  ]
) {
  const overlays = new Map<string, string>();
  const dispose = () => {
    for (const id of overlays.values()) chart.removeOverlay(id);
    overlays.clear();
  };
  return {
    update() {
      const active = new Set<string>();
      for (const { paneId, frame: current } of frames()) {
        const labels = current().labels;
        if (!labels?.prices.length && !labels?.times.length) continue;
        active.add(paneId);
        register();
        const id = overlays.get(paneId);
        if (id) chart.overrideOverlay({ id, extendData: current });
        else {
          const created = chart.createOverlay(
            {
              name: overlayName,
              lock: true,
              zLevel: 9999,
              points: [{ dataIndex: 0, value: 0 }],
              extendData: current
            },
            paneId
          );
          if (typeof created === "string") overlays.set(paneId, created);
        }
      }
      for (const [paneId, id] of overlays)
        if (!active.has(paneId)) {
          chart.removeOverlay(id);
          overlays.delete(paneId);
        }
    },
    clearLower() {
      for (const [paneId, id] of overlays)
        if (paneId.startsWith("technical:")) {
          chart.removeOverlay(id);
          overlays.delete(paneId);
        }
    },
    dispose
  };
}
