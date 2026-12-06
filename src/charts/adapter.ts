import type {
  Candle,
  ChartSettings,
  ChartView,
  DrawingPoint,
  DrawingBinding,
  IndicatorFlags,
  IndicatorPaneLayout,
  MarketRow,
  PixelPoint,
  PriceAxisLabelColors,
  Timeframe
} from "../model/types.js";
export { logicalForTime, timeForLogical } from "../model/intervals/projected-time.js";
import type { DisplayPreferences } from "../i18n/preferences.js";
import { chartPriceFormat } from "./price-format.js";
import type { PriceMetadata } from "./price-format.js";
import type { IndicatorCrosshairValue } from "../model/indicator-crosshair-values.js";
import type { CandleCountdownLabel } from "./last-price-label.js";
import type { DrawingAxisLabels } from "./drawing-axis-labels.js";
export type { DrawingAxisLabels } from "./drawing-axis-labels.js";
import type {
  TechnicalCalculationContext,
  TechnicalIndicatorInstance
} from "../model/technical-indicators/types.js";
import type {
  TechnicalPaneLayout,
  TechnicalPaneCaptureContext,
  TechnicalPanePreference
} from "../model/technical-indicator-layout.js";

export interface TechnicalPaneMetric {
  /** price, legacy:volume or the key returned by technicalPaneKey. */
  key: string;
  top: number;
  height: number;
  width: number;
}

export interface TechnicalPaneFocus {
  key: string;
  height: number;
}

/** Projections use absolute CSS coordinates within the chart container. */
export interface DrawingSpace {
  binding?: DrawingBinding;
  key: string;
  generation: number;
  bounds: { left: number; top: number; width: number; height: number };
  precision: number;
  minMove: number;
  pointToPixel(this: void, point: DrawingPoint): PixelPoint | null;
  pixelToPoint(
    this: void,
    x: number,
    y: number,
    options?: { continuousTime?: boolean }
  ): DrawingPoint | null;
}

export type TechnicalSupplementalInputs = Pick<
  TechnicalCalculationContext,
  | "openInterest"
  | "volumeStudies"
  | "correlationHistory"
  | "priceLevelPeriods"
  | "bookerPivotPeriods"
  | "seasonalityHistory"
  | "priceTarget"
  | "autoKeyLevelTrades"
  | "marketBreadth"
> & { readonly instrumentUid?: string };

/** Market times in Unix milliseconds, independent of either native scale's units. */
export type LinkedTimeWindow =
  { kind: "time"; to: number } | { kind: "dateRange"; from: number; to: number };

export interface ChartAdapter {
  source?: { owner: string; viewKey: string; uid: string };
  persistView?: boolean;
  /** Permanently excludes a superseded instance from capture and updates. */
  retired?: boolean;
  setData(data: Candle[], fit: boolean): void;
  updateBar(bar: Candle): void;
  updatePriceFormat?(metadata: PriceMetadata): void;
  setLastPriceLabelColors?(colors: PriceAxisLabelColors | null): void;
  setCandleCountdown?(countdown: CandleCountdownLabel | null): void;
  setDrawingAxisLabels?(labels: DrawingAxisLabels | null): void;
  updateTechnicalInputs?(inputs: TechnicalSupplementalInputs): void;
  updateTechnicalIndicators?(
    instances: readonly TechnicalIndicatorInstance[],
    layout?: readonly TechnicalPanePreference[]
  ): void;
  technicalPaneMetrics?(): readonly TechnicalPaneMetric[];
  getTechnicalIndicatorValues?(timestamp: number): readonly IndicatorCrosshairValue[];
  getTechnicalDataWindowValues?(timestamp: number): readonly IndicatorCrosshairValue[];
  getLegacyIndicatorValues?(timestamp: number): readonly IndicatorCrosshairValue[];
  /** Exact plotted indicator sample in chart-container CSS coordinates, including its pane top. */
  indicatorPointToPixel?(
    timestamp: number,
    instanceId: string,
    outputId: string
  ): PixelPoint | null;
  setTechnicalPaneFocus?(focus: TechnicalPaneFocus | null): void;
  /** Global X-axis location can differ from the price-pane bottom. */
  timeAxisTop?(): number;
  getView(): ChartView | null;
  setView(view: ChartView): void;
  /** Transient range used when replacing the native chart for the same instrument. */
  getManualPriceRange?(): { from: number; to: number } | null;
  setManualPriceRange?(range: { from: number; to: number }): void;
  setLinkedCrosshair?(timestamp: number | null, value?: number): void;
  setInspectionCrosshair?(point: PixelPoint | null): void;
  setLinkedTimeWindow?(window: LinkedTimeWindow): void;
  fit(): void;
  /** Asynchronous indicator raster has not reached the current canvas yet. */
  renderPending?(): boolean;
  zoom?(direction: -1 | 1): void;
  zoomToSelection?(from: DrawingPoint, to: DrawingPoint): void;
  /** Fractional repeat follows beginPan; a missing fraction keeps the one-shot Y freeze. */
  scroll?(direction: -1 | 1, fraction?: number): void;
  resetView?(): void;
  beginViewInteraction?(changed?: boolean, held?: boolean): void;
  endViewInteraction?(held?: boolean): void;
  beginPan?(start?: PixelPoint): void;
  endPan?(): void;
  focusPoints?(points: readonly DrawingPoint[]): void;
  redrawDrawings(): void;
  drawingSpace?(binding?: DrawingBinding): DrawingSpace | null;
  drawingSpaceAt?(x: number, y: number): DrawingSpace | null;
  pointToPixel(point: DrawingPoint): PixelPoint | null;
  pixelToPoint(x: number, y: number, options?: { continuousTime?: boolean }): DrawingPoint | null;
  plotSize(): { width: number; height: number };
  destroy(): void;
}
export interface ChartOptions extends DisplayPreferences {
  onIndicatorValuesChanged?: (() => void) | undefined;
  technicalIndicators?: readonly TechnicalIndicatorInstance[];
  technicalPaneLayout?: readonly TechnicalPanePreference[];
  onTechnicalPaneLayout?:
    ((layout: TechnicalPaneLayout, capture: TechnicalPaneCaptureContext) => void) | undefined;
  onTechnicalPaneMetrics?: ((metrics: readonly TechnicalPaneMetric[]) => void) | undefined;
  onCameraIntent?: (() => void) | undefined;
  onCameraChange?: ((view: ChartView) => void) | undefined;
  onCameraIdle?: ((reason: "unchanged" | "cancelled" | "unavailable") => void) | undefined;
  indicatorPaneLayout?: IndicatorPaneLayout | undefined;
  onIndicatorLayout?: ((layout: IndicatorPaneLayout) => void) | undefined;
  container: HTMLDivElement;
  row: MarketRow;
  timeframe: Timeframe;
  rangeDays: number;
  indicators: IndicatorFlags;
  settings: ChartSettings;
  paint: (
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    project: (point: DrawingPoint) => PixelPoint | null,
    layer: "back" | "front",
    space?: DrawingSpace
  ) => void;
  onNearStart: () => void;
  onCrosshair: (bar: Candle | null) => void;
}
export function movingAverage(
  data: Candle[],
  period: number,
  exponential = false
): { time: number; value: number }[] {
  const result: { time: number; value: number }[] = [];
  let sum = 0,
    ema: number | undefined;
  data.forEach((bar, i) => {
    sum += bar.close;
    if (i >= period) sum -= data[i - period]!.close;
    if (i >= period - 1) {
      ema =
        exponential && ema != null
          ? (bar.close * 2) / (period + 1) + ema * (1 - 2 / (period + 1))
          : sum / period;
      result.push({ time: Math.floor(bar.timestamp / 1000), value: ema });
    }
  });
  return result;
}
export function precision(row: MarketRow): number {
  return chartPriceFormat(row).precision;
}
