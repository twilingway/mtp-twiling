import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";
const { planHistoryTailRange: plan } = sourceLoader()("model/history-tail-range.ts");

test("tail range overlaps two effective intervals and retains an anchor before a two-hour gap", () => {
  const anchor = Date.parse("2026-12-01T10:00:00Z"),
    now = anchor + 2 * 3600000;
  assert.deepEqual(plan({ now, anchor, floor: 0, timeframe: "1m" }), {
    from: anchor - 120000,
    to: now
  });
  assert.equal(plan({ now, anchor, floor: 0, timeframe: "2m" }).from, anchor - 240000);
  assert.equal(plan({ now, anchor, floor: 0, timeframe: "3m" }).from, anchor - 360000);
});
test("tail range respects the configured floor and rejects invalid time inputs", () => {
  assert.deepEqual(plan({ now: 1e9, anchor: 1, floor: 2e8, timeframe: "1m" }), {
    from: 2e8,
    to: 1e9
  });
  for (const patch of [{ now: NaN }, { anchor: Infinity }, { floor: 2e9 }, { now: -1 }])
    assert.equal(plan({ now: 1e9, anchor: 8e8, floor: 0, timeframe: "1m", ...patch }), null);
});
test("monthly overlap follows UTC calendar months rather than a fixed sixty-day duration", () => {
  const now = Date.parse("2024-05-04T10:00:00Z"),
    anchor = Date.parse("2024-03-31T10:00:00Z");
  assert.equal(
    plan({ now, anchor, floor: 0, timeframe: "1M" }).from,
    Date.parse("2024-01-01T00:00:00Z")
  );
  assert.equal(
    plan({ now, anchor, floor: Date.parse("2024-02-01"), timeframe: "1M" }).from,
    Date.parse("2024-02-01")
  );
});
