import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as jsxRuntime from "react/jsx-runtime";

const load = sourceLoader({ "i18n/messages.ts": { t: (value) => value } });
const { createDrawingInput, createDrawingContextSource, drawingHandleRadius } = load(
  "screens/terminal/chart-drawing-touch.ts"
);
const { hitDrawing, paintDrawings } = load("model/drawing-model.ts");

function fixture(tool = "segment") {
  let preview = null;
  const drawings = [],
    capture = new Set();
  const state = { activeTool: tool, preferences: { chartSettings: {} } };
  const input = createDrawingInput(
    {
      getSnapshot: () => state,
      setPreview: (value) => {
        preview = value;
      },
      addDrawing: (value) => drawings.push(value),
      notify: (value) => assert.fail(value)
    },
    ({ x, y }) => ({ timestamp: x, value: y })
  );
  const event = (type = "touch", id = 1) => ({
    pointerId: id,
    pointerType: type,
    ctrlKey: false,
    metaKey: false,
    preventDefault() {},
    stopPropagation() {},
    currentTarget: {
      setPointerCapture: (id) => capture.add(id),
      hasPointerCapture: (id) => capture.has(id),
      releasePointerCapture: (id) => capture.delete(id)
    }
  });
  return { input, event, drawings, capture, preview: () => preview };
}

for (const tool of ["segment", "rectangle", "rayLine", "straightLine", "fibonacciLine"]) {
  test(`${tool}: one captured touch drag previews and commits exact release anchor once`, () => {
    const f = fixture(tool),
      event = f.event();
    assert.equal(f.input.down(event, { x: 100, y: 200 }), true);
    assert.equal(f.capture.has(1), true);
    f.input.move(event, { x: 200, y: 300 });
    assert.deepEqual(f.preview().points, [
      { timestamp: 100, value: 200 },
      { timestamp: 200, value: 300 }
    ]);
    assert.equal(f.drawings.length, 0);
    assert.equal(f.input.up(event, { x: 250, y: 350 }), true);
    assert.deepEqual(f.drawings[0].points, [
      { timestamp: 100, value: 200 },
      { timestamp: 250, value: 350 }
    ]);
    assert.equal(f.preview(), null);
    assert.equal(f.capture.size, 0);
    assert.equal(f.input.up(event, { x: 250, y: 350 }), false);
    assert.equal(f.drawings.length, 1);
  });
}

test("cancel and stationary touch discard preview; another pointer cannot complete a gesture", () => {
  const f = fixture();
  f.input.down(f.event(), { x: 100, y: 100 });
  assert.equal(f.input.up(f.event("touch", 2), { x: 200, y: 200 }), false);
  f.input.cancel();
  assert.equal(f.preview(), null);
  assert.equal(f.input.up(f.event(), { x: 200, y: 200 }), false);
  f.input.down(f.event(), { x: 100, y: 100 });
  f.input.up(f.event(), { x: 101, y: 101 });
  assert.equal(f.drawings.length, 0);
  assert.equal(f.preview(), null);
});

test("mouse keeps two-click creation and does not capture the pointer", () => {
  const f = fixture(),
    event = f.event("mouse");
  f.input.down(event, { x: 100, y: 100 });
  f.input.up(event, { x: 200, y: 200 });
  assert.equal(f.drawings.length, 0);
  f.input.down(event, { x: 300, y: 400 });
  assert.deepEqual(f.drawings[0].points, [
    { timestamp: 100, value: 100 },
    { timestamp: 300, value: 400 }
  ]);
  assert.equal(f.capture.size, 0);
});

test("object hold suppresses Android MouseEvent contextmenu, including delayed release; physical mouse resets it", () => {
  const source = createDrawingContextSource();
  source.down({ pointerType: "touch", timeStamp: 100 }, true);
  assert.equal(source.suppress({ timeStamp: 2500 }), true);
  source.up({ timeStamp: 2600 });
  assert.equal(source.suppress({ timeStamp: 2700 }), true);
  assert.equal(source.suppress({ timeStamp: 3900 }), false);
  source.down({ pointerType: "mouse", timeStamp: 2800 }, true);
  assert.equal(source.suppress({ timeStamp: 2801 }), false);
  source.down({ pointerType: "touch", timeStamp: 2900 }, false);
  assert.equal(source.suppress({ timeStamp: 3400 }), false);
  source.down({ pointerType: "touch", timeStamp: 4000 }, true);
  source.up({ timeStamp: 4100 });
  assert.equal(source.suppress({ timeStamp: 4101 }), true);
  source.keyboard();
  assert.equal(
    source.suppress({ timeStamp: 4102 }),
    false,
    "keyboard menu resets drawing-touch provenance"
  );
});

test("touch anchors have 44px targets and 26px visual diameter while mouse defaults stay unchanged", () => {
  const drawing = {
    id: "line",
    name: "segment",
    points: [
      { timestamp: 100, value: 100 },
      { timestamp: 200, value: 100 }
    ]
  };
  const project = ({ timestamp, value }) => ({ x: timestamp, y: value });
  assert.equal(hitDrawing([drawing], { x: 100, y: 121 }, project, 400, 400), null);
  assert.deepEqual(hitDrawing([drawing], { x: 100, y: 121 }, project, 400, 400, 22), {
    id: "line",
    target: { kind: "anchor", index: 0 },
    cursor: "move",
    controlId: "segment:anchor:0",
    controlPixel: { x: 100, y: 100 }
  });
  assert.equal(hitDrawing([drawing], { x: 100, y: 123 }, project, 400, 400, 22), null);
  const radii = [];
  const ctx = new Proxy(
    { arc: (_x, _y, radius) => radii.push(radius) },
    {
      get: (target, key) => target[key] ?? (() => {}),
      set: (target, key, value) => {
        target[key] = value;
        return true;
      }
    }
  );
  paintDrawings(ctx, [drawing], project, 400, 400, "line");
  paintDrawings(ctx, [drawing], project, 400, 400, "line", 13);
  assert.deepEqual(radii, [5, 5, 13, 13]);
});

test("image native hold does not open a menu; real mouse right-click still does", () => {
  const contexts = [],
    selected = [];
  const state = {
    preferences: { chartSettings: {} },
    images: [{ id: "image", point: {}, blob: {} }]
  };
  const controller = {
    getSnapshot: () => state,
    update: (patch) => Object.assign(state, patch),
    selectObject: (id) => selected.push(id),
    setContext: (value) => contexts.push(value)
  };
  const modules = {
    react: {
      useEffect() {},
      useLayoutEffect() {},
      useMemo: (fn) => fn(),
      useState: () => ["", () => {}],
      useRef: () => ({ current: null })
    },
    "react/jsx-runtime": jsxRuntime,
    "../../i18n/messages.js": { t: (value) => value },
    "../../model/drawing-lock.js": load("model/drawing-lock.ts"),
    "../../model/drawing-toolbar.js": load("model/drawing-toolbar.ts"),
    "../../model/drawing-tool-policy.js": load("model/drawing-tool-policy.ts"),
    "./context.js": { useTerminal: () => ({ controller, state }) },
    "./drawing-projection.js": {},
    "./chart-drawing-touch.js": { createDrawingContextSource }
  };
  const module = { exports: {} };
  const source = ts.transpileModule(
    readFileSync(new URL("../src/screens/terminal/ImageLayer.tsx", import.meta.url), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX
      }
    }
  ).outputText;
  vm.runInThisContext(`(function(require,module,exports,Element){${source}\n})`)(
    (name) => {
      assert.ok(Object.hasOwn(modules, name), name);
      return modules[name];
    },
    module,
    module.exports,
    class {}
  );
  const layer = module.exports.ImageLayer({ drawingProjection: {} });
  const child = layer.props.children[0];
  const image = child.type(child.props);
  const event = (pointerType, timeStamp, button = 0) => ({
    pointerType,
    timeStamp,
    button,
    target: null,
    preventDefault() {},
    stopPropagation() {}
  });
  image.props.onPointerDown(event("touch", 100));
  image.props.onContextMenu({ ...event(undefined, 800), nativeEvent: { timeStamp: 800 } });
  assert.equal(contexts.length, 0);
  image.props.onPointerUp(event("touch", 850));
  image.props.onContextMenu({ ...event(undefined, 900), nativeEvent: { timeStamp: 900 } });
  assert.equal(contexts.length, 0);
  image.props.onPointerDown(event("mouse", 950, 2));
  image.props.onContextMenu({
    ...event(undefined, 951),
    clientX: 10,
    clientY: 20,
    nativeEvent: { timeStamp: 951 }
  });
  assert.equal(contexts.length, 1);
  assert.deepEqual(contexts[0], { x: 10, y: 20, target: { kind: "image", id: "image" } });
  assert.ok(selected.includes("image"));
});

test("ChartSurface preserves drawing ownership and routes Ctrl marquee before camera while retaining Ctrl clone", () => {
  const state = {
    owner: "owner",
    activeTool: null,
    rows: [],
    drawings: [
      {
        id: "line",
        name: "segment",
        points: [
          { timestamp: 100, value: 100 },
          { timestamp: 200, value: 100 }
        ]
      }
    ],
    preferences: {
      engine: "lightweight",
      timeframe: "1d",
      technicalIndicators: [],
      indicators: {},
      chartSettings: {}
    }
  };
  let begins = 0,
    previews = 0,
    cancellations = 0,
    panBegins = 0,
    inspectionClears = 0,
    crosshairClears = 0;
  const finished = [];
  const created = [];
  const cameraCalls = [];
  const inspectionCalls = [];
  const openedMenus = [];
  let inspectionOwner = null;
  let activateInspection;
  let keyboardMenus = 0;
  let drawingInput;
  const { registerDrawingCompletion, finishEditorDrawing } = load(
    "screens/terminal/drawing-input-completion.ts"
  );
  const controller = {
    chart: {
      beginPan: () => panBegins++,
      plotSize: () => ({ width: 400, height: 400 }),
      pointToPixel: ({ timestamp, value }) => ({ x: timestamp, y: value }),
      pixelToPoint: (x, y) => ({ timestamp: x, value: y })
    },
    getSnapshot: () => state,
    setCrosshair: (bar) => {
      if (bar === null) crosshairClears++;
    },
    update: (patch) => Object.assign(state, patch),
    setContext(value) {
      if (value) openedMenus.push(value);
    },
    setPreview(value) {
      state.preview = value;
    },
    addDrawing(value) {
      created.push(value);
    },
    selectObject: (id) => {
      state.selectedObject = id;
    },
    selectObjects: (ids) => {
      state.selectedObjects = ids;
      state.selectedObject = ids.length === 1 ? ids[0] : null;
    },
    editing: {
      beginGesture: () => ++begins,
      gestureActive: () => true,
      previewGesture: () => previews++,
      cancelGesture: () => cancellations++,
      finishGesture: (token) => {
        finished.push(token);
        return Promise.resolve();
      }
    }
  };
  const noop = () => {};
  const modules = {
    react: {
      useEffect() {},
      useMemo: (fn) => fn(),
      useCallback: (fn) => fn,
      useRef: () => ({ current: null })
    },
    "react/jsx-runtime": jsxRuntime,
    "../../i18n/messages.js": { t: (value) => value },
    "../../model/drawing-model.js": load("model/drawing-model.ts"),
    "../../model/drawing-annotation-measure.js": load("model/drawing-annotation-measure.ts"),
    "../../model/drawing-annotation.js": load("model/drawing-annotation.ts"),
    "../../model/backup-format.js": load("model/backup-format.ts"),
    "../../model/drawing-lock.js": load("model/drawing-lock.ts"),
    "../../model/drawing-toolbar.js": load("model/drawing-toolbar.ts"),
    "../../model/drawing-magnet.js": { snapDrawingPoint: (point) => point },
    "../../model/drawing-anchor-edit.js": load("model/drawing-anchor-edit.ts"),
    "../../model/drawing-tool-policy.js": load("model/drawing-tool-policy.ts"),
    "../../model/theme.js": {},
    "../../charts/price-format.js": {
      chartPriceFormat: () => ({ precision: 2 }),
      nativePriceStep: () => 1,
      roundPriceToStep: (value) => value
    },
    "../../model/selected-instrument.js": { selectedMarketRow: () => null },
    "../../charts/navigation.js": load("charts/navigation.ts"),
    "./chart-lifecycle.js": {},
    "./drawing-space.js": load("screens/terminal/drawing-space.ts"),
    "./chart-drawing-cursor.js": load("screens/terminal/chart-drawing-cursor.ts"),
    "./drawing-space-choice.js": {
      useDrawingSpaceChoice: () => ({ choose: () => undefined, chooser: null })
    },
    "./drawing-market-context.js": load("screens/terminal/drawing-market-context.ts"),
    "./ChartCanvas.js": {},
    "./visible-drawings.js": load("screens/terminal/visible-drawings.ts"),
    "./chart-native-pan.js": load("screens/terminal/chart-native-pan.ts"),
    "./chart-drawing-selection-bridge.js": load(
      "screens/terminal/chart-drawing-selection-bridge.ts"
    ),
    "./chart-drawing-drag.js": load("screens/terminal/chart-drawing-drag.ts"),
    "./chart-drawing-hit.js": load("screens/terminal/chart-drawing-hit.ts"),
    "./drawings/AnnotationInlineEditor.js": {},
    "./drawings/DrawingFinishButton.js": {},
    "./drawings/annotation-edit-policy.js": load(
      "screens/terminal/drawings/annotation-edit-policy.ts"
    ),
    "./context.js": { useTerminal: () => ({ controller, state }) },
    "../../model/intervals/drawing-visibility.js": { drawingVisibleOnInterval: () => true },
    "../../model/technical-indicator-layout.js": { technicalIndicatorGroups: () => [] },
    "./camera-input.js": {
      useCameraInput: () => ({
        down: () => cameraCalls.push("down"),
        move: () => cameraCalls.push("move"),
        up: () => cameraCalls.push("up"),
        cancel: () => cameraCalls.push("cancel"),
        action: () => cameraCalls.push("action")
      })
    },
    "./drawing-settings-preview.js": { drawingRenderList: (current) => current.drawings },
    "./ChartMeasurement.js": {},
    "./chart-measurement-input.js": {
      useChartMeasurementInput: () => ({
        down: () => false,
        move: () => false,
        up: () => false,
        active: () => false,
        cancel: noop
      })
    },
    "./workspace-sync-controller.js": { publishWorkspaceCrosshair() {} },
    "./ohlc-inspection-input.js": {
      useOhlcInspection: (_controller, _state, _pixel, _ignored, _body, activate) => {
        activateInspection = activate;
        return {
          down: noop,
          move: (event) => inspectionCalls.push(event.pointerId),
          up: noop,
          cancel: () => inspectionClears++,
          clear: () => inspectionClears++,
          track: noop,
          active: () => inspectionOwner !== null,
          owns: (id) => inspectionOwner === id,
          suppressContext: () => false,
          keyboardMenu: () => keyboardMenus++,
          touchPress: () => inspectionOwner !== null,
          leave: () => inspectionClears++
        };
      }
    },
    "./OhlcCandleCard.js": {},
    "./chart-drawing-touch.js": load("screens/terminal/chart-drawing-touch.ts"),
    "./chart-drawing-input.js": {
      useChartDrawingInput: () => {
        drawingInput = createDrawingInput(controller, ({ x, y }) => ({ timestamp: x, value: y }));
        registerDrawingCompletion(controller, drawingInput.finish);
        return { drawingInput, drawingPoint: ({ x, y }) => ({ timestamp: x, value: y }) };
      }
    }
  };
  const module = { exports: {} };
  const source = ts.transpileModule(
    readFileSync(new URL("../src/screens/terminal/ChartSurface.tsx", import.meta.url), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX
      }
    }
  ).outputText;
  class ElementFixture {
    constructor(interactive = false) {
      this.interactive = interactive;
    }
    closest(selector) {
      return this.interactive &&
        selector.includes('.indicator-crosshair-tooltip[data-horizontal="true"]')
        ? this
        : null;
    }
  }
  const controlModule = { exports: {} },
    controlSource = ts.transpileModule(
      readFileSync(
        new URL("../src/screens/terminal/chart-control-target.ts", import.meta.url),
        "utf8"
      ),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
    ).outputText;
  vm.runInThisContext(`(function(module,exports,Element){${controlSource}\n})`)(
    controlModule,
    controlModule.exports,
    ElementFixture
  );
  modules["./chart-control-target.js"] = controlModule.exports;
  vm.runInThisContext(`(function(require,module,exports,Element){${source}\n})`)(
    (name) => {
      assert.ok(Object.hasOwn(modules, name), name);
      return modules[name];
    },
    module,
    module.exports,
    ElementFixture
  );
  const surface = module.exports.ChartGestures({ children: null });
  const capture = new Set();
  const target = {
    dataset: {},
    style: { setProperty() {}, removeProperty() {} },
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    setPointerCapture: (id) => capture.add(id),
    hasPointerCapture: (id) => capture.has(id),
    releasePointerCapture: (id) => capture.delete(id)
  };
  const event = (id, x = 100) => ({
    pointerId: id,
    pointerType: "touch",
    isPrimary: id === 1,
    button: 0,
    clientX: x,
    clientY: 100,
    timeStamp: 100,
    currentTarget: target,
    target: null,
    preventDefault() {},
    stopPropagation() {}
  });
  const strip = { ...event(41, 50), target: new ElementFixture(true), clientY: 50 };
  surface.props.onPointerDownCapture(strip);
  surface.props.onPointerMoveCapture({ ...strip, clientX: 180 });
  surface.props.onPointerCancelCapture(strip);
  surface.props.onLostPointerCapture(strip);
  surface.props.onPointerLeave({ ...strip, target }); // Native pan-x also emits ancestor leaves.
  surface.props.onPointerUpCapture(strip);
  surface.props.onWheelCapture(strip);
  surface.props.onKeyDownCapture({ ...strip, key: "ArrowRight" });
  assert.equal(panBegins, 0, "horizontal value-strip scrolling never starts native chart pan");
  assert.deepEqual(
    cameraCalls,
    [],
    "capture handlers must not open camera interactions before strip bubbling handlers run"
  );
  assert.equal(
    inspectionClears,
    0,
    "horizontal strip read/scroll preserves the held crosshair inspection"
  );
  assert.equal(
    crosshairClears,
    0,
    "native strip cancellation and ancestor leave must retain the selected candle"
  );
  assert.equal(target.dataset.chartPan, undefined);
  const outside = { ...event(42, 30), clientY: 20 };
  surface.props.onPointerDownCapture(outside);
  surface.props.onPointerCancelCapture(outside);
  assert.ok(
    inspectionClears > 0,
    "a subsequent real canvas-owned gesture still receives cancellation cleanup"
  );
  surface.props.onPointerDownCapture(event(1));
  surface.props.onPointerDownCapture(event(2));
  surface.props.onPointerMoveCapture(event(2, 150));
  surface.props.onPointerUpCapture(event(2));
  surface.props.onPointerCancelCapture(event(2));
  assert.equal(begins, 1);
  assert.equal(previews, 0);
  assert.equal(cancellations, 0);
  assert.deepEqual(finished, []);
  surface.props.onPointerMoveCapture(event(1, 150));
  surface.props.onPointerUpCapture(event(1, 150));
  assert.equal(previews, 1);
  assert.deepEqual(finished, [1]);
  const canvas = { closest: () => target };
  assert.equal(drawingHandleRadius(canvas, true), 13);
  surface.props.onPointerDownCapture({ ...event(1), pointerType: "mouse", button: 2 });
  assert.equal(target.dataset.drawingTouch, "false");
  assert.equal(drawingHandleRadius(canvas, true), 5);
  delete target.dataset.drawingTouch;
  assert.equal(drawingHandleRadius(canvas, true), 13);
  assert.equal(drawingHandleRadius(canvas, false), 5);
  for (const tool of ["path", "polyline", "triangle", "cubicCurve"]) {
    state.activeTool = tool;
    surface.props.onPointerDownCapture({ ...event(1, 100), pointerType: "mouse" });
    surface.props.onPointerDownCapture({ ...event(1, 200), pointerType: "mouse" });
    assert.equal(drawingInput.pending(), true, tool);
    assert.equal(drawingInput.active(), false, tool);
    surface.props.onPointerCancelCapture(event(2));
    assert.equal(drawingInput.pending(), true, "another pointer cannot cancel the draft");
    surface.props.onPointerCancelCapture(event(1));
    assert.equal(drawingInput.pending(), false, tool);
    assert.equal(state.preview, null, tool);
    assert.equal(finishEditorDrawing(controller), false, "Enter after cancel cannot commit");
    assert.equal(created.length, 0);
  }
  const tap = (id, x) => {
    const touch = { ...event(id, x), isPrimary: true, target: { tagName: "CANVAS" } };
    surface.props.onPointerDownCapture(touch);
    surface.props.onPointerUpCapture(touch);
    surface.props.onLostPointerCapture(touch);
  };
  for (const tool of ["path", "polyline", "arc", "triangle", "quadraticCurve", "cubicCurve"]) {
    state.activeTool = tool;
    tap(11, 100);
    assert.equal(drawingInput.pending(), true, `${tool}: first touch survives implicit release`);
    assert.equal(drawingInput.active(), false, "tap tools never request explicit capture");
    tap(12, 200);
    assert.equal(drawingInput.pending(), true, `${tool}: second touch survives implicit release`);
    assert.equal(state.preview.points.length, 2);
    if (tool === "path" || tool === "polyline") {
      assert.equal(finishEditorDrawing(controller), true);
    } else {
      tap(13, 300);
      if (tool === "cubicCurve") {
        assert.equal(drawingInput.pending(), true);
        tap(14, 350);
      }
    }
    assert.equal(created.at(-1).name, tool);
    assert.equal(drawingInput.pending(), false);
    const committed = created.length;
    tap(21, 100);
    surface.props.onPointerCancelCapture({ ...event(21), isPrimary: true });
    assert.equal(
      drawingInput.pending(),
      false,
      `${tool}: actual pointercancel clears pending taps`
    );
    assert.equal(finishEditorDrawing(controller), false);
    assert.equal(created.length, committed, "cancel never writes a drawing");
  }
  state.activeTool = "brush";
  const committed = created.length;
  surface.props.onPointerDownCapture(event(1));
  surface.props.onPointerMoveCapture(event(1, 200));
  assert.equal(drawingInput.active(), true);
  assert.equal(capture.has(1), true);
  capture.delete(1); // The browser reports unexpected loss before pointerup.
  surface.props.onLostPointerCapture(event(1));
  assert.equal(drawingInput.pending(), false);
  assert.equal(state.preview, null);
  surface.props.onPointerUpCapture(event(1, 200));
  assert.equal(created.length, committed, "lost explicit brush capture never commits");
  assert.deepEqual(finished, [1], "cancelled drafts do not add editing history");
  state.activeTool = null;
  const camerasBefore = cameraCalls.length,
    gesturesBefore = begins;
  const marquee = (x, y) => ({
    ...event(1, x),
    clientY: y,
    pointerType: "mouse",
    ctrlKey: true,
    buttons: 1
  });
  surface.props.onPointerDownCapture(marquee(50, 50));
  surface.props.onPointerMoveCapture(marquee(250, 150));
  surface.props.onPointerUpCapture(marquee(250, 150));
  assert.deepEqual(state.selectedObjects, ["line"]);
  assert.equal(
    cameraCalls.length,
    camerasBefore,
    "marquee must never reach camera interaction tracking"
  );
  assert.equal(begins, gesturesBefore, "marquee cannot start an object mutation");
  surface.props.onPointerDownCapture(marquee(150, 100));
  surface.props.onPointerMoveCapture(marquee(175, 110));
  surface.props.onPointerUpCapture(marquee(175, 110));
  assert.equal(
    begins,
    gesturesBefore + 1,
    "Ctrl press on the actual line still begins clone gesture"
  );
  const plain = (x, y) => ({ ...marquee(x, y), ctrlKey: false });
  const nativeBefore = cameraCalls.length;
  surface.props.onPointerDownCapture(plain(50, 50));
  surface.props.onPointerMoveCapture(plain(60, 55));
  surface.props.onPointerUpCapture(plain(60, 55));
  assert.deepEqual(
    cameraCalls.slice(nativeBefore),
    ["down", "move", "up"],
    "plain empty drag remains native pan"
  );
  surface.props.onPointerDownCapture(event(1, 50));
  inspectionOwner = 1;
  activateInspection();
  assert.equal(target.dataset.chartPan, undefined, "inspection releases the pending native pan");
  assert.equal(cameraCalls.at(-1), "cancel");
  const ownedCameraBefore = cameraCalls.length;
  const ownedMove = { ...event(1, 250), ctrlKey: true };
  let stopped = 0;
  ownedMove.preventDefault = () => stopped++;
  ownedMove.stopPropagation = () => stopped++;
  surface.props.onPointerMoveCapture(ownedMove);
  assert.deepEqual(inspectionCalls.slice(-1), [1]);
  assert.equal(cameraCalls.length, ownedCameraBefore, "owned inspection moves never reach camera");
  assert.equal(target.dataset.chartPan, undefined, "owned moves cannot restart pan");
  assert.equal(stopped, 2, "owned inspection move stops native gesture propagation");
  surface.props.onKeyDownCapture({ key: "ContextMenu" });
  surface.props.onKeyDownCapture({ key: "F10", shiftKey: true });
  surface.props.onKeyDownCapture({ key: "F10", shiftKey: false });
  assert.equal(keyboardMenus, 2, "both keyboard menu shortcuts reset touch provenance");
  inspectionOwner = null;
  for (const shortcut of [{ key: "ContextMenu" }, { key: "F10", shiftKey: true }]) {
    const drawingTouch = event(1, 150);
    surface.props.onPointerDownCapture(drawingTouch);
    surface.props.onPointerUpCapture(drawingTouch);
    const menuEvent = {
      ...drawingTouch,
      nativeEvent: { timeStamp: 101 },
      preventDefault() {},
      stopPropagation() {}
    };
    const before = openedMenus.length;
    surface.props.onContextMenuCapture(menuEvent);
    assert.equal(
      openedMenus.length,
      before,
      "drawing tap still blocks delayed native touch contextmenu"
    );
    surface.props.onKeyDownCapture(shortcut);
    surface.props.onContextMenuCapture(menuEvent);
    assert.equal(
      openedMenus.length,
      before + 1,
      "keyboard shortcut clears both context provenance guards"
    );
    assert.deepEqual(openedMenus.at(-1).target, { kind: "drawing", id: "line" });
  }
});
