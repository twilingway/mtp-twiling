import type { TerminalController } from "./controller.js";
import type {
  IndicatorPane,
  TechnicalIndicatorInstance
} from "../../model/technical-indicators/types.js";
import { getTechnicalIndicatorDefinition } from "../../model/technical-indicators/definitions.js";
import {
  technicalIndicatorGroups,
  technicalPaneKey
} from "../../model/technical-indicator-layout.js";
import { changeTechnicalPreferences } from "./technical-indicator-actions.js";

export function technicalInstanceLabel(instance: TechnicalIndicatorInstance): string {
  const definition = getTechnicalIndicatorDefinition(instance.definitionId);
  const params =
    instance.definitionId === "atr"
      ? { length: instance.params.length, smoothing: instance.params.smoothing ?? "RMA" }
      : instance.params;
  return [
    definition?.status === "computed" ? definition.shortTitle : instance.definitionId,
    instance.display?.statusLineInputs === false
      ? ""
      : Object.values(params)
          .filter(
            (value) =>
              typeof value === "number" ||
              (typeof value === "string" && ["RMA", "SMA", "EMA", "WMA"].includes(value))
          )
          .join(", ")
  ]
    .filter(Boolean)
    .join(" ");
}

/** Resolve the destination inside the serialized write, so stale menus cannot recreate a deleted pane. */
export function moveTechnicalIndicatorToPane(
  controller: TerminalController,
  id: string,
  destination: "price" | "new" | `pane:${string}`
): Promise<void> {
  return changeTechnicalPreferences(controller, (preferences) => {
    const instances = preferences.technicalIndicators ?? [];
    const current = instances.find((item) => item.id === id);
    if (!current) return null;
    const definition = getTechnicalIndicatorDefinition(current.definitionId);
    if (definition?.status !== "computed" || definition.priceRegionStyles) return null;
    const groups = technicalIndicatorGroups(instances, preferences.technicalPaneLayout);
    if (destination.startsWith("pane:") && !groups.some((group) => group.key === destination))
      return null;
    const pane: IndicatorPane =
      destination === "price"
        ? { kind: "overlay" }
        : {
            kind: "pane",
            id: destination === "new" ? crypto.randomUUID() : destination.slice(5)
          };
    const key = technicalPaneKey(pane);
    if (technicalPaneKey(current.pane) === key) return null;
    const order = Math.min(
      10000,
      Math.max(
        -1,
        ...instances.filter((item) => technicalPaneKey(item.pane) === key).map((item) => item.order)
      ) + 1
    );
    const next = instances.map((item) => (item.id === id ? { ...item, pane, order } : item));
    const nextGroups = technicalIndicatorGroups(next);
    const layout = (preferences.technicalPaneLayout ?? []).filter((entry) =>
      nextGroups.some((group) => group.key === `pane:${entry.paneId}`)
    );
    for (const group of nextGroups) {
      const paneId = group.pane.kind === "pane" ? group.pane.id : null;
      if (paneId && !layout.some((entry) => entry.paneId === paneId))
        layout.push({ paneId, heightRatio: 0.2, collapsed: false });
    }
    return { technicalIndicators: next, technicalPaneLayout: layout };
  });
}
