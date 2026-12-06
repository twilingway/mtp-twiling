import { useRef, useState } from "react";
import { useTerminal } from "./context.js";
import { selectControlsState } from "./terminal-state-selection.js";
import { shallowEqual } from "./snapshot-selector.js";
import { technicalIndicatorGroups } from "../../model/technical-indicator-layout.js";
import type { TechnicalPaneMetric } from "../../charts/adapter.js";
import { technicalMinimumCanvasHeight } from "../../charts/technical-pane-geometry.js";
import { useTechnicalPaneFocus } from "./use-technical-pane-focus.js";
import { useTechnicalPaneActionReveal } from "./use-technical-pane-action-reveal.js";
import { technicalInstanceLabel as instanceLabel } from "./technical-indicator-widget-actions.js";
import { TechnicalRows } from "./TechnicalIndicatorRows.js";
import { TechnicalPaneCommands } from "./TechnicalPaneCommands.js";
import { TechnicalIndicatorCrosshairValues } from "./IndicatorCrosshairValues.js";

export function TechnicalPriceLegend() {
  const { state } = useTerminal();
  const group = technicalIndicatorGroups(state.preferences.technicalIndicators ?? []).find(
    (item) => item.key === "price"
  );
  return group ? <TechnicalRows group={group} /> : null;
}

export function TechnicalObjectTree() {
  const { state } = useTerminal(selectControlsState, shallowEqual);
  const groups = technicalIndicatorGroups(
    state.preferences.technicalIndicators ?? [],
    state.preferences.technicalPaneLayout
  );
  return (
    <>
      {groups.map((group, index) => (
        <section key={group.key} className="technical-object-group">
          <h4>
            {state.preferences.locale === "en"
              ? group.key === "price"
                ? "Price chart"
                : `Pane ${index + 1}`
              : group.key === "price"
                ? "На графике цены"
                : `Панель ${index + 1}`}
          </h4>
          <TechnicalRows group={group} />
        </section>
      ))}
    </>
  );
}

export function TechnicalIndicatorPanels({ metrics }: { metrics: readonly TechnicalPaneMetric[] }) {
  const { state, controller } = useTerminal();
  const legend = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<{ key: string; scope: string } | null>(null);
  const groups = technicalIndicatorGroups(
    state.preferences.technicalIndicators ?? [],
    state.preferences.technicalPaneLayout
  ).filter((group) => group.pane.kind === "pane");
  useTechnicalPaneActionReveal(legend, metrics, groups.length > 0);
  const scope = JSON.stringify([
    state.owner,
    state.chartRevision,
    state.preferences.symbol,
    state.preferences.instrumentUid,
    state.preferences.timeframe,
    state.preferences.engine
  ]);
  const focus =
    selected && selected.scope === scope && groups.some((group) => group.key === selected.key)
      ? selected.key
      : null;
  const legacyVolume = state.preferences.engine === "kline" && state.preferences.indicators.volume;
  useTechnicalPaneFocus(
    legend,
    controller,
    focus,
    technicalMinimumCanvasHeight(groups.length, legacyVolume, 52),
    metrics
  );
  const showLegend = state.preferences.chartSettings.showLegend !== false;
  return (
    <div ref={legend} className="technical-pane-legends">
      {groups.map((group, index) => {
        if (focus && focus !== group.key) return null;
        const metric = metrics.find((item) => item.key === group.key);
        const collapsed = !focus && group.preference?.collapsed === true;
        const labels = collapsed ? group.instances.map(instanceLabel).join(" · ") : "";
        return metric ? (
          <div
            key={group.key}
            className="technical-pane-legend"
            data-technical-pane={group.key}
            style={{
              top: metric.top + 3,
              width: metric.width,
              height: Math.max(24, metric.height - 5)
            }}
          >
            {(showLegend || collapsed || focus) && (
              <div className="technical-pane-row-list">
                {collapsed ? (
                  <div className="technical-pane-summary" title={labels}>
                    {group.instances.map((instance) => (
                      <span key={instance.id} className="technical-collapsed-indicator">
                        <span>{instanceLabel(instance)}</span>
                        <TechnicalIndicatorCrosshairValues instance={instance} />
                      </span>
                    ))}
                  </div>
                ) : (
                  <TechnicalRows group={group} inChartPane />
                )}
              </div>
            )}
            <TechnicalPaneCommands
              group={group}
              previous={groups[index - 1]?.key.slice(5)}
              next={groups[index + 1]?.key.slice(5)}
              focused={focus === group.key}
              toggleFocus={() => setSelected(focus ? null : { key: group.key, scope })}
            />
          </div>
        ) : null;
      })}
    </div>
  );
}
