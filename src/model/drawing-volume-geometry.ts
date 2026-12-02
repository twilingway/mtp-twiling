import type { Candle, DrawingDraft, DrawingPoint, PixelPoint } from "./types.js";
import { shiftUtcMonths } from "./intervals/calendar.js";
import {
  createStudyGeometry,
  type DrawingDataContext,
  type StudyFill,
  type StudyGeometry,
  type StudyGeometryInput,
  type StudyLabel,
  type StudyStroke
} from "./drawing-study-geometry.js";
import {
  calculateAnchoredVwap,
  calculateVolumeProfile,
  type ProfileCalculation,
  type VolumeSelection,
  type VwapCalculation
} from "./drawing-volume-calculations.js";

const profileCache = new WeakMap<readonly Candle[], Map<string, ProfileCalculation>>();
const vwapCache = new WeakMap<readonly Candle[], Map<string, VwapCalculation>>();
const emptyCandles: readonly Candle[] = [];
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));
const number = (value: number | undefined, fallback: number, low: number, high: number) =>
  Number.isFinite(value) ? clamp(value!, low, high) : fallback;
const validPoint = (point: PixelPoint | null | undefined): point is PixelPoint =>
  !!point && [point.x, point.y].every((n) => Number.isFinite(n) && Math.abs(n) <= 1e9);

/** Cache market arithmetic by immutable candle identity; pan/zoom only reprojects the result. */
function cached<T>(
  cache: WeakMap<readonly Candle[], Map<string, T>>,
  data: readonly Candle[],
  key: string,
  calculate: () => T
): T {
  const last = data.at(-1);
  const stamp = `${data.length}:${data[0]?.timestamp}:${last?.timestamp}:${last?.open}:${last?.high}:${last?.low}:${last?.close}:${last?.volume}`;
  const fullKey = `${stamp}/${key}`;
  let entries = cache.get(data);
  if (!entries) {
    entries = new Map();
    cache.set(data, entries);
  }
  const existing = entries.get(fullKey);
  if (existing) return existing;
  const result = calculate();
  if (entries.size >= 24) entries.delete(entries.keys().next().value!);
  entries.set(fullKey, result);
  return result;
}

function barEnd(timestamp: number, context: DrawingDataContext): number {
  const { intervalMs, timeframe } = context;
  if (intervalMs && intervalMs > 0) return timestamp + intervalMs - 1;
  const months = timeframe?.match(/^(\d+)M$/);
  return months ? shiftUtcMonths(timestamp, Number(months[1])) - 1 : timestamp;
}

function unavailableText(result: VolumeSelection): string {
  if (result.reason === "no-volume") return "Нет доступного объёма";
  if (result.reason === "limit") return "Диапазон превышает лимит расчёта";
  if (result.reason === "invalid-data") return "Некорректные данные OHLCV";
  return "Исходные свечи не загружены";
}

function labelPoint(input: StudyGeometryInput, point?: PixelPoint): PixelPoint {
  return {
    x: clamp(point?.x ?? 8, 8, Math.max(8, input.width - 8)),
    y: clamp(point?.y ?? 24, 24, Math.max(24, input.height - 24))
  };
}

function wrapLabel(text: string, maximum: number): string {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (line && line.length + word.length + 1 > maximum) {
      lines.push(line);
      line = word;
    } else line += `${line ? " " : ""}${word}`;
  }
  if (line) lines.push(line);
  return lines.join("\n");
}

function resultStatus(
  input: StudyGeometryInput,
  result: VolumeSelection,
  profile: boolean
): StudyGeometry["status"] {
  if (result.status === "unavailable")
    return { kind: "unavailable", text: unavailableText(result) };
  if (profile && input.context.profileStatus === "loading")
    return { kind: "loading", text: "Загрузка младших свечей" };
  if (result.status === "partial" || (profile && input.context.profileStatus === "partial"))
    return { kind: "partial", text: "Неполная загруженная история" };
  if (profile && input.context.profileStatus === "unavailable")
    return { kind: "partial", text: "Младшие свечи недоступны; оценка по графику" };
  return undefined;
}

/** Contour and editing controls reuse one cached VWAP, including unavailable results. */
export function drawingVwapCalculation(drawing: DrawingDraft, context: DrawingDataContext) {
  const anchor = drawing.points[0];
  if (!anchor) return null;
  const data = context.candles ?? emptyCandles;
  const source = drawing.settings?.study?.source ?? "hlc3";
  return cached(vwapCache, data, `${anchor.timestamp}/${source}`, () =>
    calculateAnchoredVwap(data, { from: anchor.timestamp }, source)
  );
}

function vwapGeometry(input: StudyGeometryInput): StudyGeometry {
  const result = drawingVwapCalculation(input.drawing, input.context)!;
  const strokes: StudyStroke[] = [],
    labels: StudyLabel[] = [];
  const stride = Math.max(1, Math.ceil(result.points.length / 4096));
  let path: PixelPoint[] = [];
  const flush = () => {
    if (path.length > 1) strokes.push({ points: path, color: input.style.color });
    path = [];
  };
  for (let index = 0; index < result.points.length; index += stride) {
    const point = input.project(result.points[index]!);
    if (validPoint(point)) path.push(point);
    else flush();
  }
  const finalPoint = result.points.at(-1);
  const final = finalPoint && input.project(finalPoint);
  if (validPoint(final) && (path.at(-1)?.x !== final.x || path.at(-1)?.y !== final.y))
    path.push(final);
  flush();
  // A single real positive-volume bar is a valid VWAP, shown as a short local mark.
  if (result.points.length === 1 && validPoint(final))
    strokes.push({
      points: [
        { x: final.x - 3, y: final.y },
        { x: final.x + 3, y: final.y }
      ]
    });
  if (finalPoint && validPoint(final) && input.style.labels)
    labels.push({
      point: final,
      text: `VWAP ${input.context.formatPrice?.(finalPoint.value) ?? finalPoint.value.toPrecision(6)}`,
      align: "right",
      vertical: "bottom"
    });
  const status = resultStatus(input, result, false);
  if (status)
    labels.push({ point: labelPoint(input, input.points[0]), text: status.text, color: "#d8d8d8" });
  return createStudyGeometry(strokes, [], labels, input.points, status);
}

/** Contour and editing controls share exactly the same observed profile calculation. */
export function drawingProfileCalculation(drawing: DrawingDraft, context: DrawingDataContext) {
  const anchor = drawing.points[0];
  if (!anchor) return null;
  const settings = drawing.settings?.study;
  const fixed = drawing.name === "fixedRangeVolumeProfile";
  const second = drawing.points[1] ?? anchor;
  const from = fixed ? Math.min(anchor.timestamp, second.timestamp) : anchor.timestamp;
  const last = context.candles?.at(-1);
  const end =
    fixed && !settings?.profileExtendRight
      ? Math.max(anchor.timestamp, second.timestamp)
      : (last?.timestamp ?? anchor.timestamp);
  const fullBarEnd = barEnd(end, context);
  const finer = !!context.profileCandles?.length;
  const data = finer ? context.profileCandles! : (context.candles ?? emptyCandles);
  const sourceTimeframe = finer ? context.profileTimeframe : context.timeframe;
  const sourceMonths = sourceTimeframe?.match(/^(\d+)M$/);
  const sourceLast = data.at(-1)?.timestamp;
  const intervalMs =
    (finer ? context.profileIntervalMs : context.intervalMs) ??
    (sourceMonths && sourceLast !== undefined
      ? shiftUtcMonths(sourceLast, Number(sourceMonths[1])) - sourceLast
      : null);
  // Only an explicitly open chart bar may end at the latest observed finer bar.
  // Its future suffix is not missing history; unknown/closed bars retain full coverage checks.
  const to =
    finer &&
    context.profileStatus === "ready" &&
    last?.confirmed === false &&
    end === last.timestamp &&
    sourceLast !== undefined &&
    sourceLast >= last.timestamp &&
    intervalMs !== null &&
    intervalMs > 0
      ? Math.min(fullBarEnd, sourceLast + intervalMs - 1)
      : fullBarEnd;
  const options = {
    from,
    to,
    intervalMs,
    rows: settings?.profileRows ?? 24,
    valueAreaPercent: settings?.valueAreaPercent ?? 70,
    priceStep: context.priceStep ?? null
  };
  const key = `${from}/${to}/${options.intervalMs}/${options.rows}/${options.valueAreaPercent}/${options.priceStep}`;
  const result = cached(profileCache, data, key, () => calculateVolumeProfile(data, options));
  return { result, from, end, sourceTimeframe };
}

function profileGeometry(input: StudyGeometryInput, anchor: DrawingPoint): StudyGeometry {
  const settings = input.drawing.settings?.study;
  const fixed = input.drawing.name === "fixedRangeVolumeProfile";
  const second = input.drawing.points[1] ?? anchor;
  const { result, from, end, sourceTimeframe } = drawingProfileCalculation(
    input.drawing,
    input.context
  )!;
  const strokes: StudyStroke[] = [],
    fills: StudyFill[] = [],
    labels: StudyLabel[] = [];
  const status = resultStatus(input, result, true);
  const mode = settings?.profileMode ?? "total";
  const placement = settings?.profilePlacement ?? "right";
  const percentage = number(settings?.profileWidthPercent, 40, 1, 100) / 100;
  const extendedPoint =
    fixed && settings?.profileExtendRight
      ? input.project({ timestamp: end, value: second.value })
      : undefined;
  const x1 = input.points[0]?.x ?? 8,
    x2 = input.points[1]?.x ?? x1;
  const left = fixed ? Math.min(x1, x2) : 8;
  const right = fixed
    ? Math.max(x1, x2, validPoint(extendedPoint) ? extendedPoint.x : x2)
    : input.width - 8;
  const baseline = placement === "left" ? left : right;
  const available = fixed ? Math.max(24, right - left) : Math.max(24, input.width - 16);
  const maxWidth = Math.min(Math.max(8, input.width - 16), available * percentage);
  const direction = placement === "left" ? 1 : -1;
  const maximum = Math.max(
    0,
    ...result.rows.map((row) =>
      mode === "delta" ? Math.abs(row.upVolume - row.downVolume) : row.volume
    )
  );
  const price = (value: number) =>
    input.context.formatPrice?.(value) ?? Number(value.toPrecision(6)).toString();
  const projectPrice = (value: number) => input.project({ timestamp: from, value });
  const rect = (
    start: number,
    endX: number,
    top: number,
    bottom: number,
    color: string,
    opacity: number
  ) => {
    if (![start, endX, top, bottom].every(Number.isFinite) || endX === start) return;
    fills.push({
      points: [
        { x: start, y: top },
        { x: endX, y: top },
        { x: endX, y: bottom },
        { x: start, y: bottom }
      ],
      color,
      opacity
    });
  };
  for (const row of result.rows) {
    const a = projectPrice(row.low),
      b = projectPrice(row.high);
    if (!validPoint(a) || !validPoint(b) || !maximum) continue;
    const top = Math.min(a.y, b.y),
      bottom = Math.max(a.y, b.y);
    const opacity =
      row.low >= (result.val ?? Infinity) && row.high <= (result.vah ?? -Infinity) ? 0.75 : 0.35;
    const upWidth = (maxWidth * row.upVolume) / maximum;
    if (mode === "upDown") {
      rect(baseline, baseline + direction * upWidth, top, bottom, "#089981", opacity);
      rect(
        baseline + direction * upWidth,
        baseline + (direction * maxWidth * row.volume) / maximum,
        top,
        bottom,
        "#f23645",
        opacity
      );
    } else {
      const delta = row.upVolume - row.downVolume;
      rect(
        baseline,
        baseline +
          (direction * maxWidth * (mode === "delta" ? Math.abs(delta) : row.volume)) / maximum,
        top,
        bottom,
        mode === "delta" ? (delta >= 0 ? "#089981" : "#f23645") : input.style.color,
        opacity
      );
    }
  }
  for (const [name, value] of [
    ["POC", result.poc],
    ["VAH", result.vah],
    ["VAL", result.val]
  ] as const) {
    if (value === undefined) continue;
    const point = projectPrice(value);
    if (!validPoint(point)) continue;
    strokes.push({
      points: [
        { x: baseline, y: point.y },
        { x: baseline + direction * maxWidth, y: point.y }
      ],
      color: name === "POC" ? input.style.color : "#a5a9b5",
      lineStyle: name === "POC" ? "solid" : "dashed",
      width: name === "POC" ? 2 : 1
    });
    if (input.style.labels)
      labels.push({
        point: { x: baseline, y: point.y },
        text: `${name} ${price(value)}`,
        align: placement === "left" ? "left" : "right",
        vertical: "bottom"
      });
  }
  const precision = `Оценка OHLCV${sourceTimeframe ? ` · ${sourceTimeframe}` : ""}${mode !== "total" ? " · направление свечей, не bid/ask" : ""}`;
  const fontSize = input.style.fontSize ?? 12;
  const maximumCharacters = Math.max(12, Math.floor((input.width - 16) / (fontSize * 0.7)));
  const text = wrapLabel(`${precision}${status ? ` · ${status.text}` : ""}`, maximumCharacters);
  const lines = text.split("\n");
  const textWidth = Math.min(
    input.width - 16,
    Math.max(...lines.map((line) => line.length)) * fontSize * 0.7
  );
  const label = labelPoint(input, { x: baseline, y: input.points[0]?.y ?? 24 });
  label.x =
    placement === "left"
      ? Math.min(label.x, input.width - textWidth - 8)
      : Math.max(label.x, textWidth + 8);
  label.y = Math.min(label.y, Math.max(24, input.height - lines.length * fontSize * 1.3 - 4));
  labels.push({
    point: label,
    text,
    required: true,
    color: "#d8d8d8",
    align: placement === "left" ? "left" : "right",
    vertical: "top",
    background: "#181818"
  });
  return createStudyGeometry(strokes, fills, labels, input.points, status);
}

/** Same pure geometry is used for painting, hit testing and marquee selection. */
export function drawingVolumeGeometry(input: StudyGeometryInput): StudyGeometry | null {
  const name = input.drawing.name;
  if (
    name !== "anchoredVwap" &&
    name !== "fixedRangeVolumeProfile" &&
    name !== "anchoredVolumeProfile"
  )
    return null;
  const anchor = input.drawing.points[0];
  if (!anchor || ![input.width, input.height].every((n) => Number.isFinite(n) && n > 0 && n <= 1e7))
    return null;
  return name === "anchoredVwap" ? vwapGeometry(input) : profileGeometry(input, anchor);
}
