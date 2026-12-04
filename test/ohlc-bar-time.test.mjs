import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const sourceRoot = fileURLToPath(new URL("../src/", import.meta.url));
const requirePackage = createRequire(import.meta.url);
const modules = new Map();
function load(relative) {
  let filename = path.resolve(sourceRoot, relative).replace(/\.js$/, ".ts");
  if (!existsSync(filename)) filename += "x";
  assert.ok(filename.startsWith(sourceRoot));
  if (modules.has(filename)) return modules.get(filename).exports;
  const module = { exports: {} };
  modules.set(filename, module);
  const output = ts.transpileModule(readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX
    }
  }).outputText;
  vm.runInThisContext(`(function(require,module,exports){${output}\n})`, { filename })(
    (specifier) =>
      specifier.startsWith(".")
        ? load(path.relative(sourceRoot, path.resolve(path.dirname(filename), specifier)))
        : requirePackage(specifier),
    module,
    module.exports
  );
  return module.exports;
}

const { formatBarTime } = load("i18n/bar-time.ts");
const { setDisplayPreferences } = load("i18n/preferences.ts");
const { OhlcCandleCard } = load("screens/terminal/OhlcCandleCard.tsx");
const { TerminalContext } = load("screens/terminal/context.tsx");
const instant = Date.parse("2026-12-04T21:05:48Z");

test("bar time formats the supplied instant in the explicit locale and zone to minute precision", () => {
  assert.deepEqual(formatBarTime(instant, "5m", { locale: "ru", timeZone: "Europe/Moscow" }), {
    date: "05.12.2026",
    time: "00:05",
    timeZone: "UTC+03:00"
  });
  assert.deepEqual(formatBarTime(instant, "1h", { locale: "en", timeZone: "UTC" }), {
    date: "12/04/2026",
    time: "21:05",
    timeZone: "UTC"
  });
  assert.equal(
    formatBarTime(instant, "1m", { locale: "en", timeZone: "Asia/Kathmandu" }).timeZone,
    "UTC+05:45"
  );
});

test("repeated local time during DST fall-back carries the offset of that bar", () => {
  const preferences = { locale: "en", timeZone: "America/New_York" };
  const before = formatBarTime(Date.parse("2026-11-01T05:30:00Z"), "1m", preferences);
  const after = formatBarTime(Date.parse("2026-11-01T06:30:00Z"), "1m", preferences);
  assert.equal(before.date, "11/01/2026");
  assert.equal(after.date, before.date);
  assert.equal(before.time, "01:30");
  assert.equal(after.time, before.time);
  assert.equal(before.timeZone, "UTC-04:00");
  assert.equal(after.timeZone, "UTC-05:00");
});

test("daily, weekly and monthly bars retain their trading date without invented open time", () => {
  for (const timeframe of ["1d", "1w", "1M"]) {
    for (const timeZone of ["America/Los_Angeles", "Pacific/Kiritimati"]) {
      assert.deepEqual(
        formatBarTime(Date.parse("2026-12-04T00:00:00Z"), timeframe, { locale: "ru", timeZone }),
        { date: "04.12.2026", time: null, timeZone: null }
      );
      assert.equal(
        formatBarTime(Date.parse("2026-12-04T23:59:00Z"), timeframe, { locale: "en", timeZone })
          .date,
        "12/04/2026"
      );
    }
  }
});

test("formatter rejects invalid timestamps and does not read active display preferences", () => {
  for (const timestamp of [NaN, Infinity, -Infinity, 8.64e15 + 1, -8.64e15 - 1]) {
    assert.deepEqual(formatBarTime(timestamp, "1m", { locale: "ru", timeZone: "UTC" }), {
      date: "—",
      time: null,
      timeZone: null
    });
  }
  setDisplayPreferences({ locale: "en", timeZone: "America/New_York" });
  try {
    assert.deepEqual(formatBarTime(instant, "1m", {}), {
      date: "05.12.2026",
      time: "00:05",
      timeZone: "UTC+03:00"
    });
    assert.equal(formatBarTime(0, "1m", { locale: "en", timeZone: "UTC" }).time, "00:00");
    assert.equal(
      formatBarTime(instant, "1m", { locale: "ru", timeZone: "invalid/zone" }).timeZone,
      "UTC+03:00"
    );
  } finally {
    setDisplayPreferences({});
  }
});

function renderCard(timeframe) {
  const candles = [
    { timestamp: instant, open: 100, high: 102, low: 99, close: 101, volume: 5 },
    { timestamp: instant + 3_600_000, open: 101, high: 103, low: 100, close: 102, volume: 8 }
  ];
  const state = {
    candles,
    rows: [],
    preferences: { symbol: "SBER", timeframe, locale: "en", timeZone: "UTC", chartSettings: {} }
  };
  const controller = { getSnapshot: () => state, subscribe: () => () => {} };
  return renderToStaticMarkup(
    createElement(
      TerminalContext,
      { value: controller },
      createElement(OhlcCandleCard, { timestamp: instant })
    )
  );
}

test("card header uses the selected bar rather than the latest bar and preserves OHLC fields", () => {
  const markup = renderCard("5m");
  assert.match(markup, /<strong[^>]*>SBER · /);
  assert.match(markup, /12\/04\/2026 · 21:05 · UTC/);
  assert.doesNotMatch(markup, /22:05/);
  assert.equal((markup.match(/<dt>/g) ?? []).length, 6);
  assert.match(markup, /<dt>Volume<\/dt><dd>5<\/dd>/);
  assert.match(markup, /<dt>Open<\/dt>/);
});

test("calendar card identifies its period without displaying a fabricated time or zone", () => {
  const markup = renderCard("1M");
  assert.match(markup, /SBER · /);
  assert.match(markup, /12\/04\/2026/);
  assert.doesNotMatch(markup, /21:05|00:00|UTC/);
});
