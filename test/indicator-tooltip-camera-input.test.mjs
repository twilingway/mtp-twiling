import assert from "node:assert/strict";
import test from "node:test";
import { sourceModules } from "./helpers/watchlist-sections.mjs";

test("interactive horizontal indicator strips scroll and focus without camera intent while inert hints retain ordinary chart input", () => {
  const calls = [];
  const { createCameraInput } = sourceModules({
    react: {},
    "screens/terminal/controller-camera-sync.ts": {
      cameraCurrent: () => true,
      userCameraAction: () => calls.push("action")
    }
  })("screens/terminal/camera-input.ts");
  class Target {
    constructor(interactive) { this.interactive = interactive; }
    closest(selector) {
      return this.interactive && selector.includes('.indicator-crosshair-tooltip[data-horizontal="true"]') ? this : null;
    }
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, "Element");
  Object.defineProperty(globalThis, "Element", { configurable: true, value: Target });
  const state = { importingBackup: false };
  const controller = {
    getSnapshot: () => state,
    chart: {
      beginViewInteraction: (...args) => calls.push(["begin", ...args]),
      endViewInteraction: () => calls.push("end")
    }
  };
  const event = (interactive, x = 20) => ({
    target: new Target(interactive), pointerId: 1, button: 0, clientX: x,
    preventDefault: () => calls.push("prevent"), stopPropagation: () => calls.push("stop")
  });
  try {
    const input = createCameraInput(controller);
    for (const importing of [false, true]) {
      state.importingBackup = importing;
      input.down(event(true));
      input.move(event(true, 180));
      input.action(event(true));
      input.up({ pointerId: 1 });
      assert.deepEqual(calls, [], "strip touch scrolling and wheel/focus leave camera untouched even while canvas input is blocked");
    }
    state.importingBackup = false;
    input.down(event(false));
    input.move(event(false, 180));
    input.up({ pointerId: 1 });
    input.action(event(false));
    assert.deepEqual(calls, [["begin", false], ["begin", true], "end", "action"], "noninteractive pointer-transparent hints do not broaden the ignored-control region");
  } finally {
    if (previous) Object.defineProperty(globalThis, "Element", previous);
    else delete globalThis.Element;
  }
});
