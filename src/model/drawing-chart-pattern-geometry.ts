import type { PixelPoint } from "./types.js";
import {
  CHART_PATTERN_TOOLS,
  isChartPatternTool,
  type ChartPatternTool
} from "./drawing-chart-pattern-types.js";
import type {
  StudyFill,
  StudyGeometry,
  StudyGeometryInput,
  StudyLabel
} from "./drawing-study-geometry.js";
import { drawingCycleGeometry } from "./drawing-cycle-geometry.js";
import {
  DEFAULT_ELLIOTT_DEGREE,
  ELLIOTT_DEGREES,
  elliottLabelPresentation
} from "./drawing-elliott-labels.js";
import {
  clippedPatternStroke,
  finishChartPattern,
  intersectPatternLines,
  isFinitePixel,
  patternPriceRatio
} from "./drawing-chart-pattern-metrics.js";

const waveLabels: Partial<Record<ChartPatternTool, readonly string[]>> = {
  elliottImpulse: ["0", "1", "2", "3", "4", "5"],
  elliottCorrection: ["0", "A", "B", "C"],
  elliottTriangle: ["0", "A", "B", "C", "D", "E"],
  elliottDoubleCombo: ["0", "W", "X", "Y"],
  elliottTripleCombo: ["0", "W", "X", "Y", "X", "Z"]
};
const middle = (a: PixelPoint, b: PixelPoint): PixelPoint => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2
});

function vertexLabels(input: StudyGeometryInput, names: readonly string[]): StudyLabel[] {
  const points = input.points;
  return points.flatMap((point, index) => {
    const text = names[index];
    if (!text) return [];
    const neighbours = [points[index - 1], points[index + 1]].filter(isFinitePixel);
    const upper =
      neighbours.length > 0 &&
      point.y <= neighbours.reduce((sum, item) => sum + item.y, 0) / neighbours.length;
    return [
      {
        point: { x: point.x, y: point.y + (upper ? -5 : 5) },
        text,
        color: input.style.textColor ?? "#ffffff",
        background: input.style.color,
        backgroundRadius: 4,
        align: "center" as const,
        vertical: upper ? ("bottom" as const) : ("top" as const)
      }
    ];
  });
}
function polygon(input: StudyGeometryInput, points: PixelPoint[]): StudyFill | null {
  if (!points.every(isFinitePixel)) return null;
  const color = input.drawing.settings?.study?.fillColor;
  return { points, ...(color === undefined ? {} : { color }) };
}
function priceRatios(
  input: StudyGeometryInput,
  ratios: { numerator: number; denominator: number; a: number; b: number }[],
  digits = 3
): { labels: StudyLabel[]; undefinedRatio: boolean } {
  let undefinedRatio = false;
  const labels = ratios.map(({ numerator, denominator, a, b }) => {
    const value = patternPriceRatio(numerator, denominator, digits);
    if (value === null) undefinedRatio = true;
    const point = middle(input.points[a]!, input.points[b]!);
    return {
      point,
      text: value === null ? "—" : String(value),
      color: input.style.textColor ?? "#ffffff",
      align: "center" as const,
      vertical: "middle" as const,
      background: input.style.color,
      backgroundRadius: 4
    };
  });
  return { labels, undefinedRatio };
}
function harmonicPattern(input: StudyGeometryInput): StudyGeometry {
  const values = input.drawing.points.map((point) => point.value),
    points = input.points;
  const strokes = clippedPatternStroke(points, input, { lineStyle: "solid" }),
    fills: StudyFill[] = [];
  const xabcd = input.drawing.name !== "abcdPattern";
  const labels = vertexLabels(input, xabcd ? ["X", "A", "B", "C", "D"] : ["A", "B", "C", "D"]);
  const movement = (end: number, start: number): number => values[end]! - values[start]!;
  const ratios = xabcd
    ? [
        { numerator: movement(2, 1), denominator: movement(1, 0), a: 0, b: 2 },
        { numerator: movement(3, 2), denominator: movement(2, 1), a: 1, b: 3 },
        { numerator: movement(4, 3), denominator: movement(3, 2), a: 2, b: 4 },
        { numerator: movement(4, 1), denominator: movement(1, 0), a: 0, b: 4 }
      ]
    : [
        { numerator: movement(2, 1), denominator: movement(1, 0), a: 0, b: 2 },
        { numerator: movement(3, 2), denominator: movement(2, 1), a: 1, b: 3 }
      ];
  if (input.drawing.name === "cypherPattern") {
    ratios[1] = { numerator: movement(3, 0), denominator: movement(1, 0), a: 1, b: 3 };
    ratios[3] = { numerator: movement(4, 3), denominator: movement(0, 3), a: 0, b: 4 };
  }
  const guides = xabcd
    ? [
        [0, 2],
        [1, 3],
        [2, 4],
        [0, 4]
      ]
    : [
        [0, 2],
        [1, 3]
      ];
  for (const [a, b] of guides)
    if (points[a!] && points[b!])
      strokes.push(
        ...clippedPatternStroke([points[a!]!, points[b!]!], input, {
          lineStyle: "dotted",
          width: xabcd ? 1 : input.style.width
        })
      );
  if (xabcd)
    for (const indices of [
      [0, 1, 2],
      [2, 3, 4]
    ]) {
      if (!indices.every((index) => points[index])) continue;
      const fill = polygon(
        input,
        indices.map((index) => points[index]!)
      );
      if (fill) fills.push(fill);
    }
  const metrics = priceRatios(
    input,
    ratios.filter((_, index) => points.length >= (xabcd ? [3, 4, 5, 5] : [3, 4])[index]!)
  );
  return finishChartPattern(
    input,
    strokes,
    fills,
    [...labels, ...metrics.labels],
    metrics.undefinedRatio
      ? { kind: "partial", text: "Отношение недоступно: нулевое ценовое движение" }
      : undefined
  );
}

function screenIntersection(
  a: PixelPoint,
  b: PixelPoint,
  c: PixelPoint,
  d: PixelPoint
): PixelPoint | null {
  const point = intersectPatternLines(
    { x: a.x, value: a.y },
    { x: b.x, value: b.y },
    { x: c.x, value: c.y },
    { x: d.x, value: d.y }
  );
  return point ? { x: point.x, y: point.value } : null;
}
function onSegment(point: PixelPoint | null, a: PixelPoint, b: PixelPoint): point is PixelPoint {
  if (!point) return false;
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const ratio = Math.abs(dx) >= Math.abs(dy) ? (point.x - a.x) / dx : (point.y - a.y) / dy;
  return Number.isFinite(ratio) && ratio >= -1e-8 && ratio <= 1 + 1e-8;
}
function lineAtX(a: PixelPoint, b: PixelPoint, x: number): PixelPoint | null {
  const dx = b.x - a.x;
  if (Math.abs(dx) < 1e-10) return null;
  const result = { x, y: a.y + ((b.y - a.y) * (x - a.x)) / dx };
  return isFinitePixel(result) ? result : null;
}
function headAndShoulders(input: StudyGeometryInput): StudyGeometry {
  const points = input.points,
    strokes = clippedPatternStroke(points, input, { lineStyle: "solid" }),
    fills: StudyFill[] = [];
  const labels = vertexLabels(input, ["", "Левое плечо", "", "Голова", "", "Правое плечо", ""]);
  if (points.length < 5) return finishChartPattern(input, strokes, fills, labels);
  const a = points[2]!,
    b = points[4]!;
  const leftCross = screenIntersection(points[0]!, points[1]!, a, b);
  const rightCross = points.length > 6 ? screenIntersection(points[5]!, points[6]!, a, b) : null;
  const left = onSegment(leftCross, points[0]!, points[1]!) ? leftCross : null;
  const right =
    points.length > 6 && onSegment(rightCross, points[5]!, points[6]!) ? rightCross : null;
  const neckLeft = left ?? lineAtX(a, b, 0) ?? a;
  const neckRight = right ?? (points.length > 6 ? lineAtX(a, b, input.width) : b) ?? b;
  strokes.push(
    ...clippedPatternStroke([neckLeft, neckRight], input, { lineStyle: "dotted", width: 1 })
  );
  const regions = [[a, points[3]!, b]];
  if (left) regions.push([left, points[1]!, a]);
  if (right) regions.push([b, points[5]!, right]);
  for (const region of regions) {
    const fill = polygon(input, region);
    if (fill) fills.push(fill);
  }
  return finishChartPattern(
    input,
    strokes,
    fills,
    labels,
    Math.abs(b.x - a.x) < 1e-10
      ? { kind: "partial", text: "Продление вертикальной линии шеи недоступно" }
      : undefined
  );
}

function trianglePattern(input: StudyGeometryInput): StudyGeometry {
  const points = input.points,
    strokes = clippedPatternStroke(points, input, { lineStyle: "solid" }),
    fills: StudyFill[] = [];
  const labels = vertexLabels(input, ["A", "B", "C", "D"]);
  if (points.length < 4) return finishChartPattern(input, strokes, fills, labels);
  const a = points[0]!,
    b = points[1]!,
    c = points[2]!,
    d = points[3]!;
  const dx1 = c.x - a.x,
    dx2 = d.x - b.x;
  const apex =
    Math.abs(dx1) < 1 || Math.abs(dx2) < 1 || Math.abs((c.y - a.y) / dx1 - (d.y - b.y) / dx2) < 1e-6
      ? null
      : screenIntersection(a, c, b, d);
  if (!apex) {
    for (const edge of [
      [a, c],
      [b, d]
    ])
      strokes.push(...clippedPatternStroke(edge, input, { lineStyle: "dotted", width: 1 }));
    return finishChartPattern(input, strokes, fills, labels, {
      kind: "unavailable",
      text: "Вершина недоступна: вырожденные или параллельные границы"
    });
  }
  const left = Math.min(...points.map((point) => point.x)),
    right = Math.max(...points.map((point) => point.x));
  const baselineX = apex.x < left ? right : left,
    upper = lineAtX(a, c, baselineX),
    lower = lineAtX(b, d, baselineX);
  if (!upper || !lower)
    return finishChartPattern(input, strokes, fills, labels, {
      kind: "unavailable",
      text: "Границы треугольника недоступны"
    });
  const border = [upper, apex, lower, upper];
  strokes.push(...clippedPatternStroke(border, input, { lineStyle: "dotted", width: 1 }));
  const fill = polygon(input, [upper, apex, lower]);
  if (fill) fills.push(fill);
  return finishChartPattern(input, strokes, fills, labels);
}

function threeDrives(input: StudyGeometryInput): StudyGeometry {
  const p = input.drawing.points.map((point) => point.value),
    strokes = clippedPatternStroke(input.points, input, { lineStyle: "solid" });
  const ratios = priceRatios(
    input,
    [
      { numerator: p[3]! - p[2]!, denominator: p[2]! - p[1]!, a: 1, b: 3 },
      { numerator: p[5]! - p[4]!, denominator: p[4]! - p[3]!, a: 3, b: 5 }
    ].filter((_, index) => input.points.length >= (index === 0 ? 4 : 6)),
    2
  );
  for (const [a, b] of [
    [1, 3],
    [3, 5]
  ])
    if (input.points[a!] && input.points[b!])
      strokes.push(
        ...clippedPatternStroke([input.points[a!]!, input.points[b!]!], input, {
          lineStyle: "dotted",
          width: 1
        })
      );
  return finishChartPattern(
    input,
    strokes,
    [],
    ratios.labels,
    ratios.undefinedRatio
      ? { kind: "partial", text: "Отношение движений недоступно: нулевое движение" }
      : undefined
  );
}

function elliottWave(
  input: StudyGeometryInput,
  name: ChartPatternTool,
  wave: readonly string[]
): StudyGeometry {
  const degreeValue = input.drawing.settings?.study?.waveDegree ?? DEFAULT_ELLIOTT_DEGREE;
  const degree = ELLIOTT_DEGREES[degreeValue] ?? ELLIOTT_DEGREES[DEFAULT_ELLIOTT_DEGREE]!;
  const secondDirection = input.points[2]
    ? Math.sign(input.points[2].y - input.points[1]!.y) || 1
    : -Math.sign(input.points[1]!.y - input.points[0]!.y) || 1;
  const labels = input.points.flatMap((point, index): StudyLabel[] => {
    if (
      (index === 0 && !input.selected && !input.preview) ||
      (input.preview && index === input.points.length - 1)
    )
      return [];
    const side = secondDirection * (index % 2 === 0 ? 1 : -1);
    return [
      {
        ...elliottLabelPresentation(name, wave[index]!, degreeValue),
        point: { x: point.x, y: point.y + side * (10 + degree.circleDiameter / 2) },
        align: "center",
        vertical: "middle",
        italic: false,
        color: input.style.color
      }
    ];
  });
  return finishChartPattern(
    input,
    input.drawing.settings?.study?.showWave === false
      ? []
      : clippedPatternStroke(input.points, input, { lineStyle: "solid" }),
    [],
    labels
  );
}

export function drawingChartPatternGeometry(input: StudyGeometryInput): StudyGeometry | null {
  const name = input.drawing.name;
  if (!isChartPatternTool(name)) return null;
  const count = CHART_PATTERN_TOOLS[name].count;
  if (
    input.points.length !== input.drawing.points.length ||
    !input.points.every(isFinitePixel) ||
    !input.drawing.points.every(
      (point) => Number.isFinite(point.timestamp) && Number.isFinite(point.value)
    ) ||
    ![input.width, input.height].every((value) => Number.isFinite(value) && value >= 0)
  )
    return finishChartPattern(input, [], [], [], {
      kind: "unavailable",
      text: "Проекция паттерна недоступна"
    });
  if (input.points.length < 2 || input.points.length > count)
    return finishChartPattern(input, clippedPatternStroke(input.points, input), [], [], {
      kind: input.points.length < count ? "partial" : "unavailable",
      text: `Задайте ${count} опорных точек`
    });
  const cycle = drawingCycleGeometry(input);
  if (cycle) return cycle;
  const wave = waveLabels[name];
  if (wave) return elliottWave(input, name, wave);
  if (name === "headAndShoulders") return headAndShoulders(input);
  if (name === "trianglePattern") return trianglePattern(input);
  if (name === "threeDrivesPattern") return threeDrives(input);
  return harmonicPattern(input);
}
