import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { sourceModules } from "./helpers/watchlist-sections.mjs";

const { trackIndicatorWidgetReveal } = sourceModules({ react: {} })("screens/terminal/use-indicator-widget-reveal.ts");

test("indicator widget touch activation requires a completed tap, keeps an open menu usable and clears outside", () => {
  class ElementFixture extends EventTarget {
    attributes = new Set();
    setAttribute(name) { this.attributes.add(name); }
    removeAttribute(name) { this.attributes.delete(name); }
    querySelectorAll() { return []; }
    closest(selector) {
      if (selector === ".indicator-widget") return this.row ?? this;
      if (selector === ".technical-indicator-title") return this.isTitle ? this : null;
      return null;
    }
  }
  const document = new EventTarget(),
    layer = new ElementFixture(),
    first = new ElementFixture(), second = new ElementFixture(),
    title = new ElementFixture(), action = new ElementFixture(), outside = new ElementFixture();
  title.row = action.row = first;
  title.isTitle = true;
  layer.ownerDocument = document;
  layer.contains = (row) => row === first || row === second;
  const previous = Object.getOwnPropertyDescriptor(globalThis, "Element");
  Object.defineProperty(globalThis, "Element", { configurable: true, value: ElementFixture });
  let stop;
  const send = (type, target = title, changes = {}) => {
    const event = new Event(type, { cancelable: true });
    Object.defineProperty(event, "target", { value: target });
    Object.assign(event, { pointerType: "touch", pointerId: 1, isPrimary: true, clientX: 20, clientY: 20, detail: 1 }, changes);
    document.dispatchEvent(event);
    return event;
  };
  const revealed = () => [first, second].map((row) => row.attributes.has("data-widget-touch"));
  try {
    stop = trackIndicatorWidgetReveal(layer);
    send("pointerdown");
    assert.deepEqual(revealed(), [false, false]);
    send("pointerup");
    assert.deepEqual(revealed(), [true, false]);
    assert.equal(send("click").defaultPrevented, true, "first title tap reveals controls without opening settings");
    send("pointerdown", action); send("pointerup", action);
    assert.equal(send("click", action).defaultPrevented, false, "revealed menu trigger remains actionable");
    send("pointerdown", outside);
    assert.deepEqual(revealed(), [false, false]);
    assert.equal(send("click", outside).defaultPrevented, false, "portal menus are not intercepted");
    send("pointerdown", second); send("pointerup", second);
    assert.deepEqual(revealed(), [false, true]);
    send("pointerdown", second); send("pointermove", second, { clientY: 40 }); send("pointerup", second, { clientY: 40 });
    assert.deepEqual(revealed(), [false, false]);
    send("pointerdown"); send("pointercancel");
    assert.deepEqual(revealed(), [false, false]);
    send("pointerdown"); send("pointerup"); send("click", title, { detail: 0 });
    assert.deepEqual(revealed(), [true, false]);
    send("scroll", layer);
    assert.deepEqual(revealed(), [false, false]);
    send("pointerdown"); send("pointerup");
    stop();
    assert.deepEqual(revealed(), [false, false]);
  } finally {
    stop?.();
    if (previous) Object.defineProperty(globalThis, "Element", previous);
    else delete globalThis.Element;
  }
});

test("widget actions remain hidden touch targets until row hover, focus, touch activation or an open menu", () => {
  const css = readFileSync(new URL("../public/technical-indicators.css", import.meta.url), "utf8"),
    actions = css.match(/\.indicator-widget-actions,\s*\.technical-row-actions\.indicator-widget-actions\s*\{([^}]+)\}/)?.[1];
  assert.match(actions, /visibility:\s*hidden/);
  assert.match(actions, /pointer-events:\s*none/);
  assert.match(css, /\.indicator-widget:is\(:focus-within,\s*\[data-widget-touch="true"\]\)/);
  assert.match(css, /\.indicator-widget:has\(\.indicator-widget-actions\s*\[aria-expanded="true"\]\)/);
  assert.match(css, /@media\s*\(hover:\s*hover\)\s*\{\s*\.indicator-widget:hover\s*\.indicator-widget-actions/);
});

test("outside touch releases retained native button focus but portal menu interaction and keyboard focus survive", () => {
  const document = new EventTarget();
  document.activeElement = null;
  let blurs = 0;
  class ElementFixture extends EventTarget {
    attributes = new Map();
    children = [];
    setAttribute(name, value) { this.attributes.set(name, value); }
    removeAttribute(name) { this.attributes.delete(name); }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    contains(target) { return target === this || this.children.some((child) => child.contains(target)); }
    querySelectorAll() { return this.children.filter((child) => child.attributes.get("aria-expanded") === "true" && child.attributes.has("aria-controls")); }
    closest(selector) {
      if (selector === ".indicator-widget") return this.row ?? this;
      if (selector === ".technical-indicator-title") return this.title ? this : null;
      return null;
    }
    blur() { if (document.activeElement === this) { document.activeElement = null; blurs++; } }
    focus() { document.activeElement = this; }
  }
  const layer = new ElementFixture(), row = new ElementFixture(), title = new ElementFixture(), trigger = new ElementFixture(), menu = new ElementFixture(), command = new ElementFixture(), outside = new ElementFixture();
  row.children = [title, trigger];
  title.row = trigger.row = row;
  title.title = true;
  menu.children = [command];
  layer.ownerDocument = document;
  layer.contains = (element) => element === row || row.contains(element);
  document.getElementById = (id) => id === "menu" ? menu : null;
  const previous = ["Element", "HTMLElement"].map((key) => Object.getOwnPropertyDescriptor(globalThis, key));
  for (const key of ["Element", "HTMLElement"]) Object.defineProperty(globalThis, key, { configurable: true, value: ElementFixture });
  const send = (type, target = title, pointerType = "touch") => {
    const event = new Event(type, { cancelable: true });
    Object.defineProperty(event, "target", { value: target });
    Object.assign(event, { pointerType, pointerId: 1, isPrimary: true, clientX: 20, clientY: 20, detail: 1 });
    document.dispatchEvent(event);
    return event;
  };
  const visible = () => row.attributes.has("data-widget-touch") || row.contains(document.activeElement) || trigger.attributes.get("aria-expanded") === "true";
  let stop;
  try {
    stop = trackIndicatorWidgetReveal(layer);
    send("pointerdown");
    title.focus(); // Native default focus occurs before the synthesized click that we consume.
    send("pointerup");
    assert.equal(send("click").defaultPrevented, true);
    assert.equal(visible(), true);
    send("pointerdown", outside);
    assert.equal(document.activeElement, null);
    assert.equal(visible(), false, "clearing touch activation must also clear focus-within after a non-focusable canvas tap");
    assert.equal(blurs, 1);
    title.focus();
    send("pointerdown", outside);
    assert.equal(document.activeElement, title, "ordinary keyboard focus without owned touch activation is preserved");
    send("pointerdown"); send("pointerup"); send("click");
    trigger.focus();
    trigger.setAttribute("aria-expanded", "true");
    trigger.setAttribute("aria-controls", "menu");
    send("pointerdown", command);
    assert.equal(document.activeElement, trigger, "opening a portal command must not blur its anchor");
    assert.equal(visible(), true);
    assert.equal(send("click", command).defaultPrevented, false);
    trigger.removeAttribute("aria-expanded");
    send("pointerdown", outside);
    assert.equal(document.activeElement, null);
    assert.equal(visible(), false, "touch ownership remains dismissible after using the portal menu");
  } finally {
    stop?.();
    ["Element", "HTMLElement"].forEach((key, index) => {
      if (previous[index]) Object.defineProperty(globalThis, key, previous[index]);
      else delete globalThis[key];
    });
  }
});
