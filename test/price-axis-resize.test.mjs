import test from "node:test";
import assert from "node:assert/strict";
import { sourceModules } from "./helpers/watchlist-sections.mjs";

function dividerFixture() {
  const listeners = new Map(),
    captures = [];
  const divider = {
    dataset: {},
    style: { setProperty() {} },
    setAttribute() {},
    setPointerCapture: (id) => captures.push(id),
    addEventListener: (name, callback) => listeners.set(name, callback),
    remove() {
      this.removed = true;
    }
  };
  const container = {
    clientWidth: 390,
    clientHeight: 600,
    ownerDocument: { createElement: () => divider },
    append() {}
  };
  const pointer = (kind, x, y, time) =>
    listeners.get(kind === "lostpointercapture" ? kind : `pointer${kind}`)({
      clientX: x,
      clientY: y,
      timeStamp: time,
      pointerType: "touch",
      pointerId: 7,
      isPrimary: true,
      button: 0,
      preventDefault() {},
      stopPropagation() {}
    });
  return { divider, container, captures, pointer };
}

test("price divider handles touch drag and double tap without taking a vertical motion for resize", () => {
  const { attachPriceAxisResize } = sourceModules()("charts/price-axis-resize.ts");
  const { divider, container, pointer, captures } = dividerFixture();
  const changes = [];
  let width = 43;
  const control = attachPriceAxisResize(
    container,
    "right",
    () => ({ width, height: 572 }),
    (requested) => {
      changes.push(requested);
      width = requested ?? 43;
    },
    "Price scale width"
  );
  assert.equal(divider.style.right, "31px");
  pointer("down", 350, 200, 1);
  pointer("move", 300, 203, 20);
  pointer("up", 300, 203, 40);
  control.refresh();
  assert.equal(divider.style.right, "81px", "the hit target follows the new chart boundary");
  pointer("down", 300, 200, 400);
  pointer("move", 301, 240, 450);
  pointer("up", 301, 240, 500);
  pointer("down", 300, 200, 700);
  pointer("up", 300, 200, 720);
  pointer("lostpointercapture", 300, 200, 721);
  pointer("down", 300, 200, 825);
  pointer("up", 300, 200, 850);
  assert.deepEqual(changes, [93, null]);
  assert.deepEqual(captures, [7, 7, 7, 7]);
  control.dispose();
  assert.ok(divider.removed);
});

test("KLine reserves full labels while retaining a usable plot with extreme imported fonts", () => {
  const positions = { Main: "main", YAxis: "axis" };
  const { attachKlinePriceAxisLayout } = sourceModules({ klinecharts: { DomPosition: positions } })(
    "charts/kline-price-axis-layout.ts"
  );
  const { container } = dividerFixture();
  let automatic = 45;
  let size = "auto";
  const chart = {
    getSize: (_pane, position) =>
      position === "axis" ? { width: size === "auto" ? automatic : size } : { height: 28 },
    getStyles: () => ({ yAxis: { size } }),
    setStyles: (styles) => {
      size = styles.yAxis.size;
    }
  };
  const layout = attachKlinePriceAxisLayout(chart, container, "Price scale width", () => {});
  layout.reserve(40);
  assert.equal(size, "auto");
  layout.reserve(61);
  assert.equal(size, 61);
  automatic = 300;
  layout.refresh(true);
  assert.equal(size, 175);
  assert.ok(container.clientWidth - size > container.clientWidth / 2);
  automatic = 50;
  layout.reserve(0);
  layout.refresh(true);
  assert.equal(size, "auto");
  layout.dispose();
});
