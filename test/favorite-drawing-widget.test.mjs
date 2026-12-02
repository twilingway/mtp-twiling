import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const root = fileURLToPath(new URL("../src/", import.meta.url));
const plain = (value) => JSON.parse(JSON.stringify(value));

function fixture() {
  const saved = new Map();
  const storage = {
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value)
  };
  const hooks = [];
  let cursor = 0;
  let effects = [];
  const context = vm.createContext({
    localStorage: storage,
    window: {
      innerWidth: 800,
      innerHeight: 600,
      addEventListener() {},
      removeEventListener() {}
    },
    document: {
      body: {},
      querySelector: () => ({ getBoundingClientRect: () => ({ bottom: 60 }) })
    },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    }
  });
  const jsx = (type, props) => ({ type, props });
  const react = {
    useState(initial) {
      const index = cursor++;
      hooks[index] ??= { value: typeof initial === "function" ? initial() : initial };
      return [
        hooks[index].value,
        (value) => {
          hooks[index].value = typeof value === "function" ? value(hooks[index].value) : value;
        }
      ];
    },
    useRef(initial) {
      const index = cursor++;
      return (hooks[index] ??= { current: initial });
    },
    useCallback(fn, deps) {
      const index = cursor++;
      const previous = hooks[index];
      if (!previous || !deps.every((item, i) => Object.is(item, previous.deps[i])))
        hooks[index] = { value: fn, deps };
      return hooks[index].value;
    },
    useLayoutEffect(fn, deps) {
      const index = cursor++;
      const previous = hooks[index];
      if (!previous || !deps.every((item, i) => Object.is(item, previous.deps[i]))) {
        hooks[index] = { deps };
        effects.push(fn);
      }
    }
  };
  const modules = new Map();
  const mocks = {
    react,
    "react-dom": { createPortal: (element) => element },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "i18n/messages.ts": { t: (value) => value },
    "screens/terminal/DrawingToolIcon.ts": { DrawingToolIcon: "icon" }
  };
  const load = (relative) => {
    const filename = path.resolve(root, relative).replace(/\.js$/, ".ts");
    const key = path.relative(root, filename).replaceAll(path.sep, "/");
    if (mocks[key]) return mocks[key];
    if (modules.has(key)) return modules.get(key).exports;
    const actual = key.endsWith("Widget.ts") ? filename + "x" : filename;
    const output = ts.transpileModule(readFileSync(actual, "utf8"), {
      fileName: actual,
      compilerOptions: {
        target: ts.ScriptTarget.ES2023,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX
      }
    }).outputText;
    const module = { exports: {} };
    modules.set(key, module);
    new vm.Script(`(function(require,module,exports){${output}\n})`, {
      filename: actual
    }).runInContext(context)(
      (specifier) =>
        mocks[specifier] ??
        load(path.relative(root, path.resolve(path.dirname(filename), specifier))),
      module,
      module.exports
    );
    return module.exports;
  };
  const render = (fn) => {
    cursor = 0;
    return fn();
  };
  return {
    saved,
    storage,
    context,
    render,
    flush: () => {
      const current = effects;
      effects = [];
      current.forEach((effect) => effect());
    },
    model: load("screens/terminal/drawings/favorite-drawing-widget.ts"),
    position: load("screens/terminal/drawings/floating-widget-position.ts"),
    load
  };
}

test("favorite widget visibility persists separately per owner and layout, tolerating corrupt or denied storage", () => {
  const f = fixture();
  const { readFavoriteWidgetVisibility: read, writeFavoriteWidgetVisibility: write } = f.model;
  assert.equal(read("one", "desktop", false), false);
  write("one", "desktop", true);
  write("one", "mobile", false);
  assert.equal(read("one", "desktop", false), true);
  assert.equal(read("one", "mobile", true), false);
  assert.equal(read("two", "desktop", false), false);
  f.saved.set([...f.saved.keys()][0], "unexpected");
  assert.equal(read("one", "desktop", false), false);
  f.storage.getItem = () => {
    throw new Error("denied");
  };
  f.storage.setItem = () => {
    throw new Error("denied");
  };
  assert.equal(read("one", "desktop", true), true);
  assert.doesNotThrow(() => write("one", "desktop", true));
});

test("visibility follows new favorites and stays scoped when owner/layout changes", () => {
  const f = fixture();
  const render = (owner = "one", mobile = false, favorites = false) =>
    f.render(() => f.model.useFavoriteWidgetVisibility(owner, mobile, favorites));
  assert.equal(render()[0], false);
  let [visible, setVisible] = render("one", false, true);
  assert.equal(visible, true);
  setVisible(false);
  assert.equal(render("one", false, true)[0], false);
  assert.equal(render("one", true, true)[0], true);
  assert.equal(render("two", false, true)[0], true);
  [visible, setVisible] = render("two", false, false);
  assert.equal(visible, false);
  setVisible(true);
  assert.equal(render("one", false, true)[0], false);
  assert.equal(render("two", false, false)[0], true);
});

test("favorite strip preserves saved order, removes duplicates and excludes unavailable or unknown tools", () => {
  const f = fixture();
  const result = f.model.favoriteDrawingTools([
    "rectangle",
    "segment",
    "rectangle",
    "unknown",
    "LineToolTweet"
  ]);
  assert.deepEqual(plain(result.map(({ item }) => item.id)), ["rectangle", "segment"]);
  assert.deepEqual(plain(result.map(({ group }) => group.id)), ["shapes", "lines"]);
});

test("favorite panel drag commits on release, cancels cleanly, restores position and clamps keyboard movement", () => {
  const f = fixture();
  const { FavoriteDrawingWidget } = f.load("screens/terminal/drawings/FavoriteDrawingWidget.ts");
  const chosen = [];
  let closed = 0;
  const props = {
    owner: "one",
    mobile: false,
    favorites: ["segment"],
    selected: () => true,
    onChoose: (group, item) => chosen.push([group.id, item.id]),
    onClose: () => closed++
  };
  const render = () => f.render(() => FavoriteDrawingWidget(props));
  let tree = render();
  tree.props.ref.current = {
    style: {},
    getBoundingClientRect: () => ({ width: 200, height: 40 })
  };
  f.flush();
  tree = render();
  const origin = { x: tree.props.style.left, y: tree.props.style.top };
  let captured = false;
  const target = {
    setPointerCapture: () => (captured = true),
    hasPointerCapture: () => captured,
    releasePointerCapture: () => (captured = false)
  };
  const event = {
    button: 0,
    pointerId: 1,
    clientX: 100,
    clientY: 100,
    currentTarget: target,
    preventDefault() {},
    stopPropagation() {}
  };
  const handle = () => tree.props.children[0].props;
  handle().onPointerDown(event);
  handle().onPointerMove({ ...event, clientX: 160, clientY: 180 });
  assert.equal(f.saved.size, 0, "pointermove alone must not replace saved position");
  handle().onPointerCancel();
  tree = render();
  assert.deepEqual({ x: tree.props.style.left, y: tree.props.style.top }, origin);
  assert.equal(f.saved.size, 0);
  handle().onPointerDown(event);
  handle().onPointerMove({ ...event, clientX: 160, clientY: 180 });
  handle().onPointerUp(event);
  assert.deepEqual(plain(f.position.readWidgetPosition("one", "favorites", "desktop")), {
    x: origin.x + 60,
    y: origin.y + 80
  });
  assert.equal(captured, false);
  handle().onLostPointerCapture();
  for (let i = 0; i < 80; i++) handle().onKeyDown({ ...event, key: "ArrowRight" });
  assert.equal(f.position.readWidgetPosition("one", "favorites", "desktop").x, 594);
  const reloaded = fixture();
  for (const [key, value] of f.saved) reloaded.saved.set(key, value);
  const ReloadedWidget = reloaded.load(
    "screens/terminal/drawings/FavoriteDrawingWidget.ts"
  ).FavoriteDrawingWidget;
  const restored = reloaded.render(() => ReloadedWidget(props));
  assert.deepEqual(plain(restored.props.style), { left: 594, top: origin.y + 80 });
  tree = render();
  const tools = tree.props.children[1].props.children;
  assert.equal(tools[0].props["aria-pressed"], true);
  tools[0].props.onClick();
  assert.deepEqual(chosen, [["lines", "segment"]]);
  tree.props.children[2].props.onClick();
  assert.equal(closed, 1);
});
