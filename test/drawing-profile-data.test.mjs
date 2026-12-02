import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const load = sourceLoader();
const { drawingProfileInterval, drawingProfileRequest, loadDrawingProfileData } = load(
  "services/drawing-profile-data.ts"
);
const { readDrawingProfileData, drawingProfileScope, publishDrawingProfileData } = load(
  "screens/terminal/drawing-profile-store.ts"
);
const minute = 60_000;
const day = 1440 * minute;
const candle = (timestamp, volume = 10) => ({
  timestamp,
  open: 100,
  high: 102,
  low: 99,
  close: 101,
  volume
});
const profile = (name, times, settings) => ({
  name,
  points: times.map((timestamp) => ({ timestamp, value: 100 })),
  settings
});

test("profile interval selects finest real lower interval bounded to 5000 candles", () => {
  assert.deepEqual(drawingProfileInterval("1d", 0, day - 1), {
    timeframe: "1m",
    intervalMs: minute
  });
  assert.deepEqual(drawingProfileInterval("1d", 0, 10 * day - 1), {
    timeframe: "3m",
    intervalMs: 3 * minute
  });
  assert.equal(drawingProfileInterval("1m", 0, day), null);
  assert.equal(drawingProfileInterval("1d", 0, 1000 * day), null);
  assert.equal(drawingProfileInterval("1h", 10, 0), null);
});

test("fixed profiles fetch both full selected chart bars and merge visible profile windows", () => {
  const request = drawingProfileRequest(
    [
      profile("fixedRangeVolumeProfile", [3 * day, day]),
      profile("anchoredVolumeProfile", [5 * day]),
      { ...profile("anchoredVolumeProfile", [0]), visible: false }
    ],
    [candle(6 * day)],
    "1d",
    9 * day
  );
  assert.equal(request.from, day);
  assert.equal(request.to, 7 * day - 1);
  assert.equal(request.timeframe, "3m");
  assert.equal(drawingProfileRequest([], [candle(day)], "1d", 9 * day), null);
  assert.equal(
    drawingProfileRequest([profile("anchoredVolumeProfile", [day])], [], "1d", 9 * day),
    null
  );
});

test("Extend Right uses actual latest candle, and monthly bars use calendar boundaries", () => {
  const request = drawingProfileRequest(
    [profile("fixedRangeVolumeProfile", [day, 2 * day], { study: { profileExtendRight: true } })],
    [candle(8 * day)],
    "1d",
    10 * day
  );
  assert.equal(request.to, 9 * day - 1);
  const feb = Date.UTC(2024, 1, 1);
  const march = Date.UTC(2024, 2, 1);
  const monthly = drawingProfileRequest(
    [profile("fixedRangeVolumeProfile", [feb, feb])],
    [candle(feb)],
    "1M",
    march + day
  );
  assert.equal(monthly.to, march - 1);
});

test("background lower candle loader preserves exact identity, abort, and coverage provenance", async () => {
  const request = { timeframe: "1m", intervalMs: minute, from: day, to: day + 3 * minute };
  const abort = new AbortController();
  const calls = [];
  const result = await loadDrawingProfileData(
    {
      async loadCandles(...args) {
        calls.push(args);
        return {
          symbol: "GAZP",
          timeframe: "1m",
          requestedRangeCovered: true,
          candles: [candle(day - minute), candle(day), candle(day + minute)]
        };
      }
    },
    "GAZP",
    "exact-provider-uid",
    request,
    abort.signal
  );
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 3), ["GAZP", "1m", { from: request.from, to: request.to }]);
  assert.equal(calls[0][3].uid, "exact-provider-uid");
  assert.equal(calls[0][3].signal, abort.signal);
  assert.equal(result.status, "ready");
  assert.equal(result.candles.length, 2);
  const partial = await loadDrawingProfileData(
    {
      async loadCandles() {
        return { symbol: "GAZP", timeframe: "1m", candles: [candle(day)] };
      }
    },
    "GAZP",
    "uid",
    request,
    abort.signal
  );
  assert.equal(partial.status, "partial");
});

test("profile loader rejects mismatched instruments and stale completions", async () => {
  const request = { timeframe: "1m", intervalMs: minute, from: day, to: day + minute };
  const abort = new AbortController();
  await assert.rejects(
    loadDrawingProfileData(
      {
        async loadCandles() {
          return { symbol: "OTHER", timeframe: "1m", candles: [] };
        }
      },
      "GAZP",
      "uid",
      request,
      abort.signal
    ),
    /does not match/
  );
  await assert.rejects(
    loadDrawingProfileData(
      {
        async loadCandles() {
          abort.abort();
          return { symbol: "GAZP", timeframe: "1m", candles: [candle(day)] };
        }
      },
      "GAZP",
      "uid",
      request,
      abort.signal
    ),
    { name: "AbortError" }
  );
});

test("empty profile remains unavailable and oversized requests never hit network", async () => {
  let calls = 0;
  const reader = {
    async loadCandles() {
      calls++;
      return { symbol: "GAZP", timeframe: "1m", candles: [], requestedRangeCovered: true };
    }
  };
  const request = { timeframe: "1m", intervalMs: minute, from: day, to: day + minute };
  const signal = new AbortController().signal;
  assert.equal(
    (await loadDrawingProfileData(reader, "GAZP", "uid", request, signal)).status,
    "unavailable"
  );
  await assert.rejects(
    loadDrawingProfileData(reader, "GAZP", "uid", { ...request, to: 1000 * day }, signal),
    /Invalid bounded/
  );
  assert.equal(calls, 1);
});

test("profile stores partition controller slots and reject owner/instrument/session changes", () => {
  let state = {
    owner: "one",
    preferences: { symbol: "GAZP", instrumentUid: "uid", timeframe: "1d" }
  };
  let session = {};
  let redraws = 0;
  const controller = {
    workspaceSlot: 1,
    getSnapshot: () => state,
    sessionKey: () => session,
    chart: { redrawDrawings: () => redraws++ }
  };
  const other = { ...controller, workspaceSlot: 2 };
  const scope = drawingProfileScope(controller);
  const value = { profileStatus: "ready", profileCandles: [candle(day)] };
  publishDrawingProfileData(controller, scope, session, value);
  assert.equal(readDrawingProfileData(controller), value);
  assert.deepEqual(readDrawingProfileData(other), {});
  state = { ...state, owner: "two" };
  assert.deepEqual(readDrawingProfileData(controller), {});
  publishDrawingProfileData(controller, scope, session, value);
  assert.equal(redraws, 1);
  state = { ...state, owner: "one" };
  session = {};
  assert.deepEqual(readDrawingProfileData(controller), {});
});
