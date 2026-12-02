import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { studyDrawingEditControls: controls, editStudyDrawingControl: edit } = load(
  "model/drawing-study-controls.ts"
);
const { drawingGeometry } = load("model/drawing-model.ts");
const { drawingProfileCalculation } = load("model/drawing-volume-geometry.ts");
const point = (timestamp, value) => ({ timestamp, value });
const project = ({ timestamp, value }) => ({ x: timestamp, y: value });
const projection = { pointToPixel: project, pixelToPoint: point };
const drawing = (name, points, study = {}) => ({
  id: "study-controls",
  name,
  points,
  settings: { study }
});
const layout = (drawing, extra = {}) =>
  controls({ drawing, project, width: 800, height: 600, ...extra });
const gesture = (original, target, pointer, extra = {}) => ({
  original,
  target: { kind: "derived", tool: original.name, ...target },
  startPixel: { x: 10, y: 10 },
  currentPixel: project(pointer),
  snappedPoint: pointer,
  projection,
  width: 800,
  height: 600,
  priceStep: 1,
  ...extra
});
const bar = (timestamp, close, volume = 10) => ({
  timestamp,
  open: close - 1,
  high: close + 2,
  low: close - 2,
  close,
  volume,
  confirmed: true
});
const candles = [bar(10, 100), bar(20, 104), bar(30, 101), bar(40, 108)];
const market = { candles, intervalMs: 10, priceStep: 1 };

for (const name of ["longPosition", "shortPosition"]) {
  const original = drawing(name, [
    point(10, 100),
    point(100, name === "longPosition" ? 120 : 80),
    point(77, name === "longPosition" ? 90 : 110)
  ]);
  test(`${name}: four semantic controls do not expose stored stop/target x witnesses`, () => {
    const result = layout(original);
    assert.deepEqual(
      result.map((c) => c.target.role),
      ["entry", "width", "stop", "target"]
    );
    assert.deepEqual(
      result.map((c) => c.pixel),
      [
        project(point(10, 100)),
        project(point(100, 100)),
        project(point(10, original.points[2].value)),
        project(point(10, original.points[1].value))
      ]
    );
    assert.deepEqual(
      result.map((c) => c.shape),
      ["circle", "square", "square", "square"]
    );
    assert.equal(result[1].axisPoint, undefined);
  });
  test(`${name}: entry preserves absolute stop/target and opposite time; each preview uses original`, () => {
    const saved = structuredClone(original);
    const one = edit(gesture(original, { role: "entry" }, point(23, 103.4)));
    const two = edit(gesture(original, { role: "entry" }, point(27, 105.7)));
    assert.deepEqual(one.points, [point(23, 103), ...original.points.slice(1)]);
    assert.deepEqual(two.points, [point(27, 106), ...original.points.slice(1)]);
    assert.deepEqual(original, saved);
    for (const [price, expected] of [
      [-1e4, Math.min(original.points[1].value, original.points[2].value) + 1],
      [1e4, Math.max(original.points[1].value, original.points[2].value) - 1]
    ])
      assert.equal(
        edit(gesture(original, { role: "entry" }, point(23, price))).points[0].value,
        expected
      );
  });
  test(`${name}: width is horizontal, levels are vertical, and unrelated anchors stay fixed`, () => {
    assert.deepEqual(edit(gesture(original, { role: "width" }, point(150, -300))).points, [
      original.points[0],
      { ...original.points[1], timestamp: 150 },
      original.points[2]
    ]);
    assert.deepEqual(edit(gesture(original, { role: "stop" }, point(444, 95))).points, [
      original.points[0],
      original.points[1],
      { ...original.points[2], value: 95 }
    ]);
    assert.deepEqual(edit(gesture(original, { role: "target" }, point(444, 125))).points, [
      original.points[0],
      { ...original.points[1], value: 125 },
      original.points[2]
    ]);
  });
}

test("risk entry cannot invent an instrument tick or cross a range narrower than two ticks", () => {
  const original = drawing("longPosition", [point(10, 100), point(100, 120), point(10, 90)]);
  assert.equal(
    edit(gesture(original, { role: "entry" }, point(20, 105), { priceStep: null })),
    null
  );
  assert.equal(
    edit(gesture(original, { role: "entry" }, original.points[0], { priceStep: null })),
    original
  );
  assert.equal(edit(gesture(original, { role: "entry" }, point(20, 105), { priceStep: 30 })), null);
});

test("Gann Box has four corners and each mixed corner edits only its own coordinate pair", () => {
  for (const anchors of [
    [point(10, 100), point(80, 200)],
    [point(80, 200), point(10, 100)],
    [point(10, 100), point(10, 200)],
    [point(10, 100), point(10, 100)]
  ]) {
    const original = drawing("gannBox", anchors),
      saved = structuredClone(original);
    assert.equal(layout(original).length, 4);
    const expected = [
      [point(25, 150), anchors[1]],
      [anchors[0], point(25, 150)],
      [
        { ...anchors[0], timestamp: 25 },
        { ...anchors[1], value: 150 }
      ],
      [
        { ...anchors[0], value: 150 },
        { ...anchors[1], timestamp: 25 }
      ]
    ];
    for (let index = 0; index < 4; index++) {
      const edited = edit(gesture(original, { role: "corner", index }, point(25, 150)));
      assert.deepEqual(edited.points, expected[index]);
      assert.deepEqual(layout(edited)[index].pixel, { x: 25, y: 150 });
      assert.equal(edited.points.length, 2);
    }
    assert.deepEqual(original, saved);
  }
});

test("Gann Fixed endpoint follows the actual fill diagonal including reverse without changing the contour", () => {
  for (const reverse of [false, true]) {
    const original = {
      ...drawing("gannFixedSquare", [point(30, 100), point(90, 200)]),
      settings: { reverse }
    };
    const geometry = drawingGeometry(original, project, 800, 600);
    const before = structuredClone(geometry);
    const result = layout(original, { geometry, inverse: point });
    assert.equal(result.length, 2);
    assert.deepEqual(result[0].pixel, geometry.analysis.fills[0].points[0]);
    assert.deepEqual(result[1].pixel, geometry.analysis.fills[0].points[2]);
    assert.deepEqual(
      result.map((c) => c.target),
      [
        { kind: "derived", tool: "gannFixedSquare", role: "endpoint", index: 0 },
        { kind: "derived", tool: "gannFixedSquare", role: "endpoint", index: 1 }
      ]
    );
    for (const index of [0, 1]) {
      const next = edit(gesture(original, { role: "endpoint", index }, point(120, 250)));
      assert.deepEqual(layout(next)[index].pixel, { x: 120, y: 250 });
      assert.deepEqual(layout(next)[1 - index].pixel, result[1 - index].pixel);
      assert.deepEqual(
        next.points,
        reverse
          ? index === 0
            ? [point(120, 100), point(90, 250)]
            : [point(30, 250), point(120, 200)]
          : index === 0
            ? [point(120, 250), point(90, 200)]
            : [point(30, 100), point(120, 250)]
      );
      assert.equal(
        edit(gesture(original, { role: "endpoint", index }, result[index].axisPoint)),
        original
      );
      assert.equal(
        edit(
          gesture(original, { role: "endpoint", index }, point(120, 250), {
            projection: { ...projection, pixelToPoint: () => null }
          })
        ),
        null
      );
    }
    assert.deepEqual(geometry, before);
  }
});

test("Trend Angle endpoint edits its actual endpoint and preserves the other anchor", () => {
  const original = drawing("trendAngle", [point(20, 100), point(80, 200)]);
  assert.deepEqual(layout(original)[1].pixel, project(original.points[1]));
  assert.deepEqual(edit(gesture(original, { role: "endpoint" }, point(90, 180))).points, [
    original.points[0],
    point(90, 180)
  ]);
});

test("VWAP anchor follows real recalculated source data and ignores dragged y", () => {
  const original = drawing("anchoredVwap", [point(10, -999)], { source: "close" });
  assert.deepEqual(layout(original, { market })[0].axisPoint, point(10, 100));
  const next = edit(gesture(original, { role: "time" }, point(20, 900), { market }));
  assert.deepEqual(next.points, [point(20, 104)]);
  assert.deepEqual(layout(next, { market })[0].pixel, project(point(20, 104)));
  assert.equal(layout(original).length, 0);
  assert.equal(edit(gesture(original, { role: "time" }, point(20, 900))), null);
  assert.equal(
    layout(original, { market: { candles: candles.map((c) => ({ ...c, volume: 0 })) } }).length,
    0
  );
});

test("Fixed Profile controls use shared actual histogram bounds and time-only edits recompute both prices", () => {
  const original = drawing("fixedRangeVolumeProfile", [point(10, -999), point(40, 999)]);
  const result = drawingProfileCalculation(original, market).result;
  const high = result.rows.at(-1).high,
    low = result.rows[0].low;
  assert.deepEqual(
    layout(original, { market }).map((c) => c.axisPoint),
    [point(10, high), point(40, low)]
  );
  const next = edit(gesture(original, { role: "time", index: 0 }, point(20, -2000), { market }));
  const recomputed = drawingProfileCalculation(next, market).result;
  assert.deepEqual(next.points, [
    point(20, recomputed.rows.at(-1).high),
    point(40, recomputed.rows[0].low)
  ]);
  assert.equal(layout(original).length, 0);
  assert.equal(edit(gesture(original, { role: "time", index: 0 }, point(20, 100))), null);
});

test("Profile controls and contour share finer open-bar coverage, extension and monthly range arithmetic", () => {
  const original = drawing("fixedRangeVolumeProfile", [point(10, 3), point(20, 4)], {
    profileExtendRight: true
  });
  const context = {
    ...market,
    candles: [...candles.slice(0, -1), { ...candles.at(-1), confirmed: false }],
    profileCandles: [bar(10, 110), bar(20, 115), bar(30, 120), bar(40, 125)],
    profileIntervalMs: 5,
    profileStatus: "ready"
  };
  const expected = drawingProfileCalculation(original, context).result;
  assert.deepEqual(
    layout(original, { market: context }).map((c) => c.axisPoint.value),
    [expected.rows.at(-1).high, expected.rows[0].low]
  );
  const monthly = { ...market, intervalMs: null, timeframe: "1M" };
  const same = drawingProfileCalculation(original, monthly).result;
  assert.deepEqual(
    layout(original, { market: monthly }).map((c) => c.axisPoint.value),
    [same.rows.at(-1).high, same.rows[0].low]
  );
});

test("Anchored Profile uses real POC, otherwise viewport-center control with no fabricated axis price", () => {
  const original = drawing("anchoredVolumeProfile", [point(10, -999)]);
  const profile = drawingProfileCalculation(original, market).result;
  assert.deepEqual(layout(original, { market })[0].axisPoint, point(10, profile.poc));
  const fallback = layout(original)[0];
  assert.deepEqual(fallback.pixel, { x: 10, y: 300 });
  assert.equal(fallback.axisPoint, undefined);
  const next = edit(gesture(original, { role: "time" }, point(20, -2000)));
  assert.deepEqual(next.points, [point(20, -999)]);
  const actual = edit(gesture(original, { role: "time" }, point(20, -2000), { market }));
  assert.equal(actual.points[0].value, drawingProfileCalculation(actual, market).result.poc);
});

test("Regression has two fitted time anchors plus body markers for only other available lines", () => {
  const original = drawing("regressionTrend", [point(10, -999), point(40, 999)]);
  const result = layout(original, { market });
  assert.equal(result.length, 6);
  assert.ok(result.slice(0, 2).every((c) => c.target.role === "time"));
  assert.ok(
    result
      .slice(2)
      .every(
        (c) => c.target.kind === "body" && c.shape === "selection" && c.axisPoint === undefined
      )
  );
  const geometry = drawingGeometry(original, project, 800, 600, { market });
  assert.deepEqual(
    result.slice(2).map((c) => c.pixel),
    geometry.study.strokes.slice(0, 2).flatMap((s) => s.points)
  );
  const hidden = { ...original, settings: { study: { showMedian: false } } };
  assert.equal(layout(hidden, { market }).length, 4);
  assert.equal(layout(original, { market, selected: false, hovered: true }).length, 2);
  assert.equal(layout(original, { market, preview: true }).length, 2);
  assert.deepEqual(layout(original), []);
  const next = edit(gesture(original, { role: "time", index: 0 }, point(20, -3000), { market }));
  assert.equal(next.points.length, 2);
  assert.equal(next.points[0].timestamp, 20);
  assert.equal(next.points[1].timestamp, 40);
  assert.deepEqual(
    layout(next, { market })
      .slice(0, 2)
      .map((c) => c.axisPoint),
    next.points
  );
  assert.equal(edit(gesture(original, { role: "time", index: 0 }, point(20, 100))), null);
});

test("Market anchor times clamp to available data; reversed regression retains anchor identities", () => {
  const original = drawing("regressionTrend", [point(40, -999), point(10, 999)]);
  assert.deepEqual(
    layout(original, { market })
      .slice(0, 2)
      .map((c) => c.axisPoint.timestamp),
    [40, 10]
  );
  const vwap = drawing("anchoredVwap", [point(10, 100)], { source: "close" });
  assert.deepEqual(edit(gesture(vwap, { role: "time" }, point(900, 999), { market })).points, [
    point(40, 108)
  ]);
  const partialProfile = drawing("fixedRangeVolumeProfile", [point(1, 900), point(90, -900)]);
  assert.deepEqual(
    layout(partialProfile, { market }).map((c) => c.axisPoint.timestamp),
    [10, 40]
  );
});

test("Study moves reject invalid inverse atomically, never mutate source or accumulate previews", () => {
  const original = drawing("gannBox", [point(10, 100), point(80, 200)]),
    before = structuredClone(original);
  for (const extra of [
    { projection: { ...projection, pixelToPoint: () => null } },
    { currentPixel: { x: NaN, y: 10 } },
    { snappedPoint: point(10, Infinity) },
    { projection: { ...projection, pointToPixel: () => null } }
  ])
    assert.equal(
      edit(gesture(original, { role: "corner", index: 2 }, point(30, 150), extra)),
      null
    );
  assert.deepEqual(edit(gesture(original, { role: "corner", index: 2 }, point(30, 150))).points, [
    point(30, 100),
    point(80, 150)
  ]);
  assert.deepEqual(edit(gesture(original, { role: "corner", index: 2 }, point(35, 160))).points, [
    point(35, 100),
    point(80, 160)
  ]);
  assert.deepEqual(original, before);
  assert.equal(edit(gesture(original, { role: "corner", index: 2 }, point(10, 10))), original);
});

test("Vertical-only movement of computed time controls is a no-op, including stale stored prices", () => {
  for (const name of [
    "anchoredVwap",
    "anchoredVolumeProfile",
    "fixedRangeVolumeProfile",
    "regressionTrend"
  ]) {
    const original = drawing(
      name,
      name === "anchoredVwap" || name === "anchoredVolumeProfile"
        ? [point(10, -999)]
        : [point(10, -999), point(40, 999)]
    );
    assert.equal(
      edit(
        gesture(
          original,
          { role: "time", ...(original.points.length === 2 ? { index: 0 } : {}) },
          point(10, 300),
          { market }
        )
      ),
      original
    );
  }
});

test("Risk role out/back restores the original object despite movement on an ignored axis", () => {
  for (const name of ["longPosition", "shortPosition"]) {
    const original = drawing(name, [
      point(10, 100),
      point(100, name === "longPosition" ? 120 : 80),
      point(10, name === "longPosition" ? 90 : 110)
    ]);
    for (const [role, away, back] of [
      ["entry", point(20, 105), point(10, 100)],
      ["width", point(130, 500), point(100, 700)],
      ["stop", point(250, 95), point(350, original.points[2].value)],
      ["target", point(250, 125), point(350, original.points[1].value)]
    ]) {
      const outward = edit(gesture(original, { role }, away));
      assert.ok(outward && outward !== original);
      assert.equal(edit(gesture(original, { role }, back)), original);
      assert.equal(
        edit(
          gesture(original, { role }, back, {
            projection: { ...projection, pixelToPoint: () => null }
          })
        ),
        null
      );
    }
  }
});

test("Every Gann/angle derived handle returns original identity after an out/back gesture", () => {
  for (const name of ["gannBox", "gannFixedSquare", "trendAngle"]) {
    for (const reverse of [false, true]) {
      const original = {
        ...drawing(name, [point(30, 100), point(90, 200)]),
        settings: { reverse }
      };
      for (const c of layout(original, { inverse: point }).filter(
        (c) => c.target.kind === "derived"
      )) {
        assert.ok(edit(gesture(original, c.target, point(120, 250))) !== original);
        assert.equal(edit(gesture(original, c.target, c.axisPoint)), original);
      }
    }
  }
});

test("Computed time controls restore original after snapping back to their original bar", () => {
  for (const name of [
    "anchoredVwap",
    "anchoredVolumeProfile",
    "fixedRangeVolumeProfile",
    "regressionTrend"
  ]) {
    const single = name === "anchoredVwap" || name === "anchoredVolumeProfile";
    const original = drawing(name, single ? [point(10, -999)] : [point(10, -999), point(40, 999)]);
    for (const index of single ? [0] : [0, 1]) {
      const target = { role: "time", ...(!single ? { index } : {}) };
      const outward = edit(
        gesture(original, target, point(index === 0 ? 20 : 30, 500), { market })
      );
      assert.ok(outward && outward !== original);
      assert.equal(
        edit(
          gesture(original, target, point(original.points[index].timestamp, 900), {
            market,
            currentPixel: { x: original.points[index].timestamp + 4, y: 900 }
          })
        ),
        original
      );
    }
  }
});

test("Study layout delegates unrelated Fib/fork/pattern families and preserves canonical geometry", () => {
  const original = drawing("regressionTrend", [point(10, 2), point(40, 3)]);
  const geometry = drawingGeometry(original, project, 800, 600, { market });
  const before = structuredClone({ original, geometry });
  const one = layout(original, { market, geometry });
  const two = layout(original, {
    market,
    project: (p) => ({ x: p.timestamp * 2, y: p.value * 2 })
  });
  assert.deepEqual(
    one.map((c) => c.id),
    two.map((c) => c.id)
  );
  assert.deepEqual({ original, geometry }, before);
  assert.equal(new Set(one.map((c) => c.id)).size, one.length);
  for (const name of ["fibonacciChannel", "pitchfork", "xabcdPattern", "forecast"])
    assert.equal(layout(drawing(name, [point(10, 100), point(40, 120)])), undefined);
});

test("VWAP contour and repeated controls share one arithmetic calculation, including unavailable data", () => {
  const arithmetic = sourceLoader()("model/drawing-volume-calculations.ts");
  let calculations = 0;
  const cachedLoad = sourceLoader({
    "model/drawing-volume-calculations.ts": {
      ...arithmetic,
      calculateAnchoredVwap(...args) {
        calculations++;
        return arithmetic.calculateAnchoredVwap(...args);
      }
    }
  });
  const { drawingGeometry: geometry } = cachedLoad("model/drawing-model.ts");
  const { studyDrawingEditControls: layout } = cachedLoad("model/drawing-study-controls.ts");
  const { drawingVwapCalculation: calculate } = cachedLoad("model/drawing-volume-geometry.ts");
  const original = drawing("anchoredVwap", [point(10, -999)], { source: "close" });
  for (const data of [candles, candles.map((c) => ({ ...c, volume: 0 }))]) {
    const context = { ...market, candles: data };
    const expectedCalls = calculations + 1;
    geometry(original, project, 800, 600, { market: context });
    const result = calculate(original, context);
    for (let index = 0; index < 20; index++) {
      layout({ drawing: original, project, width: 800, height: 600, market: context });
      assert.equal(calculate(original, context), result);
    }
    assert.equal(calculations, expectedCalls);
  }
});

test("Warm regression controls reuse contour statistics without scanning source candles again", () => {
  let candleReads = 0;
  const source = Array.from(
    { length: 10_000 },
    (_, index) =>
      new Proxy(bar(index + 1, 100 + (index % 20)), {
        get(target, key, receiver) {
          if (["timestamp", "close", "open", "high", "low"].includes(key)) candleReads++;
          return Reflect.get(target, key, receiver);
        }
      })
  );
  const context = { candles: source, intervalMs: 1 };
  const scale = ({ timestamp, value }) => ({ x: timestamp / 20, y: value });
  const { drawingRegressionCalculation: calculate } = load("model/drawing-trend-geometry.ts");
  for (const anchors of [
    [point(1, -999), point(10_000, 999)],
    [point(3_000, -999), point(3_000, 999)]
  ]) {
    const original = drawing("regressionTrend", anchors);
    const geometry = drawingGeometry(original, scale, 800, 600, { market: context });
    const result = calculate(original, context);
    candleReads = 0;
    for (let index = 0; index < 20; index++) {
      layout(original, { project: scale, market: context, geometry });
      assert.equal(calculate(original, context), result);
    }
    assert.ok(candleReads < 1_000, `Warm layouts scanned source candles: ${candleReads} reads`);
  }
});
