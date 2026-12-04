import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import {
  lightweightNativeRectPlugin,
  transformLightweightNativeRect
} from "../scripts/lightweight-native-rect-plugin.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const sdkDist = await realpath(join(root, "node_modules/lightweight-charts/dist"));
const modes = {
  development: {
    hash: "dec157fcccf103e2d152cce52b29204a66ab3a7df713af4132e6bb70e22233b9",
    chart: "ChartApi",
    model: "ChartModel",
    seriesMap: "_private__seriesMap",
    widget: "_private__chartWidget",
    getModel: "_internal_model",
    paneForSource: "_internal_paneForSource",
    current: "_internal_setAndSaveCurrentPosition",
    synthetic: "_internal_setAndSaveSyntheticPosition"
  },
  production: {
    hash: "896dc39fa159ad981cae3580aacd064dc81bb3e808c8122afc3293e526a454d9",
    chart: "On",
    model: "Ni",
    seriesMap: "Ag",
    widget: "Hf",
    getModel: "Qt",
    paneForSource: "Hn",
    current: "Tc",
    synthetic: "Rc"
  }
};

async function loadApis(source, names) {
  const result = await build({
    stdin: {
      contents: `${source}\nexport { ${names.chart} as TestChart, ${names.model} as TestModel };`,
      resolveDir: sdkDist
    },
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    minify: true,
    legalComments: "eof",
    logLevel: "silent"
  });
  const module = { exports: {} };
  runInNewContext(result.outputFiles[0].text, { module, exports: module.exports });
  return { ...module.exports, output: result.outputFiles[0].text };
}

function methodSource(source, name) {
  const start = source.search(new RegExp(`(?<![\\w$])${name}\\(`));
  assert.notEqual(start, -1);
  const open = source.indexOf("{", start);
  let depth = 1;
  let end = open + 1;
  while (depth && end < source.length) {
    if (source[end] === "{") depth++;
    if (source[end] === "}") depth--;
    end++;
  }
  return source.slice(start, end);
}

function mockChart(TestChart, names) {
  const seriesApi = {};
  const series = {};
  const pane = {};
  const calls = [];
  const model = {
    [names.paneForSource](value) {
      assert.equal(this, model);
      assert.equal(value, series);
      return pane;
    },
    [names.current](...args) {
      assert.equal(this, model);
      calls.push(["current", ...args]);
    },
    [names.synthetic](...args) {
      assert.equal(this, model);
      calls.push(["synthetic", ...args]);
    }
  };
  const chart = Object.assign(Object.create(TestChart.prototype), {
    [names.seriesMap]: new Map([[seriesApi, series]]),
    [names.widget]: { [names.getModel]: () => model }
  });
  return { chart, seriesApi, pane, model, calls };
}

for (const [mode, names] of Object.entries(modes)) {
  const sourcePath = join(sdkDist, `lightweight-charts.${mode}.mjs`);
  const original = await readFile(sourcePath, "utf8");
  const transformed = transformLightweightNativeRect(original, mode);
  const apis = await loadApis(transformed, names);

  test(`${mode}: pinned source gains one coordinate API and retains the legacy setter and license`, async () => {
    assert.equal(createHash("sha256").update(original).digest("hex"), names.hash);
    assert.equal(transformed.match(/setCrosshairPositionByCoordinates\(/g).length, 1);
    assert.equal(
      methodSource(transformed, "setCrosshairPosition"),
      methodSource(original, "setCrosshairPosition")
    );
    assert.equal(
      transformed.slice(0, original.indexOf("*/") + 2),
      original.slice(0, original.indexOf("*/") + 2)
    );
    assert.match(apis.output, /TradingView Lightweight Charts/);
    assert.match(apis.output, /Apache License 2.0/);
    assert.equal(typeof apis.TestChart.prototype.setCrosshairPositionByCoordinates, "function");
    assert.equal(await readFile(sourcePath, "utf8"), original);
  });

  test(`${mode}: coordinate API forwards exact future pixels with no event and preserves legacy behavior`, () => {
    const { chart, seriesApi, pane, calls } = mockChart(apis.TestChart, names);
    chart.setCrosshairPositionByCoordinates(912.25, 41.5, seriesApi);
    assert.deepEqual(calls, [["current", 912.25, 41.5, null, pane, true]]);
    const time = { year: 2030, month: 1, day: 2 };
    chart.setCrosshairPosition(123, time, seriesApi);
    assert.deepEqual(calls[1], ["synthetic", 123, time, pane]);
  });

  test(`${mode}: absent series/pane and errors follow the existing setter's behavior`, () => {
    const { chart, seriesApi, model, calls } = mockChart(apis.TestChart, names);
    for (const method of ["setCrosshairPosition", "setCrosshairPositionByCoordinates"]) {
      assert.equal(chart[method](1, 2, {}), undefined);
      assert.equal(chart[method](1, 2), undefined);
    }
    assert.deepEqual(calls, []);
    model[names.paneForSource] = () => null;
    for (const method of ["setCrosshairPosition", "setCrosshairPositionByCoordinates"])
      assert.equal(chart[method](1, 2, seriesApi), undefined);
    assert.deepEqual(calls, []);
    const error = new Error("native model failure");
    model[names.paneForSource] = () => {
      throw error;
    };
    for (const method of ["setCrosshairPosition", "setCrosshairPositionByCoordinates"])
      assert.throws(
        () => chart[method](1, 2, seriesApi),
        (actual) => actual === error
      );
    model[names.paneForSource] = () => ({});
    model[names.current] = model[names.synthetic] = () => {
      throw error;
    };
    for (const method of ["setCrosshairPosition", "setCrosshairPositionByCoordinates"])
      assert.throws(
        () => chart[method](1, 2, seriesApi),
        (actual) => actual === error
      );
  });

  test(`${mode}: actual native model retains future logical index and skips hover/sync emission`, () => {
    const { chart, seriesApi, model } = mockChart(apis.TestChart, names);
    const recorded = {};
    const reject = () =>
      assert.fail("coordinate API must not synthesize time or emit hover events");
    const origin = (x, y) => {
      recorded.origin = [x, y];
    };
    const position = (index, price, pane) => {
      recorded.position = [index, price, pane];
    };
    const coordinateToIndex = (x, precise) => {
      assert.equal(x, 912.25);
      assert.equal(precise, true);
      return 140;
    };
    const align = (price, index, pane) => {
      assert.equal(index, 140);
      assert.equal(pane, recorded.pane);
      return price;
    };
    const update = () => {
      recorded.updates = (recorded.updates ?? 0) + 1;
    };
    let pane;
    if (mode === "development") {
      pane = {
        _internal_defaultPriceScale: () => ({
          _internal_firstValue: () => 100,
          _internal_coordinateToPrice: (y, first) => y + first
        })
      };
      Object.assign(model, {
        _private__crosshair: { _internal_saveOriginCoord: origin, _internal_setPosition: position },
        _private__timeScale: {
          _internal_coordinateToIndex: coordinateToIndex,
          _internal_visibleStrictRange: () => ({
            _internal_left: () => 0,
            _internal_right: () => 200
          }),
          _internal_timeToIndex: reject
        },
        _private__magnet: { _internal_align: align },
        _internal_cursorUpdate: update,
        _internal_setHoveredSource: reject,
        _private__crosshairMoved: { _internal_fire: reject }
      });
    } else {
      pane = { ks: () => ({ zt: () => 100, Ts: (y, first) => y + first }) };
      Object.assign(model, {
        Ct: { Vs: origin, As: position },
        uh: { cu: coordinateToIndex, Pe: () => ({ Uh: () => 0, bi: () => 200 }), Q_: reject },
        Qu: { ga: align },
        Zh: update,
        lc: reject,
        Xu: { p: reject }
      });
    }
    recorded.pane = pane;
    model[names.paneForSource] = () => pane;
    model[names.current] = apis.TestModel.prototype[names.current];
    model[names.synthetic] = reject;
    chart.setCrosshairPositionByCoordinates(912.25, 41.5, seriesApi);
    assert.deepEqual(recorded.origin, [912.25, 41.5]);
    assert.deepEqual(recorded.position, [140, 141.5, pane]);
    assert.equal(recorded.updates, 1);
  });

  test(`${mode}: coordinate extension fails closed on source/version drift`, () => {
    assert.throws(() => transformLightweightNativeRect(original + "\n", mode), /SHA256 mismatch/);
    assert.throws(
      () => transformLightweightNativeRect(original, mode, "5.0.10"),
      /unsupported SDK/
    );
    const otherMode = mode === "development" ? "production" : "development";
    assert.throws(() => transformLightweightNativeRect(original, otherMode), /SHA256 mismatch/);
  });
}

test("existing onLoad pipeline delivers both extensions for both pinned entrypoints", async () => {
  let start,
    load,
    loads = 0;
  lightweightNativeRectPlugin(root).setup({
    onStart(callback) {
      start = callback;
    },
    onLoad(_options, callback) {
      loads++;
      load = callback;
    }
  });
  assert.equal(loads, 1);
  await start();
  for (const mode of Object.keys(modes)) {
    const result = await load({ path: join(sdkDist, `lightweight-charts.${mode}.mjs`) });
    assert.match(result.contents, /mtpNativeRectCull/);
    assert.match(result.contents, /setCrosshairPositionByCoordinates\(x, y, seriesApi\)/);
    assert.equal(result.watchFiles.length, 3);
  }
  assert.throws(() => transformLightweightNativeRect("", "standalone"), /unsupported SDK/);
});
