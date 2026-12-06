import { useCallback, useRef, useState } from "react";
import { t } from "../../i18n/messages.js";
import type { DrawingSpace } from "../../charts/adapter.js";
import type { DrawingBinding, PixelPoint } from "../../model/types.js";
import { getTechnicalIndicatorDefinition } from "../../model/technical-indicators/definitions.js";
import { scalarMtpPeriods } from "../../model/technical-indicators/scalar-mtp.js";
import { drawingBindingKey } from "../../model/drawing-binding-policy.js";
import { drawingSpaceAt, resolveDrawingSpace } from "./drawing-space.js";
import type { TerminalController } from "./controller.js";

export function drawingSpaceChoices(controller: TerminalController, pane: DrawingSpace) {
  const chart = controller.chart;
  if (!chart) return [];
  const choices: { key: string; label: string; space: DrawingSpace }[] = [];
  const add = (binding: DrawingBinding | undefined, label: string) => {
    const space = resolveDrawingSpace(chart, binding);
    if (space?.key === pane.key) choices.push({ key: drawingBindingKey(binding), label, space });
  };
  add(undefined, t("Основная цена"));
  add({ kind: "legacy-volume" }, t("Объём"));
  for (const instance of controller.getSnapshot().preferences.technicalIndicators ?? []) {
    const definition = getTechnicalIndicatorDefinition(instance.definitionId);
    if (definition?.status !== "computed") continue;
    const outputs =
      instance.definitionId === "mtp"
        ? scalarMtpPeriods(instance.params.preset).map((period) => ({
            id: `sma-${period}`,
            title: `SMA ${period}`
          }))
        : definition.outputs;
    for (const output of outputs)
      add(
        { kind: "indicator", instanceId: instance.id, outputId: output.id },
        `${definition.shortTitle} · ${instance.id} · ${output.title}`
      );
  }
  return choices;
}

function drawingChoiceScope(controller: TerminalController): string {
  const state = controller.getSnapshot();
  return JSON.stringify([
    state.owner,
    state.preferences.symbol,
    state.preferences.engine,
    state.chartRevision
  ]);
}

/** Ambiguous shared panes require an explicit instance/output choice before the first anchor. */
export function useDrawingSpaceChoice(controller: TerminalController) {
  const chosen = useRef(new Map<string, string>());
  const [request, setRequest] = useState<{
    pane: DrawingSpace;
    scope: string;
    open: boolean;
  } | null>(null);
  const choose = useCallback(
    (pixel: PixelPoint): DrawingSpace | null | undefined => {
      const chart = controller.chart;
      if (!chart?.drawingSpaceAt) return undefined;
      const pane = drawingSpaceAt(chart, pixel);
      if (!pane) return null;
      const choices = drawingSpaceChoices(controller, pane);
      if (choices.length < 2) return choices[0]?.space ?? pane;
      const scope = drawingChoiceScope(controller);
      const selected = choices.find(
        (choice) => choice.key === chosen.current.get(`${scope}:${pane.key}`)
      );
      if (selected) return selected.space;
      setRequest({ pane, scope, open: true });
      return null;
    },
    [controller]
  );
  const choices =
    request?.scope === drawingChoiceScope(controller)
      ? drawingSpaceChoices(controller, request.pane)
      : [];
  const chooser =
    request && choices.length > 1 ? (
      !request.open ? (
        <button
          type="button"
          className="drawing-space-change"
          style={{
            position: "absolute",
            left: request.pane.bounds.left + 8,
            top: request.pane.bounds.top + 8,
            minHeight: 44,
            zIndex: 30
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => setRequest({ ...request, open: true })}
        >
          {t("Изменить шкалу рисунка")}
        </button>
      ) : (
        <div
          className="annotation-inline-editor"
          role="dialog"
          aria-label={t("Выберите шкалу рисунка")}
          style={{
            position: "absolute",
            left: request.pane.bounds.left + 8,
            top: request.pane.bounds.top + 8,
            zIndex: 30,
            maxWidth: "calc(100% - 16px)",
            padding: 8
          }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <label>
            {t("Выберите шкалу рисунка")}
            <select
              autoFocus
              style={{ minHeight: 44, maxWidth: "100%" }}
              aria-label={t("Шкала рисунка")}
              value={chosen.current.get(`${request.scope}:${request.pane.key}`) ?? ""}
              onChange={(event) => {
                chosen.current.set(
                  `${request.scope}:${request.pane.key}`,
                  event.currentTarget.value
                );
                setRequest({ ...request, open: false });
              }}
            >
              <option value="" disabled>
                {t("Экземпляр и выход индикатора")}
              </option>
              {choices.map((choice) => (
                <option key={choice.key} value={choice.key}>
                  {choice.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            style={{ minHeight: 44 }}
            onClick={() => {
              chosen.current.delete(`${request.scope}:${request.pane.key}`);
              setRequest(null);
            }}
          >
            {t("Сбросить выбор")}
          </button>
        </div>
      )
    ) : null;
  return { choose, chooser };
}
