import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { normalizeSelectionBox, selectDrawingsInBox } = load("model/drawing-selection.ts");
const { drawingGeometry } = load("model/drawing-model.ts");
const { visibleSegment } = load("model/drawing-screen-geometry.ts");
const project = ({ timestamp, value }) => ({ x: timestamp, y: value });
const point = (x, y) => ({ timestamp: x, value: y });
const drawing = (id, name, points, settings = {}) => ({
  id,
  name,
  points: points.map(([x, y]) => point(x, y)),
  settings: { textEnabled: false, ...settings }
});
const box = (left, top, right, bottom) => ({ left, top, right, bottom });
const select = (items, area, projector = project) =>
  selectDrawingsInBox(items, area, projector, 600, 400);

test("marquee normalization reverses and clips the drag without accepting invalid or empty areas", () => {
  assert.deepEqual(normalizeSelectionBox({ x: 700, y: 450 }, { x: -10, y: 10 }, 600, 400), {
    left: 0,
    top: 10,
    right: 600,
    bottom: 400
  });
  for (const [start, end, width, height] of [
    [{ x: 10, y: 10 }, { x: 10, y: 10 }, 600, 400],
    [{ x: -10, y: 10 }, { x: -5, y: 100 }, 600, 400],
    [{ x: NaN, y: 0 }, { x: 20, y: 20 }, 600, 400],
    [{ x: 0, y: 0 }, { x: Infinity, y: 20 }, 600, 400],
    [{ x: 0, y: 0 }, { x: 20, y: 20 }, 0, 400],
    [{ x: 0, y: 0 }, { x: 20, y: 20 }, 600, -1],
    [{ x: 0, y: 0 }, { x: 20, y: 20 }, Infinity, 400]
  ])
    assert.equal(normalizeSelectionBox(start, end, width, height), null);
});

test("lines crossing the marquee are selected with both endpoints outside, unlike a nearby diagonal", () => {
  const items = [
    drawing("crossing", "segment", [
      [0, 100],
      [500, 100]
    ]),
    drawing("diagonal-miss", "segment", [
      [10, 10],
      [200, 130]
    ]),
    drawing("vertical", "verticalStraightLine", [[110, 0]]),
    drawing("ray", "rayLine", [
      [0, 100],
      [10, 100]
    ])
  ];
  assert.deepEqual(select(items, box(100, 90, 120, 110)), ["crossing", "vertical", "ray"]);
  assert.deepEqual(select([items[1]], box(100, 10, 120, 30)), []);
  assert.deepEqual(
    select(
      [
        drawing("point-line", "segment", [
          [105, 100],
          [105, 100]
        ])
      ],
      box(100, 90, 120, 110)
    ),
    ["point-line"]
  );
});

test("rectangle and closed shape interiors count only when their visible fill exists", () => {
  const rectangle = drawing("rectangle", "rectangle", [
    [50, 50],
    [250, 250]
  ]);
  const triangle = drawing("triangle", "triangle", [
    [50, 50],
    [250, 50],
    [150, 250]
  ]);
  const area = box(140, 90, 160, 110);
  assert.deepEqual(select([rectangle, triangle], area), ["rectangle", "triangle"]);
  for (const settings of [{ fill: false }, { opacity: 0 }]) {
    assert.deepEqual(
      select(
        [
          { ...rectangle, settings },
          { ...triangle, settings }
        ],
        area
      ),
      []
    );
  }
  assert.deepEqual(select([{ ...rectangle, settings: { fill: false } }], box(40, 100, 60, 120)), [
    "rectangle"
  ]);
});

test("circle and arc selection uses the curved boundary and respects empty interiors", () => {
  const circle = drawing(
    "circle",
    "circle",
    [
      [150, 150],
      [200, 150]
    ],
    { fill: false }
  );
  assert.deepEqual(select([circle], box(145, 145, 155, 155)), []);
  assert.deepEqual(select([circle], box(190, 140, 210, 160)), ["circle"]);
  assert.deepEqual(select([circle], box(191, 191, 199, 199)), [], "bounding box corner is empty");
  const arc = drawing(
    "arc",
    "arc",
    [
      [50, 150],
      [250, 150],
      [150, 50]
    ],
    { fill: false }
  );
  const geometry = drawingGeometry(arc, project, 600, 400);
  const middle =
    geometry.shape.paths[0].points[Math.floor(geometry.shape.paths[0].points.length / 2)];
  assert.deepEqual(select([arc], box(middle.x - 3, middle.y - 3, middle.x + 3, middle.y + 3)), [
    "arc"
  ]);
  assert.deepEqual(select([arc], box(145, 130, 155, 140)), []);
  assert.deepEqual(select([{ ...arc, settings: { fill: true } }], box(145, 130, 155, 140)), [
    "arc"
  ]);
});

test("annotations select body, marker, caption and outline without selecting empty combined bounds", () => {
  const note = drawing(
    "note",
    "note",
    [
      [50, 50],
      [300, 180]
    ],
    {
      text: "Note",
      annotation: { width: 100, height: 40 }
    }
  );
  assert.deepEqual(select([note], box(310, 185, 320, 195)), ["note"]);
  assert.deepEqual(select([note], box(150, 160, 160, 170)), [], "empty combined-bounds corner");
  const pin = drawing("pin", "pin", [[100, 120]], { text: "Hidden pin tooltip" });
  assert.deepEqual(select([pin], box(95, 98, 105, 108)), ["pin"]);
  assert.deepEqual(select([pin], box(90, 30, 110, 40)), [], "unopened pin text is not rendered");
  const callout = drawing(
    "callout",
    "callout",
    [
      [50, 100],
      [300, 200]
    ],
    {
      text: "Callout",
      annotation: { width: 100, height: 40 }
    }
  );
  const layout = drawingGeometry(callout, project, 600, 400).annotation;
  const tail = layout.outline.find((entry) => entry.x === 50 && entry.y === 100);
  assert.deepEqual(select([callout], box(tail.x - 2, tail.y - 2, tail.x + 2, tail.y + 2)), [
    "callout"
  ]);
  assert.deepEqual(select([callout], box(60, 200, 70, 210)), []);
  const priceNote = drawing(
    "price",
    "priceNote",
    [
      [50, 250],
      [250, 250]
    ],
    {
      text: "Caption",
      textEnabled: true
    }
  );
  const caption = drawingGeometry(priceNote, project, 600, 400).annotation.text[0];
  assert.deepEqual(
    select([priceNote], box(caption.x - 2, caption.y + 2, caption.x + 2, caption.y + 5)),
    ["price"]
  );
});

test("analytical fills preserve circle holes and Fibonacci bands select their filled space", () => {
  const circles = drawing(
    "rings",
    "fibonacciCircles",
    [
      [200, 200],
      [250, 250]
    ],
    {
      trendLine: false,
      levels: [1, 2],
      labels: false,
      fill: true
    }
  );
  assert.deepEqual(select([circles], box(195, 195, 205, 205)), [], "inside the central hole");
  assert.deepEqual(select([circles], box(267, 195, 273, 205)), ["rings"]);
  assert.deepEqual(
    select(
      [{ ...circles, settings: { ...circles.settings, fill: false } }],
      box(267, 195, 273, 205)
    ),
    []
  );
  const fib = drawing(
    "fib",
    "fibonacciLine",
    [
      [100, 100],
      [300, 300]
    ],
    {
      levels: [0, 1],
      trendLine: false,
      fill: true
    }
  );
  assert.deepEqual(select([fib], box(110, 150, 120, 160)), ["fib"]);
  assert.deepEqual(
    select([{ ...fib, settings: { ...fib.settings, fill: false } }], box(110, 150, 120, 160)),
    []
  );
});

test("selection accepts all analytical types through their rendered strokes", () => {
  const tools = [
    "fibonacciChannel",
    "fibonacciTimeZone",
    "fibonacciSpeedResistanceFan",
    "fibonacciTrendTime",
    "fibonacciCircles",
    "fibonacciSpiral",
    "fibonacciSpeedResistanceArcs",
    "fibonacciWedge",
    "pitchfan",
    "gannBox",
    "gannFixedSquare",
    "gannSquare",
    "gannFan"
  ];
  for (const name of tools) {
    const item = drawing(
      name,
      name,
      [
        [150, 150],
        [250, 250],
        [300, 180]
      ],
      { fill: false }
    );
    const geometry = drawingGeometry(item, project, 600, 400);
    const segment = geometry.lines
      .map((line) => visibleSegment(line, 600, 400))
      .find((line) => line && Math.hypot(line[0].x - line[1].x, line[0].y - line[1].y) > 1);
    assert.ok(segment, name);
    const x = (segment[0].x + segment[1].x) / 2;
    const y = (segment[0].y + segment[1].y) / 2;
    assert.deepEqual(select([item], box(x - 2, y - 2, x + 2, y + 2)), [name], name);
  }
});

test("hidden, unavailable and non-finite projections are excluded, deduplicating only actual hits", () => {
  const item = drawing("line", "segment", [
    [0, 100],
    [500, 100]
  ]);
  const area = box(100, 90, 120, 110);
  assert.deepEqual(select([{ ...item, visible: false }, item, item], area), ["line"]);
  for (const projection of [
    () => null,
    () => ({ x: NaN, y: 100 }),
    () => ({ x: 100, y: Infinity })
  ])
    assert.deepEqual(select([item], area, projection), []);
  assert.deepEqual(select([item], box(NaN, 90, 120, 110)), []);
  assert.deepEqual(select([item], box(700, 90, 800, 110)), []);
});
