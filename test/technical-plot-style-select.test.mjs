import test from "node:test";
import assert from "node:assert/strict";
import { sourceModules } from "./helpers/watchlist-sections.mjs";

const load = sourceModules();
const { TECHNICAL_PLOT_STYLES } = load("model/technical-indicators/display.js");
const {
  technicalPlotStyleOptions: options,
  technicalPlotStylePopupPosition: position,
  nextTechnicalPlotStyleIndex: next
} = load("screens/terminal/technical-plot-style-options.js");
const jsx = (type, props) => ({ type, props });
const walk = (node, predicate) =>
  Array.isArray(node)
    ? node.flatMap((n) => walk(n, predicate))
    : node?.props
      ? [...(predicate(node) ? [node] : []), ...walk(node.props.children, predicate)]
      : [];

test("twelve plot choices retain the strict storage values and have distinct explanatory glyphs", () => {
  assert.deepEqual(
    options.map(({ value }) => value),
    [...TECHNICAL_PLOT_STYLES]
  );
  assert.equal(new Set(options.map(({ path }) => path)).size, 12);
  assert.ok(options.every(({ ru, en, path }) => ru && en && path));
  assert.equal(next(0, "ArrowUp"), 11);
  assert.equal(next(11, "ArrowDown"), 0);
  assert.equal(next(5, "Home"), 0);
  assert.equal(next(5, "End"), 11);
});

test("popup bounds fit 320px, portrait, landscape and a visible keyboard viewport", () => {
  for (const viewport of [
    { left: 0, top: 0, width: 320, height: 568 },
    { left: 0, top: 0, width: 390, height: 844 },
    { left: 0, top: 0, width: 844, height: 390 },
    { left: 0, top: 170, width: 390, height: 330 }
  ])
    for (const edge of [20, viewport.height - 70]) {
      const anchor = {
        left: viewport.width - 70,
        top: viewport.top + edge,
        bottom: viewport.top + edge + 38,
        width: 54
      };
      const popup = position(anchor, viewport);
      assert.ok(popup.left >= viewport.left + 8);
      assert.ok(popup.left + popup.width <= viewport.left + viewport.width - 8);
      assert.ok(popup.top >= viewport.top + 8);
      assert.ok(popup.top + popup.maxHeight <= viewport.top + viewport.height - 8);
      assert.ok(popup.maxHeight > 0 && popup.maxHeight <= 472);
    }
});

test("body scrolling the trigger outside the viewport never pushes the popup past either edge", () => {
  const viewport = { left: 0, top: 0, width: 390, height: 390 };
  for (const top of [-500, -100, 440, 900]) {
    const popup = position({ left: 300, top, bottom: top + 38, width: 54 }, viewport);
    assert.ok(popup.top >= 8);
    assert.ok(popup.top + popup.maxHeight <= 382);
    assert.ok(popup.maxHeight <= 374);
  }
});

function fixture(initial = "line", disabled = false) {
  const slots = [],
    effects = [],
    cleanups = [],
    changes = [];
  let cursor = 0,
    focus = 0;
  const documentListeners = new Map(),
    windowListeners = new Map();
  class Element {
    style = {};
    scrollTop = 0;
    clientHeight = 120;
    contains(target) {
      return target === this;
    }
    closest() {
      return this.focusable ? this : null;
    }
  }
  const dialog = new Element(),
    outside = new Element(),
    focusableOutside = new Element();
  focusableOutside.focusable = true;
  const trigger = new Element();
  trigger.closest = () => dialog;
  trigger.ownerDocument = { body: new Element() };
  trigger.focus = () => {
    focus++;
  };
  trigger.getBoundingClientRect = () => ({ left: 210, top: 90, bottom: 128, width: 54 });
  const popup = new Element();
  popup.querySelector = (query) => {
    const index = Number(query.match(/\d+/)[0]);
    return { focus: () => {}, offsetTop: index * 40, offsetHeight: 40 };
  };
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    Node: globalThis.Node,
    Element: globalThis.Element
  };
  globalThis.Node = Element;
  globalThis.Element = Element;
  globalThis.window = {
    innerWidth: 320,
    innerHeight: 568,
    addEventListener: (key, handler) => windowListeners.set(key, handler),
    removeEventListener: (key) => windowListeners.delete(key)
  };
  globalThis.document = {
    addEventListener: (key, handler) => documentListeners.set(key, handler),
    removeEventListener: (key) => documentListeners.delete(key)
  };
  const load = sourceModules({
    react: {
      useId: () => "plot-choices",
      useRef(value) {
        const index = cursor++;
        return (slots[index] ??= { current: value });
      },
      useState(value) {
        const index = cursor++;
        if (!(index in slots)) slots[index] = value;
        return [
          slots[index],
          (next) => {
            slots[index] = typeof next === "function" ? next(slots[index]) : next;
          }
        ];
      },
      useLayoutEffect: (effect) => effects.push(effect)
    },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-dom": {
      createPortal: (node, target) => ({ type: "portal", props: { children: node, target } })
    }
  });
  const { TechnicalPlotStyleSelect: Select } = load("screens/terminal/TechnicalPlotStyleSelect.js");
  const props = {
    value: initial,
    english: false,
    disabled,
    onChange: (value) => {
      props.value = value;
      changes.push(value);
    }
  };
  const render = () => {
    while (cleanups.length) cleanups.pop()?.();
    effects.length = 0;
    cursor = 0;
    const tree = Select(props);
    const button = walk(tree, (n) => n.props["aria-haspopup"] === "listbox")[0];
    button.props.ref.current = trigger;
    const list = walk(tree, (n) => n.props.role === "listbox")[0];
    if (list) list.props.ref.current = popup;
    effects.splice(0).forEach((effect) => cleanups.push(effect()));
    return { tree, button, list, items: walk(tree, (n) => n.props.role === "option") };
  };
  return {
    render,
    changes,
    props,
    dialog,
    popup,
    trigger,
    outside,
    focusableOutside,
    documentListeners,
    windowListeners,
    focused: () => focus,
    cleanup: () => {
      while (cleanups.length) cleanups.pop()?.();
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete globalThis[key];
        else globalThis[key] = value;
      }
    }
  };
}
const event = (key) => ({
  key,
  prevented: false,
  stopped: false,
  preventDefault() {
    this.prevented = true;
  },
  stopPropagation() {
    this.stopped = true;
  }
});

test("actual selector opens inside the modal, exposes twelve icon options and commits the last choice with focus restoration", () => {
  const f = fixture();
  try {
    let ui = f.render();
    assert.equal(ui.button.props["aria-expanded"], false);
    assert.equal(walk(ui.tree, (n) => n.type === "select").length, 0);
    ui.button.props.onClick();
    ui = f.render();
    assert.equal(ui.items.length, 12);
    assert.equal(walk(ui.tree, (n) => n.type === "portal")[0].props.target, f.dialog);
    assert.equal(ui.items[0].props["aria-selected"], true);
    const end = event("End");
    ui.list.props.onKeyDown(end);
    assert.equal(end.prevented, true);
    ui = f.render();
    assert.equal(ui.items[11].props.tabIndex, 0);
    assert.ok(f.popup.scrollTop > 0, "only the list scrolls to the final option");
    ui.list.props.onKeyDown(event("Enter"));
    assert.deepEqual(f.changes, ["horizontal-segments"]);
    assert.equal(f.render().button.props["data-plot-style"], "horizontal-segments");
    assert.equal(f.render().list, undefined);
    assert.equal(f.focused(), 1);
  } finally {
    f.cleanup();
  }
});

test("Escape cancels; outside nonfocusable clicks restore the trigger while normal focusable clicks keep focus; disabled controls stay closed", () => {
  const f = fixture("area");
  try {
    f.render().button.props.onClick();
    const escape = event("Escape");
    f.render().list.props.onKeyDown(escape);
    assert.ok(escape.prevented && escape.stopped);
    assert.deepEqual(f.changes, []);
    assert.equal(f.focused(), 1);
    f.render().button.props.onClick();
    f.render();
    f.documentListeners.get("pointerdown")({ target: f.outside });
    assert.equal(f.render().list, undefined);
    assert.equal(f.focused(), 2);
    assert.equal(f.documentListeners.size, 0);
    assert.equal(f.windowListeners.size, 0);
    f.render().button.props.onClick();
    f.render();
    f.documentListeners.get("pointerdown")({ target: f.focusableOutside });
    assert.equal(f.render().list, undefined);
    assert.equal(f.focused(), 2, "the clicked focusable control receives normal pointer focus");
    f.props.disabled = true;
    const ui = f.render();
    assert.equal(ui.button.props.disabled, true);
    ui.button.props.onClick();
    assert.equal(f.render().list, undefined);
  } finally {
    f.cleanup();
  }
});
