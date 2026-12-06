import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const base = new URL("../src/screens/terminal/drawings/", import.meta.url);
const plain = (value) => JSON.parse(JSON.stringify(value));
const tools = [
  "segment",
  "rayLine",
  "straightLine",
  "horizontalStraightLine",
  "horizontalRayLine",
  "verticalStraightLine",
  "rectangle",
  "fibonacciLine",
  "fibonacciExtension"
];
const load = (name, imports = {}, globals = {}) => {
  const filename = new URL(name, base);
  const source = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2023,
      jsx: ts.JsxEmit.ReactJSX
    }
  }).outputText;
  const module = { exports: {} };
  new vm.Script(`(function(require,module,exports){${source}\n})`, {
    filename: filename.pathname
  }).runInNewContext(globals)(
    (specifier) => {
      assert.ok(Object.hasOwn(imports, specifier), `Unexpected import ${specifier}`);
      return imports[specifier];
    },
    module,
    module.exports
  );
  return module.exports;
};
const helpers = load("mobile-object-widget.ts");
const annotations = load("../../../model/drawing-annotation.ts");

function menuDismissHarness({ mobile = true, kind = "drawing" } = {}) {
  class Node {
    constructor(inside = false) {
      this.inside = inside;
    }
    closest() {
      return null;
    }
  }
  const listeners = [];
  const document = {
    addEventListener(type, listener, options) {
      listeners.push({ type, listener, capture: options === true || options?.capture === true });
    },
    removeEventListener(type, listener) {
      const index = listeners.findIndex((item) => item.type === type && item.listener === listener);
      if (index >= 0) listeners.splice(index, 1);
    },
    querySelector: () => ({
      focus: () => {
        focused = "widget";
      }
    })
  };
  let focused = null;
  let groupDeletes = 0;
  let onMenuClose = () => {};
  const state = {
    selectedObject: "selected",
    contextMenu: {
      x: 128,
      y: 226,
      target:
        kind === "chart"
          ? { kind }
          : kind === "indicator"
            ? { kind, key: "ma" }
            : { kind, id: "selected" }
    },
    drawings: kind === "image" ? [] : [{ id: "selected", name: "segment", points: [] }],
    images: kind === "image" ? [{ id: "selected", name: "Photo", width: 100 }] : [],
    preferences: { chartSettings: {}, indicators: {} }
  };
  const controller = {
    tools: {
      deleteSelectedObjects: async () => {
        groupDeletes++;
      }
    },
    getSnapshot: () => state,
    setContext: (contextMenu) => {
      const closing = state.contextMenu !== null && contextMenu === null;
      state.contextMenu = contextMenu;
      if (closing) onMenuClose();
    },
    selectObject: (selectedObject) => {
      state.selectedObject = selectedObject;
      state.selectedObjects = [];
    }
  };
  const hooks = [];
  let cursor = 0;
  let pending = [];
  const Widget = () => {};
  const GroupWidget = () => {};
  const { ContextMenu } = load(
    "ContextMenu.tsx",
    {
      react: {
        useCallback: (fn) => fn,
        useRef(initial) {
          const index = cursor++;
          return (hooks[index] ??= { current: initial });
        },
        useState(initial) {
          const index = cursor++;
          const cell = (hooks[index] ??= { value: initial });
          return [
            cell.value,
            (value) => {
              cell.value = value;
            }
          ];
        },
        useEffect(effect, deps) {
          const index = cursor++;
          const previous = hooks[index];
          if (previous && deps.every((value, i) => Object.is(value, previous.deps[i]))) return;
          pending.push(() => {
            previous?.cleanup?.();
            hooks[index] = { deps, cleanup: effect() };
          });
        }
      },
      "react/jsx-runtime": {
        jsx: (type, props) => ({ type, props }),
        jsxs: (type, props) => ({ type, props }),
        Fragment: "fragment"
      },
      "../../../i18n/messages.js": { t: (value) => value },
      "../../../model/drawing-lock.js": load("../../../model/drawing-lock.ts"),
      "../../../model/drawing-model.js": { TOOL_NAMES: { segment: "Line" } },
      "../../../model/indicator-legend.js": { indicatorShown: () => true },
      "../state.js": { INDICATOR_NAMES: { ma: "MA" } },
      "../context.js": { useTerminal: () => ({ controller, state }) },
      "./controls/ChevronIcon.js": { ChevronIcon: "chevron" },
      "../ChartFitButton.js": { ChartFitButton: "chart-fit-button" },
      "../use-mobile-layout.js": { useMobileLayout: () => mobile },
      "./MobileObjectWidget.js": {
        useMobileObjectWidget: () => mobile,
        MobileObjectWidget: Widget
      },
      "./mobile-object-widget.js": helpers,
      "./SelectionGroupWidget.js": { SelectionGroupWidget: GroupWidget },
      "./mobile-object-menu-dismiss.js": load("mobile-object-menu-dismiss.ts", {}, { Node })
    },
    {
      document,
      Node,
      HTMLElement: Node,
      window: { innerWidth: 392, innerHeight: 783, getSelection: () => null }
    }
  );
  function render() {
    cursor = 0;
    pending = [];
    const tree = ContextMenu();
    hooks[0].current = state.contextMenu
      ? {
          contains: (target) => target.inside,
          querySelector: () => ({
            focus: () => {
              focused = "menu";
            }
          })
        }
      : null;
    for (const effect of pending) effect();
    return tree;
  }
  function dispatch(type, { inside = false, native = () => {}, ...values } = {}) {
    const event = {
      type,
      target: new Node(inside),
      pointerId: 7,
      isPrimary: true,
      pointerType: "touch",
      detail: 1,
      cancelable: true,
      stopped: false,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopImmediatePropagation() {
        this.stopped = true;
      },
      ...values
    };
    for (const entry of [...listeners]) {
      if (entry.type === type && entry.capture) entry.listener(event);
      if (event.stopped) return event;
    }
    native(event);
    for (const entry of [...listeners]) {
      if (entry.type === type && !entry.capture) entry.listener(event);
      if (event.stopped) break;
    }
    return event;
  }
  render();
  return {
    state,
    dispatch,
    render,
    Widget,
    GroupWidget,
    groupDeletes: () => groupDeletes,
    focused: () => focused,
    document,
    onMenuClose: (callback) => {
      onMenuClose = callback;
    },
    dispose: () => hooks.forEach((hook) => hook?.cleanup?.()),
    listeners
  };
}

test("first mobile object-menu outside gesture preserves selection through pointer, native touch and click phases", () => {
  for (const kind of ["drawing", "image"]) {
    const harness = menuDismissHarness({ kind });
    const received = [];
    const canvas = (event) => {
      received.push(event.type);
      if (event.type === "pointerdown") harness.state.selectedObject = null;
    };
    assert.ok(harness.dispatch("pointerdown", { native: canvas }).defaultPrevented);
    assert.equal(harness.state.contextMenu, null);
    assert.equal(harness.state.selectedObject, "selected");
    // Rerender removes the menu while the rest of this same gesture is still pending.
    assert.equal(harness.render().type, harness.Widget);
    for (const type of [
      "touchstart",
      "pointermove",
      "touchmove",
      "pointerup",
      "touchend",
      "mousedown",
      "mouseup",
      "click"
    ])
      assert.ok(harness.dispatch(type, { native: canvas }).defaultPrevented, type);
    assert.deepEqual(received, [], "no slot activation, SDK pan or outside button click");
    assert.equal(harness.state.selectedObject, "selected");
    harness.dispatch("pointerdown", { pointerId: 8, native: canvas });
    harness.dispatch("pointerup", { pointerId: 8, native: canvas });
    harness.dispatch("click", { pointerId: 8, native: canvas });
    assert.equal(harness.state.selectedObject, null);
    assert.equal(harness.render(), null);
    assert.deepEqual(received, ["pointerdown", "pointerup", "click"]);
    harness.dispose();
    assert.equal(harness.listeners.length, 0);
  }
});

test("mobile shield does not swallow menu actions, keyboard Escape or focus restoration", () => {
  const harness = menuDismissHarness();
  let action = false;
  assert.equal(harness.dispatch("pointerdown", { inside: true }).defaultPrevented, false);
  harness.dispatch("click", {
    inside: true,
    native: () => {
      action = true;
    }
  });
  assert.ok(action);
  assert.ok(harness.state.contextMenu);
  assert.equal(harness.focused(), "menu");
  harness.dispatch("keydown", { key: "Escape" });
  assert.equal(harness.state.contextMenu, null);
  assert.equal(harness.state.selectedObject, "selected");
  assert.equal(harness.render().type, harness.Widget);
  assert.equal(harness.focused(), "widget");
  harness.dispose();
});

test("menu Escape survives synchronous widget remount and competing document shortcuts", () => {
  for (const [kind, mobile] of [
    ["drawing", true],
    ["image", true],
    ["drawing", false],
    ["image", false]
  ]) {
    const harness = menuDismissHarness({ kind, mobile });
    const widget = componentHarness(
      kind === "drawing"
        ? { id: "selected", name: "segment", points: [] }
        : { id: "selected", name: "Photo" }
    );
    const widgetCleanup = widget.effects.map((effect) => effect());
    const widgetKey = widget.handlers.get("keydown").fn;
    let competingEscapes = 0;
    const globalShortcut = (event) => {
      if (event.key === "Escape") {
        competingEscapes++;
        harness.state.selectedObject = null;
      }
    };
    harness.document.addEventListener("keydown", globalShortcut);
    harness.onMenuClose(() => {
      assert.equal(harness.render().type, harness.Widget);
      // Reentrant mount during native dispatch must not turn this Escape into widget dismissal.
      harness.document.addEventListener("keydown", widgetKey);
    });
    const closingEscape = harness.dispatch("keydown", { key: "Escape" });
    assert.ok(closingEscape.defaultPrevented);
    assert.equal(competingEscapes, 0);
    assert.equal(harness.state.selectedObject, "selected");
    assert.equal(harness.state.contextMenu, null);
    assert.equal(harness.focused(), "widget");
    // A handled event is also safe if a reentrant listener is invoked directly.
    widgetKey(closingEscape);
    assert.equal(widget.state.selectedObject, "selected");
    harness.dispatch("keydown", { key: "Escape" });
    assert.equal(competingEscapes, 1);
    assert.equal(widget.state.selectedObject, null);
    assert.equal(harness.state.selectedObject, null);
    assert.equal(harness.render(), null);
    harness.document.removeEventListener("keydown", globalShortcut);
    harness.document.removeEventListener("keydown", widgetKey);
    widgetCleanup.forEach((cleanup) => cleanup());
    harness.dispose();
    assert.equal(harness.listeners.length, 0);
  }
});

test("desktop object menus and mobile chart/indicator menus retain ordinary outside actions", () => {
  for (const options of [{ mobile: false }, { kind: "chart" }, { kind: "indicator" }]) {
    const harness = menuDismissHarness(options);
    let clicked = false;
    harness.dispatch("pointerdown", {
      native: () => {
        harness.state.selectedObject = null;
      }
    });
    harness.dispatch("pointerup");
    harness.dispatch("click", {
      native: () => {
        clicked = true;
      }
    });
    assert.equal(harness.state.contextMenu, null);
    assert.equal(harness.state.selectedObject, null);
    assert.ok(clicked);
    harness.dispose();
  }
});

test("cancelled dismiss gesture cannot block the next pointer or keyboard activation", () => {
  const harness = menuDismissHarness();
  harness.dispatch("pointerdown");
  harness.render();
  harness.dispatch("pointercancel");
  let activations = 0;
  harness.dispatch("click", {
    detail: 0,
    pointerId: -1,
    native: () => {
      activations++;
    }
  });
  harness.dispatch("pointerdown", {
    pointerId: 9,
    native: () => {
      activations++;
    }
  });
  harness.dispatch("click", {
    pointerId: 9,
    native: () => {
      activations++;
    }
  });
  assert.equal(activations, 3);
  harness.dispose();
});

function renderContextMenu({ width, height, mobile, kind = "drawing" }) {
  const state = {
    selectedObject: "selected",
    contextMenu: { x: 128, y: 226, target: { kind, id: "selected" } },
    drawings: kind === "drawing" ? [{ id: "selected", name: "segment", points: [] }] : [],
    images: kind === "image" ? [{ id: "selected", name: "Photo", width: 100 }] : [],
    preferences: { chartSettings: {} }
  };
  const { ContextMenu } = load(
    "ContextMenu.tsx",
    {
      react: {
        useCallback: (fn) => fn,
        useEffect: () => {},
        useRef: (current) => ({ current }),
        useState: (initial) => [initial === false ? true : initial, () => {}]
      },
      "react/jsx-runtime": {
        jsx: (type, props) => ({ type, props }),
        jsxs: (type, props) => ({ type, props }),
        Fragment: "fragment"
      },
      "../../../i18n/messages.js": { t: (value) => value },
      "../../../model/drawing-lock.js": load("../../../model/drawing-lock.ts"),
      "../../../model/drawing-model.js": { TOOL_NAMES: { segment: "Line" } },
      "../../../model/indicator-legend.js": {},
      "../state.js": {},
      "../context.js": { useTerminal: () => ({ state, controller: {} }) },
      "./controls/ChevronIcon.js": { ChevronIcon: "chevron" },
      "../ChartFitButton.js": { ChartFitButton: "chart-fit-button" },
      "../use-mobile-layout.js": { useMobileLayout: () => mobile },
      "./MobileObjectWidget.js": { useMobileObjectWidget: () => mobile },
      "./SelectionGroupWidget.js": { SelectionGroupWidget: "selection-group-widget" },
      "./mobile-object-widget.js": helpers,
      "./mobile-object-menu-dismiss.js": load("mobile-object-menu-dismiss.ts")
    },
    { window: { innerWidth: width, innerHeight: height } }
  );
  return ContextMenu();
}

test("expanded mobile context menus retain a six pixel lower margin on phone viewports", () => {
  for (const [width, height] of [
    [392, 783],
    [320, 568]
  ]) {
    for (const kind of ["drawing", "image"]) {
      const menu = renderContextMenu({ width, height, mobile: true, kind });
      const { top, maxHeight } = menu.props.style;
      assert.equal(maxHeight, `calc(100dvh - ${top + 6}px)`);
      // The reported 566px expanded menu must scroll instead of crossing the bottom edge.
      const effectiveHeight = Math.min(566, height - top - 6);
      assert.ok(top + effectiveHeight <= height - 6);
      assert.ok(effectiveHeight > 40);
    }
  }
});

test("desktop context menu positioning and height remain unchanged", () => {
  assert.deepEqual(
    plain(renderContextMenu({ width: 1440, height: 900, mobile: false }).props.style),
    {
      left: 128,
      top: 226
    }
  );
});

test("widget clamps all edges on 392x783 and 320x568 without losing drag coordinates", () => {
  for (const [width, height] of [
    [392, 783],
    [320, 568]
  ]) {
    const viewport = { left: 0, top: 0, width, height };
    const size = { width: 306, height: 48 };
    assert.deepEqual(plain(helpers.clampObjectWidget({ x: -200, y: -100 }, size, viewport)), {
      x: 6,
      y: 6
    });
    assert.deepEqual(plain(helpers.clampObjectWidget({ x: 2000, y: 2000 }, size, viewport)), {
      x: width - 312,
      y: height - 54
    });
    assert.deepEqual(plain(helpers.clampObjectWidget({ x: 7, y: 70 }, size, viewport)), {
      x: 7,
      y: 70
    });
  }
});

test("widget reclamps for rotation and an offset visual viewport", () => {
  const bounds = { width: 306, height: 48 };
  const point = helpers.clampObjectWidget({ x: 400, y: 200 }, bounds, {
    left: 0,
    top: 0,
    width: 783,
    height: 392
  });
  assert.deepEqual(
    plain(helpers.clampObjectWidget(point, bounds, { left: 20, top: 90, width: 320, height: 300 })),
    { x: 28, y: 200 }
  );
});

test("default widget clears the chart heading at 390 and 500px and fits short viewports", () => {
  const size = { width: 302, height: 48 };
  for (const width of [390, 500]) {
    const point = helpers.defaultObjectWidgetPosition(
      size,
      { left: 0, top: 0, width, height: 844 },
      { top: 90, bottom: 175 }
    );
    assert.deepEqual(plain(point), { x: 12, y: 183 });
  }
  const above = helpers.defaultObjectWidgetPosition(
    size,
    { left: 0, top: 0, width: 390, height: 200 },
    { top: 90, bottom: 175 }
  );
  assert.deepEqual(plain(above), { x: 12, y: 34 });
  const tiny = helpers.defaultObjectWidgetPosition(
    size,
    { left: 0, top: 0, width: 320, height: 100 },
    { top: 20, bottom: 80 }
  );
  assert.ok(tiny.x >= 6 && tiny.x + size.width <= 314);
  assert.ok(tiny.y >= 6 && tiny.y + size.height <= 94);
});

test("only the selected visible object in the active snapshot is exposed", () => {
  const drawing = { id: "line", name: "segment" };
  const image = { id: "image", name: "photo" };
  assert.equal(helpers.selectedWidgetObject("line", [drawing], [image]).drawing, drawing);
  assert.equal(helpers.selectedWidgetObject("image", [drawing], [image]).image, image);
  assert.equal(helpers.selectedWidgetObject(null, [drawing], [image]), null);
  assert.equal(helpers.selectedWidgetObject("other-window", [drawing], [image]), null);
  assert.equal(helpers.selectedWidgetObject("line", [{ ...drawing, visible: false }], []), null);
  assert.equal(helpers.selectedWidgetObject("image", [], [{ ...image, visible: false }]), null);
});

function componentHarness(
  object,
  { storage = new Map(), owner = "owner", mobile = true, visualViewport } = {}
) {
  const handlers = new Map();
  const calls = [];
  const effects = [];
  const state = {
    owner,
    preferences: { chartSettings: {} },
    selectedObject: object.id,
    drawings: object.points ? [object] : [],
    images: object.points ? [] : [object]
  };
  const controller = {
    getSnapshot: () => state,
    updateDrawing: async (drawing) => {
      state.drawings = [drawing];
      calls.push(["update", drawing]);
    },
    setContext: (menu) => calls.push(["menu", menu]),
    selectObject: (id) => {
      state.selectedObject = id;
      calls.push(["select", id]);
    },
    tools: {
      scopeKey: () => state.chartScope ?? "chart-one",
      toggleSelectedLock: async () => {
        const selected = [...state.drawings, ...state.images].find(
          (item) => item.id === state.selectedObject
        );
        if (selected) selected.lock = !selected.lock;
      },
      deleteObject: async (id) => calls.push(["delete", id])
    },
    notify: (value) => calls.push(["notify", value])
  };
  class Node {}
  class Element extends Node {
    constructor(ancestor = null) {
      super();
      this.ancestor = ancestor;
    }
    closest(selector) {
      return selector.split(", ").includes(this.ancestor) ? this : null;
    }
  }
  const events = {
    addEventListener: (name, fn, capture) => handlers.set(name, { fn, capture }),
    removeEventListener: (name) => handlers.delete(name)
  };
  const persistence = load(
    "floating-widget-position.ts",
    {},
    {
      localStorage: {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => storage.set(key, value)
      }
    }
  );
  const hooks = [];
  let cursor = 0;
  const module = load(
    "MobileObjectWidget.tsx",
    {
      react: {
        useCallback: (fn) => fn,
        useEffect: (fn) => effects.push(fn),
        useLayoutEffect: () => {},
        useRef: (current) => (hooks[cursor++] ??= { current }),
        useState: (initial) => {
          const index = cursor++;
          const cell = (hooks[index] ??= {
            value: typeof initial === "function" ? initial() : initial
          });
          return [
            cell.value,
            (next) => {
              cell.value = typeof next === "function" ? next(cell.value) : next;
            }
          ];
        },
        useSyncExternalStore: (_subscribe, get) => get()
      },
      "react/jsx-runtime": {
        jsx: (type, props) => ({ type, props }),
        jsxs: (type, props) => ({ type, props }),
        Fragment: "fragment"
      },
      "../../../i18n/messages.js": { t: (value) => value },
      "../../../model/drawing-annotation.js": annotations,
      "../../../model/drawing-lock.js": load("../../../model/drawing-lock.ts"),
      "../../../model/drawing-model.js": {
        TOOL_NAMES: Object.fromEntries(tools.map((name) => [name, name])),
        drawingStyle: (drawing) => ({
          color: "#f4df30",
          width: 2,
          lineStyle: "solid",
          ...drawing.settings
        })
      },
      "../context.js": { useTerminal: () => ({ controller, state }) },
      "../DrawingToolIcon.js": { DrawingToolIcon: "tool-icon" },
      "../drawing-toolbar-lock.js": {
        toggleToolbarLock: (target) => target.tools.toggleSelectedLock()
      },
      "./mobile-object-widget.js": helpers,
      "./floating-widget-position.js": persistence
    },
    {
      document: events,
      Node,
      Element,
      window: { innerWidth: 392, innerHeight: 783, visualViewport }
    }
  );
  const render = () => {
    cursor = 0;
    return module.MobileObjectWidget({ mobile });
  };
  const tree = render();
  const nodes = [];
  function visit(node) {
    if (!node || typeof node !== "object") return;
    nodes.push(node);
    for (const child of [node.props?.children].flat(Infinity)) visit(child);
  }
  visit(tree);
  const find = (label) => nodes.find((node) => node.props?.["aria-label"] === label);
  return {
    tree,
    nodes,
    find,
    calls,
    state,
    effects,
    handlers,
    Node,
    Element,
    render,
    storage,
    persistence
  };
}

test("all existing drawing types expose working style controls and preserve previous edits", () => {
  for (const name of tools) {
    const harness = componentHarness({
      id: name,
      name,
      points: [],
      settings: { text: "Retained" }
    });
    harness.find("Цвет линий").props.onChange({ currentTarget: { value: "#ff0000" } });
    harness.find("Цвет текста").props.onChange({ currentTarget: { value: "#00ff00" } });
    harness.find("Толщина линии").props.onChange({ currentTarget: { value: "4" } });
    harness.find("Стиль линии").props.onChange({ currentTarget: { value: "dotted" } });
    const settings = harness.state.drawings[0].settings;
    assert.deepEqual(plain(settings), {
      text: "Retained",
      color: "#ff0000",
      ...(name.startsWith("fibonacci") ? { oneColor: true } : {}),
      textColor: "#00ff00",
      width: 4,
      lineStyle: "dotted"
    });
    harness.find("Удалить").props.onClick();
    assert.deepEqual(harness.calls.at(-1), ["delete", name]);
    harness.find("Другие действия").props.onClick({
      currentTarget: { getBoundingClientRect: () => ({ left: 100, bottom: 140 }) }
    });
    assert.deepEqual(plain(harness.calls.at(-1)), [
      "menu",
      { x: 100, y: 144, target: { kind: "drawing", id: name } }
    ]);
  }
});

test("images expose only applicable actions and ellipsis opens the image menu", () => {
  const harness = componentHarness({ id: "photo", name: "Photo" });
  assert.equal(harness.find("Цвет линий"), undefined);
  assert.equal(harness.find("Цвет текста"), undefined);
  assert.equal(harness.find("Толщина линии"), undefined);
  assert.equal(harness.find("Стиль линии"), undefined);
  harness.find("Удалить").props.onClick();
  assert.deepEqual(harness.calls.at(-1), ["delete", "photo"]);
  harness
    .find("Другие действия")
    .props.onClick({ currentTarget: { getBoundingClientRect: () => ({ left: 12, bottom: 80 }) } });
  assert.deepEqual(plain(harness.calls.at(-1)), [
    "menu",
    { x: 12, y: 84, target: { kind: "image", id: "photo" } }
  ]);
});

test("outside dismissal runs in capture phase and never consumes the canvas pointer event", () => {
  const harness = componentHarness({ id: "line", name: "segment", points: [] });
  const cleanup = harness.effects.map((effect) => effect());
  assert.equal(harness.handlers.get("pointerdown").capture, true);
  harness.handlers.get("pointerdown").fn({
    target: new harness.Node(),
    preventDefault: () => assert.fail("canvas event consumed"),
    stopPropagation: () => assert.fail("canvas propagation stopped")
  });
  assert.deepEqual(harness.calls.at(-1), ["select", null]);
  for (const remove of cleanup) remove();
  assert.equal(harness.handlers.size, 0);
});

test("chart pointerdown retains selection for virtual annotation handles and lets chart hits own blank deselection", () => {
  const loadSource = sourceLoader();
  const { hitDrawing } = loadSource("model/drawing-model.ts");
  const table = {
    id: "table",
    name: "table",
    points: [{ timestamp: 100, value: 150 }],
    settings: {
      annotation: {
        table: {
          cells: [
            ["a", "b"],
            ["c", "d"]
          ],
          columnWidths: [80, 120],
          rowHeights: [30, 40]
        }
      }
    }
  };
  const project = ({ timestamp: x, value: y }) => ({ x, y });
  for (const mobile of [false, true]) {
    const harness = componentHarness(table, { mobile });
    const cleanup = harness.effects.map((effect) => effect());
    const chartPointerDown = (point) => {
      harness.handlers.get("pointerdown").fn({ target: new harness.Element(".chart-body") });
      const hit = hitDrawing(harness.state.drawings, point, project, 800, 600, 4, {
        selectedId: harness.state.selectedObject
      });
      // ChartSurface owns hit-based selection after the document capture listeners.
      harness.state.selectedObject = hit?.id ?? null;
      return hit;
    };
    assert.deepEqual(plain(chartPointerDown({ x: 180, y: 160 })), {
      id: table.id,
      target: { kind: "derived", tool: "table", role: "column", index: 0 },
      cursor: "ew-resize",
      controlId: "table:column:0",
      controlPixel: { x: 180, y: 185 }
    });
    assert.equal(harness.state.selectedObject, table.id);
    assert.equal(chartPointerDown({ x: 700, y: 500 }), null);
    assert.equal(harness.state.selectedObject, null);
    cleanup.forEach((remove) => remove());
  }
});

test("native toolbar, menu and object-tree transitions retain the selected object", () => {
  for (const object of [
    { id: "line", name: "segment", points: [] },
    { id: "image", name: "Photo" }
  ]) {
    const harness = componentHarness(object);
    const cleanup = harness.effects.map((effect) => effect());
    const dispatch = (type, target) =>
      harness.handlers.get(type).fn({
        target,
        preventDefault: () => assert.fail("related control event consumed"),
        stopPropagation: () => assert.fail("related control propagation stopped")
      });
    // Tap the left lock, focus the portalled sheet, activate its row, restore trigger focus.
    for (const [type, ancestor] of [
      ["pointerdown", ".drawing-toolbar"],
      ["pointerdown", ".favorite-drawing-widget"],
      ["focusin", ".favorite-drawing-widget"],
      ["pointerdown", ".chart-body"],
      ["focusin", "#drawing-toolbar-menu"],
      ["pointerdown", "#drawing-toolbar-menu"],
      ["focusin", ".drawing-toolbar"],
      ["pointerdown", "#objects-view"],
      ["focusin", "#objects-view"],
      ["pointerdown", ".selected-drawing-lock"],
      ["focusin", ".selected-drawing-lock"]
    ]) {
      dispatch(type, new harness.Element(ancestor));
      assert.equal(harness.state.selectedObject, object.id, `${type}: ${ancestor}`);
    }
    assert.deepEqual(harness.calls, []);
    dispatch("pointerdown", new harness.Element());
    assert.equal(harness.state.selectedObject, null, "outside app controls still deselect");
    for (const remove of cleanup) remove();
    assert.equal(harness.handlers.size, 0);
  }
});

test("Escape dismisses the selection and handle uses pointer capture without opening a menu", () => {
  const harness = componentHarness({ id: "line", name: "segment", points: [] });
  harness.effects.forEach((effect) => effect());
  let prevented = false;
  harness.handlers.get("keydown").fn({
    key: "Escape",
    preventDefault: () => {
      prevented = true;
    }
  });
  assert.ok(prevented);
  assert.deepEqual(harness.calls.at(-1), ["select", null]);
  const capture = [];
  const handle = harness.find("Переместить панель");
  const target = {
    setPointerCapture: (id) => capture.push(["capture", id]),
    hasPointerCapture: () => true,
    releasePointerCapture: (id) => capture.push(["release", id])
  };
  handle.props.onPointerDown({
    button: 0,
    pointerId: 7,
    clientX: 15,
    clientY: 100,
    preventDefault() {},
    currentTarget: target
  });
  handle.props.onPointerUp({ pointerId: 7, currentTarget: target });
  assert.deepEqual(capture, [
    ["capture", 7],
    ["release", 7]
  ]);
  assert.equal(
    harness.calls.some(([type]) => type === "menu"),
    false
  );
});

test("dragged position survives reload and chart changes with independent owner and layout slots", () => {
  const harness = componentHarness({ id: "line", name: "segment", points: [] });
  harness.tree.props.ref.current = {
    style: {},
    getBoundingClientRect: () => ({ width: 306, height: 48 })
  };
  const handle = harness.find("Переместить панель");
  handle.props.onPointerDown({
    button: 0,
    pointerId: 1,
    clientX: 12,
    clientY: 108,
    preventDefault() {},
    currentTarget: { setPointerCapture() {} }
  });
  handle.props.onPointerMove({ pointerId: 1, clientX: 60, clientY: 300 });
  assert.deepEqual(plain(harness.render().props.style), { left: 60, top: 300 });
  handle.props.onPointerUp({ pointerId: 1, currentTarget: { hasPointerCapture: () => false } });
  const reload = (options = {}) =>
    componentHarness(
      { id: "other-line", name: "segment", points: [] },
      { storage: harness.storage, ...options }
    );
  assert.deepEqual(plain(reload().tree.props.style), { left: 60, top: 300 });
  assert.deepEqual(plain(reload({ mobile: false }).tree.props.style), { left: 12, top: 108 });
  assert.deepEqual(plain(reload({ owner: "other" }).tree.props.style), { left: 12, top: 108 });
  harness.state.chartScope = "chart-two";
  assert.deepEqual(plain(harness.render().props.style), { left: 60, top: 300 });
  harness.state.chartScope = "chart-one";
  assert.deepEqual(plain(harness.render().props.style), { left: 60, top: 300 });
});

test("cancelled and lost-capture drags restore the prior position without writing storage", () => {
  for (const event of ["onPointerCancel", "onLostPointerCapture"]) {
    const harness = componentHarness({ id: "line", name: "segment", points: [] });
    harness.tree.props.ref.current = {
      style: {},
      getBoundingClientRect: () => ({ width: 306, height: 48 })
    };
    const handle = harness.find("Переместить панель");
    handle.props.onPointerDown({
      button: 0,
      pointerId: 1,
      clientX: 12,
      clientY: 108,
      preventDefault() {},
      currentTarget: { setPointerCapture() {} }
    });
    handle.props.onPointerMove({ pointerId: 1, clientX: 60, clientY: 300 });
    assert.deepEqual(plain(harness.render().props.style), { left: 60, top: 300 });
    handle.props[event]();
    assert.deepEqual(plain(harness.render().props.style), { left: 12, top: 108 });
    assert.equal(harness.storage.size, 0);
  }
});

test("keyboard widget movement persists immediately and settings and lock actions work on desktop", () => {
  const harness = componentHarness({ id: "line", name: "segment", points: [] }, { mobile: false });
  harness.tree.props.ref.current = {
    style: {},
    getBoundingClientRect: () => ({ width: 306, height: 48 })
  };
  harness.find("Переместить панель").props.onKeyDown({
    key: "ArrowRight",
    preventDefault() {},
    stopPropagation() {}
  });
  assert.deepEqual(plain(harness.persistence.readWidgetPosition("owner", "object", "desktop")), {
    x: 24,
    y: 108
  });
  harness.find("Заблокировать объект").props.onClick();
  assert.equal(harness.state.drawings[0].lock, true);
  assert.equal(harness.tree.props["data-widget-layout"], "desktop");
  assert.ok(harness.find("Настройки"));
});

test("widget width and position use the visible viewport during pinch zoom", () => {
  const harness = componentHarness(
    { id: "line", name: "segment", points: [] },
    { visualViewport: { offsetLeft: 20, offsetTop: 90, width: 240, height: 300 } }
  );
  const element = {
    style: {},
    getBoundingClientRect: () => ({ width: Number.parseFloat(element.style.maxWidth), height: 88 })
  };
  harness.tree.props.ref.current = element;
  harness.find("Переместить панель").props.onKeyDown({
    key: "ArrowRight",
    preventDefault() {},
    stopPropagation() {}
  });
  assert.equal(element.style.maxWidth, "228px");
  assert.deepEqual(plain(harness.render().props.style), { left: 26, top: 108 });
});

test("desktop and mobile return the object widget after their context menu closes", () => {
  for (const mobile of [false, true]) {
    const harness = menuDismissHarness({ mobile });
    harness.state.contextMenu = null;
    const widget = harness.render();
    assert.equal(widget.type, harness.Widget);
    assert.equal(widget.props.mobile, mobile);
    harness.dispose();
  }
});

test("desktop and mobile group selection uses its own widget and Delete action", () => {
  for (const mobile of [false, true]) {
    const harness = menuDismissHarness({ mobile });
    harness.state.contextMenu = null;
    harness.state.selectedObject = null;
    harness.state.selectedObjects = ["a", "b"];
    harness.state.drawings = ["a", "b"].map((id) => ({ id, name: "segment", points: [] }));
    const widget = harness.render();
    assert.equal(widget.type, harness.GroupWidget);
    assert.equal(widget.props.mobile, mobile);
    const event = harness.dispatch("keydown", { key: "Delete" });
    assert.equal(event.defaultPrevented, true);
    assert.equal(harness.groupDeletes(), 1);
    harness.dispose();
  }
});

test("widget position reader rejects corrupt and non-finite persisted data", () => {
  for (const raw of [
    "{",
    "null",
    "[]",
    '"point"',
    '{"x":12}',
    '{"x":"12","y":108}',
    '{"x":1e999,"y":108}'
  ]) {
    const persistence = load(
      "floating-widget-position.ts",
      {},
      {
        localStorage: { getItem: () => raw }
      }
    );
    assert.equal(persistence.readWidgetPosition("owner", "object", "desktop"), null);
  }
});

test("widget positions isolate owner, widget and layout and gracefully tolerate unavailable storage", () => {
  const saved = new Map();
  const persistence = load(
    "floating-widget-position.ts",
    {},
    {
      localStorage: {
        getItem: (key) => saved.get(key) ?? null,
        setItem: (key, value) => saved.set(key, value)
      }
    }
  );
  const point = { x: 120, y: 170 };
  persistence.writeWidgetPosition("owner", "object", "desktop", point);
  point.x = 0;
  assert.deepEqual(plain(persistence.readWidgetPosition("owner", "object", "desktop")), {
    x: 120,
    y: 170
  });
  for (const [owner, widget, layout] of [
    ["other-owner", "object", "desktop"],
    ["owner", "favorites", "desktop"],
    ["owner", "object", "mobile"]
  ])
    assert.equal(persistence.readWidgetPosition(owner, widget, layout), null);
  persistence.writeWidgetPosition("owner", "object", "desktop", { x: Infinity, y: 7 });
  assert.deepEqual(plain(persistence.readWidgetPosition("owner", "object", "desktop")), {
    x: 120,
    y: 170
  });
  const blocked = load(
    "floating-widget-position.ts",
    {},
    {
      localStorage: {
        getItem: () => {
          throw new Error("denied");
        },
        setItem: () => {
          throw new Error("quota");
        }
      }
    }
  );
  assert.equal(blocked.readWidgetPosition("owner", "object", "desktop"), null);
  assert.doesNotThrow(() => blocked.writeWidgetPosition("owner", "object", "desktop", point));
  const missing = load("floating-widget-position.ts");
  assert.equal(missing.readWidgetPosition("owner", "object", "desktop"), null);
  assert.doesNotThrow(() => missing.writeWidgetPosition("owner", "object", "desktop", point));
});
