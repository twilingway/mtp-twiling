import { sma, ema, assertSeries } from "./primitives.js";
import { bollingerBands, macd, rsi } from "./calculations.js";
import { wma, dema, tema, hma, smma } from "./averages/index.js";
import { momentum, roc, cci } from "./momentum-volume/index.js";
import { bollingerPercentB, bollingerBandwidth, cmo } from "./volatility-momentum/index.js";
import { lsma } from "./channel-average/averages.js";
import { kaufmanAdaptiveMovingAverage } from "./ta-batch-averages.js";
import { scalarMtp } from "./scalar-mtp.js";
import type { NumericSeries, TechnicalIndicatorInstance } from "./types.js";

export const SCALAR_INPUT_INDICATOR_IDS = Object.freeze([
  "mtp",
  "sma",
  "ema",
  "wma",
  "dema",
  "tema",
  "hma",
  "smma",
  "rsi",
  "macd",
  "bollinger-bands",
  "bollinger-percent-b",
  "bollinger-bandwidth",
  "momentum",
  "roc",
  "cci",
  "cmo",
  "lsma",
  "kama"
] as const);

/** Explicit capability registry; a source parameter alone does not establish scalar compatibility. */
export function acceptsIndicatorInput(
  instance: Pick<TechnicalIndicatorInstance, "definitionId" | "params">
): boolean {
  return SCALAR_INPUT_INDICATOR_IDS.some((id) => id === instance.definitionId);
}

/** Dispatches existing numeric kernels directly, without fabricating candles or volume. */
export function calculateScalarIndicator(
  instance: TechnicalIndicatorInstance,
  source: NumericSeries
): Readonly<Record<string, NumericSeries>> {
  assertSeries(source);
  let series: Readonly<Record<string, NumericSeries>>;
  switch (instance.definitionId) {
    case "mtp":
      return scalarMtp(source, instance.params.preset);
    case "sma":
      series = { value: sma(source, instance.params.length) };
      break;
    case "ema":
      series = { value: ema(source, instance.params.length) };
      break;
    case "wma":
      series = { value: wma(source, instance.params.length) };
      break;
    case "dema":
      series = { value: dema(source, instance.params.length) };
      break;
    case "tema":
      series = { value: tema(source, instance.params.length) };
      break;
    case "hma":
      series = { value: hma(source, instance.params.length) };
      break;
    case "smma":
      series = { value: smma(source, instance.params.length) };
      break;
    case "rsi":
      series = { value: rsi(source, instance.params.length) };
      break;
    case "macd":
      series = macd(
        source,
        instance.params.fastLength,
        instance.params.slowLength,
        instance.params.signalLength
      );
      break;
    case "bollinger-bands":
      series = bollingerBands(source, instance.params.length, instance.params.multiplier);
      break;
    case "bollinger-percent-b":
      series = {
        value: bollingerPercentB(source, instance.params.length, instance.params.multiplier)
      };
      break;
    case "bollinger-bandwidth":
      series = bollingerBandwidth(
        source,
        instance.params.length,
        instance.params.multiplier,
        instance.params.expansionLength,
        instance.params.contractionLength
      );
      break;
    case "momentum":
      series = { value: momentum(source, instance.params.length) };
      break;
    case "roc":
      series = { value: roc(source, instance.params.length) };
      break;
    case "cci":
      series = { value: cci(source, instance.params.length) };
      break;
    case "cmo":
      series = { value: cmo(source, instance.params.length) };
      break;
    case "lsma":
      series = { value: lsma(source, instance.params) };
      break;
    case "kama":
      series = { value: kaufmanAdaptiveMovingAverage(source, instance.params) };
      break;
    default:
      throw new RangeError("Indicator does not accept a scalar input");
  }
  return Object.fromEntries(
    Object.entries(series).map(([id, values]) => [
      id,
      values.map((value, index) =>
        source[index] !== null && value !== null && Number.isFinite(value) ? value : null
      )
    ])
  );
}
