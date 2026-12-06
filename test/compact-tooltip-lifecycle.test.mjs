import assert from "node:assert/strict";
import test from "node:test";
import { sourceModules } from "./helpers/watchlist-sections.mjs";

test("reading overflow preserves its selected bar only until outside, blur, blocked or chart-scope transition", () => {
  const saved = new Map(
    ["window", "document", "Node"].map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key)
    ])
  );
  const browser = new EventTarget(),
    document = new EventTarget();
  Object.assign(globalThis, { window: browser, document, Node: EventTarget });
  const cleanups = [];
  try {
    for (const engine of ["tradingview", "kline"]) {
      const bar = { timestamp: 1000, open: 100, high: 102, low: 99, close: 101, volume: 20 };
      let state = {
        owner: "owner",
        chartRevision: 1,
        candles: [bar],
        rows: [],
        crosshairBar: bar,
        preferences: {
          engine,
          symbol: "symbol",
          locale: "en",
          chartSettings: {},
          indicators: {},
          technicalIndicators: [
            {
              id: "atr",
              definitionId: "atr",
              params: { length: 14 },
              visible: true,
              pane: { kind: "pane", id: "atr" },
              styles: {},
              display: { precision: 8 }
            }
          ]
        }
      };
      const states = [],
        refs = [],
        effects = [],
        queue = [];
      let si = 0,
        ri = 0,
        ei = 0;
      const jsx = (type, props) => ({ type, props });
      const { IndicatorCrosshairTooltip } = sourceModules({
        react: {
          useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
          useState(initial) {
            const index = si++;
            if (!(index in states)) states[index] = initial;
            return [
              states[index],
              (value) => {
                states[index] = value;
              }
            ];
          },
          useRef(initial) {
            const index = ri++;
            return refs[index] ?? (refs[index] = { current: initial });
          },
          useEffect(callback, deps) {
            const index = ei++,
              previous = effects[index];
            if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) {
              queue.push(() => {
                previous?.cleanup?.();
                const cleanup = callback();
                effects[index] = { deps, cleanup };
                if (cleanup) cleanups.push(cleanup);
              });
            }
          }
        },
        "react/jsx-runtime": { jsx, jsxs: jsx },
        "screens/terminal/context.tsx": {
          useTerminal: (select) => ({
            state: select(state),
            controller: {
              chart: {
                pointToPixel: () => ({ x: 10, y: 10 }),
                indicatorPointToPixel: () => ({ x: 10, y: 10 }),
                getTechnicalIndicatorValues: () => [
                  { instanceId: "atr", outputId: "value", value: 1234.12345678, color: "#ff0000" }
                ]
              }
            }
          })
        }
      })("screens/terminal/IndicatorCrosshairTooltip.tsx");
      const render = () => {
        si = ri = ei = 0;
        const view = IndicatorCrosshairTooltip({
          metrics: [{ key: "pane:atr", top: 0, width: 60, height: 20 }]
        });
        for (const effect of queue.splice(0)) effect();
        return view.props.children;
      };
      const hold = () => {
        state = { ...state, crosshairBar: bar };
        const card = render()[0];
        assert.equal(card.props["data-horizontal"], true);
        card.props.onFocus();
        state = { ...state, crosshairBar: null };
        assert.equal(render().length, 1, "reading the strip retains the inspected candle");
      };
      hold();
      document.dispatchEvent(new Event("pointerdown"));
      assert.equal(render().length, 0, "outside pointer releases the selected candle");
      state = { ...state, crosshairBar: bar };
      const touchCard = render()[0];
      touchCard.props.onPointerDown({ pointerType: "touch", stopPropagation() {} });
      state = { ...state, crosshairBar: null };
      touchCard.props.onPointerLeave({ pointerType: "touch" });
      touchCard.props.onBlur();
      assert.equal(
        render().length,
        1,
        "native touch-scroll pointer cancellation/leave does not discard values"
      );
      document.dispatchEvent(new Event("pointerdown"));
      assert.equal(render().length, 0, "touch reading ends at the next outside tap");
      hold();
      browser.dispatchEvent(new Event("blur"));
      assert.equal(render().length, 0, "window blur releases the selected candle");
      hold();
      state = { ...state, dialog: "settings" };
      assert.equal(render().length, 0);
      state = { ...state, dialog: null };
      assert.equal(render().length, 0, "closing a programmatic dialog cannot resurrect old values");
      hold();
      state = { ...state, chartRevision: 2 };
      assert.equal(render().length, 0);
      state = { ...state, chartRevision: 1 };
      assert.equal(
        render().length,
        0,
        "returning to an old chart scope cannot resurrect old values"
      );
      for (const effect of effects) effect.cleanup?.();
    }
  } finally {
    for (const cleanup of cleanups) cleanup();
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});
