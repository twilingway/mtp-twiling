import { useRef } from "react";
import type { TechnicalIndicatorGroup } from "../../model/technical-indicator-layout.js";
import { useTerminal } from "./context.js";
import { selectTechnicalRowsState } from "./terminal-state-selection.js";
import { shallowEqual } from "./snapshot-selector.js";
import { moveTechnicalIndicator } from "./technical-indicator-actions.js";
import { useIndicatorMenuAction } from "./useIndicatorMenuAction.js";
import { TechnicalIndicatorWidget } from "./TechnicalIndicatorWidget.js";
import { useIndicatorWidgetReveal } from "./use-indicator-widget-reveal.js";

export function TechnicalRows({
  group
}: {
  group: TechnicalIndicatorGroup;
  inChartPane?: boolean;
}) {
  const { state, controller } = useTerminal(selectTechnicalRowsState, shallowEqual);
  const { pending, run } = useIndicatorMenuAction(controller);
  const dragging = useRef<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useIndicatorWidgetReveal(root);
  const blocked =
    pending || !!(state.importingBackup || state.importRecoveryRequired || state.backupBusy);
  return (
    <div ref={root} className="technical-indicator-rows" data-technical-group={group.key}>
      {group.instances.map((instance) => (
        <div
          key={instance.id}
          className={`technical-indicator-row indicator-widget ${instance.visible ? "" : "legend-hidden"}`}
          data-technical-id={instance.id}
          draggable={!blocked && group.instances.length > 1}
          onDragStart={(event) => {
            dragging.current = instance.id;
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("application/x-mtp-indicator", instance.id);
          }}
          onDragEnd={() => {
            dragging.current = null;
          }}
          onDragOver={(event) => {
            if (dragging.current) {
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
            }
          }}
          onDrop={(event) => {
            event.preventDefault();
            const id = dragging.current;
            dragging.current = null;
            if (id && !blocked)
              void run(() =>
                moveTechnicalIndicator(
                  controller,
                  id,
                  instance.id,
                  event.clientY >
                    event.currentTarget.getBoundingClientRect().top +
                      event.currentTarget.clientHeight / 2
                    ? "after"
                    : "before"
                )
              );
          }}
        >
          <TechnicalIndicatorWidget instance={instance} group={group} />
        </div>
      ))}
    </div>
  );
}
