import { useCallback, useId, useRef, useState } from "react";
import type { IndicatorKey } from "../../model/types.js";
import { orderedLegacyIndicators } from "../../model/indicator-order.js";
import { indicatorLegendKeys, indicatorShown } from "../../model/indicator-legend.js";
import { drawingToolbarSettings } from "../../model/drawing-toolbar.js";
import { useTerminal } from "./context.js";
import { INDICATOR_NAMES } from "./state.js";
import { t } from "../../i18n/messages.js";
import { LegacyIndicatorCrosshairValues } from "./IndicatorCrosshairValues.js";
import { VisibilityIcon } from "./VisibilityIcon.js";
import { IndicatorWidgetIcon } from "./TechnicalIndicatorWidget.js";
import { DrawingToolbarMenu, type ToolbarMenuItem } from "./DrawingToolbarMenu.js";
import { useIndicatorMenuAction } from "./useIndicatorMenuAction.js";
import { moveLegacyIndicator } from "./legacy-indicator-actions.js";
import { removeLegacyIndicator } from "./legacy-indicator-widget-actions.js";
import { useMobileLayout } from "./use-mobile-layout.js";
import { useIndicatorWidgetReveal } from "./use-indicator-widget-reveal.js";

export function LegacyIndicatorWidget({ indicator }: { indicator: IndicatorKey }) {
  const { state, controller } = useTerminal();
  const { pending, run } = useIndicatorMenuAction(controller);
  const mobile = useMobileLayout();
  const menuId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useIndicatorWidgetReveal(root);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const closeMenu = useCallback((restore = false) => {
    setAnchor(null);
    if (restore) trigger.current?.focus({ preventScroll: true });
  }, []);
  const p = state.preferences;
  const shown = indicatorShown(p.chartSettings, p.indicators, indicator);
  const blocked =
    pending || !!(state.backupBusy || state.importingBackup || state.importRecoveryRequired);
  const settings = () => controller.editIndicator(indicator);
  const execute = (action: () => Promise<void>) => {
    if (!blocked) void run(action);
  };
  const toggle = () => execute(() => controller.toggleIndicator(indicator));
  const remove = () => execute(() => removeLegacyIndicator(controller, indicator));
  const visible = new Set(indicatorLegendKeys(p.chartSettings, p.indicators));
  const order = orderedLegacyIndicators(p.chartSettings).filter((key) => visible.has(key));
  const at = order.indexOf(indicator);
  const move = (target: IndicatorKey | undefined, placement: "before" | "after") => {
    if (target) execute(() => moveLegacyIndicator(controller, indicator, target, placement));
  };
  const command = (
    id: string,
    label: string,
    action: () => void,
    disabled = false
  ): ToolbarMenuItem => ({
    id,
    label: t(label),
    disabled,
    action: () => {
      if (blocked) return;
      closeMenu(true);
      action();
    }
  });
  const sections = [
    {
      title: null,
      items: [
        command("settings", "Настройки…", settings),
        {
          id: "order",
          label: t("Порядок слоёв"),
          children: [
            {
              title: null,
              items: [
                command(
                  "layer-front",
                  "Перенести поверх",
                  () => move(order.at(-1), "after"),
                  at === order.length - 1
                ),
                command(
                  "layer-forward",
                  "На слой вперёд",
                  () => move(order[at + 1], "after"),
                  at === order.length - 1
                ),
                command(
                  "layer-backward",
                  "На слой назад",
                  () => move(order[at - 1], "before"),
                  at <= 0
                ),
                command("layer-back", "Поместить позади", () => move(order[0], "before"), at <= 0)
              ]
            }
          ]
        }
      ]
    },
    {
      title: null,
      items: [
        command("hide", shown ? "Скрыть" : "Показать", toggle),
        command("remove", "Удалить индикатор", remove),
        command("objects", "Дерево объектов", () =>
          execute(() => controller.panel.select("objects", false))
        )
      ]
    }
  ];
  const label = t(INDICATOR_NAMES[indicator]);
  return (
    <div
      ref={root}
      className={`legend-row indicator-widget ${shown && !drawingToolbarSettings(p.chartSettings).indicatorsHidden ? "" : "legend-hidden"}`}
      data-legacy-indicator={indicator}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!blocked) setAnchor(event.currentTarget);
      }}
    >
      <button
        type="button"
        className="technical-indicator-title"
        data-legend-indicator={indicator}
        disabled={blocked}
        title={`${label} · ${t("Настройки")}`}
        onClick={settings}
      >
        {label}
      </button>
      <LegacyIndicatorCrosshairValues indicator={indicator} />
      <span
        className="indicator-widget-actions"
        role="group"
        aria-label={`${label}: ${t("Индикаторы")}`}
      >
        <button
          type="button"
          disabled={blocked}
          title={t(shown ? "Скрыть" : "Показать")}
          aria-label={t(shown ? "Скрыть" : "Показать")}
          onClick={toggle}
        >
          <VisibilityIcon hidden={!shown} />
        </button>
        <button
          type="button"
          disabled={blocked}
          title={t("Настройки")}
          aria-label={t("Настройки")}
          onClick={settings}
        >
          <IndicatorWidgetIcon kind="settings" />
        </button>
        <button
          type="button"
          disabled={blocked}
          title={t("Удалить индикатор")}
          aria-label={t("Удалить индикатор")}
          onClick={remove}
        >
          <IndicatorWidgetIcon kind="remove" />
        </button>
        <button
          ref={trigger}
          type="button"
          disabled={blocked}
          title={t("Управление индикатором")}
          aria-label={t("Управление индикатором")}
          aria-haspopup="menu"
          aria-expanded={anchor !== null}
          aria-controls={anchor ? menuId : undefined}
          onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setAnchor(event.currentTarget);
            }
          }}
        >
          <IndicatorWidgetIcon kind="more" />
        </button>
      </span>
      {anchor && !blocked && (
        <DrawingToolbarMenu
          id={menuId}
          title={label}
          anchor={anchor}
          sections={sections}
          onClose={closeMenu}
          mobile={mobile}
        />
      )}
    </div>
  );
}
