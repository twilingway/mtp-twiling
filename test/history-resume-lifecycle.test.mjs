import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./helpers/market-source-loader.mjs";
const { observeHistoryResumeLifecycle: observe } = sourceLoader()(
  "services/history-resume-lifecycle.ts"
);

test("one lifecycle owner captures background and all visible return signals, then removes listeners", () => {
  const window = new EventTarget(),
    document = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const calls = [];
  const stop = observe(
    {
      background: () => calls.push("background"),
      suspend: () => calls.push("suspend"),
      resume: () => calls.push("resume")
    },
    { window, document }
  );
  document.visibilityState = "hidden";
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("focus"));
  window.dispatchEvent(new Event("online"));
  assert.deepEqual(calls, ["background", "resume", "resume"]);
  document.dispatchEvent(new Event("freeze"));
  window.dispatchEvent(new Event("pagehide"));
  document.visibilityState = "visible";
  for (const [target, event] of [
    [document, "visibilitychange"],
    [document, "resume"],
    [window, "pageshow"],
    [window, "focus"],
    [window, "online"]
  ])
    target.dispatchEvent(new Event(event));
  assert.equal(calls.filter((call) => call === "background").length, 1);
  assert.equal(calls.filter((call) => call === "suspend").length, 2);
  assert.equal(calls.filter((call) => call === "resume").length, 7);
  const before = calls.length;
  stop();
  stop();
  document.dispatchEvent(new Event("visibilitychange"));
  document.dispatchEvent(new Event("freeze"));
  window.dispatchEvent(new Event("pageshow"));
  window.dispatchEvent(new Event("online"));
  assert.equal(calls.length, before);
});

test("hidden is an anchor snapshot, while freeze/pagehide pause and hidden awake events still wake", () => {
  const window = new EventTarget(),
    document = Object.assign(new EventTarget(), { visibilityState: "hidden" });
  const calls = [];
  const stop = observe(
    {
      background: () => calls.push("background"),
      suspend: () => calls.push("freeze"),
      resume: () => calls.push("awake")
    },
    { window, document }
  );
  document.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(calls, ["background"]);
  document.dispatchEvent(new Event("freeze"));
  window.dispatchEvent(new Event("pagehide"));
  assert.deepEqual(calls, ["background", "freeze", "freeze"]);
  document.dispatchEvent(new Event("resume"));
  window.dispatchEvent(new Event("pageshow"));
  window.dispatchEvent(new Event("online"));
  assert.deepEqual(calls.slice(-3), ["awake", "awake", "awake"]);
  assert.equal(document.visibilityState, "hidden");
  stop();
});
