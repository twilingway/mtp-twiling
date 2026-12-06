import { IndicatorSeries, registerIndicator } from "klinecharts";
import type { Chart, Indicator } from "klinecharts";

const name = "FRONT_PROJECTION_PERSONAL";
let registered = false;
interface ProjectionContext {
  paint: (() => void) | null;
  live: () => boolean;
  running: boolean;
}

function contextOf(indicator: Pick<Indicator, "extendData">): ProjectionContext | null {
  const value: unknown = indicator.extendData;
  return value && typeof value === "object" && "paint" in value
    ? (value as ProjectionContext)
    : null;
}

/** Y-axis drag repaints native panes without emitting OnZoom/OnScroll. */
export function attachKlineFrontProjection(
  chart: Pick<Chart, "createIndicator" | "removeIndicator">,
  paint: () => void,
  live: () => boolean,
  panes: () => readonly string[] = () => ["candle_pane"]
) {
  if (!registered) {
    registered = true;
    registerIndicator({
      name,
      shortName: "",
      series: IndicatorSeries.Price,
      zLevel: 10000,
      figures: [],
      calc: () => [],
      draw: ({ indicator }) => {
        const context = contextOf(indicator);
        if (!context?.paint || !context.live() || context.running) return true;
        context.running = true;
        try {
          context.paint();
        } finally {
          context.running = false;
        }
        return true;
      }
    });
  }
  const context: ProjectionContext = { paint, live, running: false },
    installed = new Set<string>();
  const refresh = () => {
    if (!context.paint || !live()) return;
    const active = new Set(panes());
    for (const id of installed)
      if (!active.has(id)) {
        chart.removeIndicator(id, name);
        installed.delete(id);
      }
    for (const id of active)
      if (!installed.has(id)) {
        installed.add(id);
        chart.createIndicator({ name, extendData: context }, true, { id });
      }
  };
  const clearLower = () => {
    for (const id of installed)
      if (id.startsWith("technical:")) {
        chart.removeIndicator(id, name);
        installed.delete(id);
      }
  };
  refresh();
  return Object.assign(
    () => {
      if (!context.paint) return;
      context.paint = null;
      for (const id of installed) chart.removeIndicator(id, name);
      installed.clear();
    },
    { refresh, clearLower }
  );
}
