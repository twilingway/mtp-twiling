import { useCallback, useId, useRef, useState } from "react";
import type { TechnicalIndicatorGroup } from "../../model/technical-indicator-layout.js";
import { technicalIndicatorGroups } from "../../model/technical-indicator-layout.js";
import { getTechnicalIndicatorDefinition } from "../../model/technical-indicators/definitions.js";
import type {
  TechnicalIndicatorInstance,
  TechnicalIndicatorVisibility
} from "../../model/technical-indicators/types.js";
import { useTerminal } from "./context.js";
import { DrawingToolbarMenu, type ToolbarMenuItem } from "./DrawingToolbarMenu.js";
import { VisibilityIcon } from "./VisibilityIcon.js";
import { TechnicalIndicatorCrosshairValues } from "./IndicatorCrosshairValues.js";
import { SupplementalStudyStatus } from "./SupplementalStudyStatus.js";
import {
  technicalCalculationUnavailableReason,
  calculationLimitMessage
} from "../../model/technical-indicators/channel-average-runtime.js";
import { moveTechnicalIndicator, updateTechnicalIndicator } from "./technical-indicator-actions.js";
import {
  moveTechnicalIndicatorToPane,
  technicalInstanceLabel
} from "./technical-indicator-widget-actions.js";
import { useIndicatorMenuAction } from "./useIndicatorMenuAction.js";
import { useMobileLayout } from "./use-mobile-layout.js";

export function IndicatorWidgetIcon({ kind }: { kind: "settings" | "remove" | "more" }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      {kind === "settings" ? (
        <>
          <path d="m6 2 4 0 1 2 2 1 0 4-2 1-1 2-4 0-1-2-2-1 0-4 2-1z" />
          <circle cx="8" cy="7" r="2" />
        </>
      ) : kind === "remove" ? (
        <path d="M3 4h10M6 2h4M5 4l.5 9h5L11 4M7 6v5m2-5v5" />
      ) : (
        <>
          <circle cx="3" cy="8" r=".75" />
          <circle cx="8" cy="8" r=".75" />
          <circle cx="13" cy="8" r=".75" />
        </>
      )}
    </svg>
  );
}

export function TechnicalIndicatorWidget({
  instance,
  group
}: {
  instance: TechnicalIndicatorInstance;
  group: TechnicalIndicatorGroup;
}) {
  const { state, controller } = useTerminal();
  const { pending, run } = useIndicatorMenuAction(controller);
  const mobile = useMobileLayout();
  const menuId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const closeMenu = useCallback((restore = false) => {
    setAnchor(null);
    if (restore) trigger.current?.focus({ preventScroll: true });
  }, []);
  const english = state.preferences.locale === "en";
  const text = (ru: string, en: string) => (english ? en : ru);
  const label = technicalInstanceLabel(instance);
  const blocked =
    pending || !!(state.importingBackup || state.importRecoveryRequired || state.backupBusy);
  const settings = () =>
    controller.update({
      editingTechnicalIndicator: instance.id,
      dialog: "technical-settings",
      contextMenu: null
    });
  const execute = (action: () => Promise<void>) => {
    if (!blocked) void run(action);
  };
  const toggle = () =>
    execute(() =>
      updateTechnicalIndicator(controller, instance.id, (item) => ({
        ...item,
        visible: !item.visible
      }))
    );
  const remove = () => execute(() => updateTechnicalIndicator(controller, instance.id, () => null));
  const command = (
    id: string,
    title: string,
    action: () => void,
    disabled = false
  ): ToolbarMenuItem => ({
    id,
    label: title,
    disabled,
    action: () => {
      if (blocked) return;
      closeMenu(true);
      action();
    }
  });
  const at = group.instances.findIndex((item) => item.id === instance.id);
  const move = (target: TechnicalIndicatorInstance | undefined, placement: "before" | "after") => {
    if (target)
      execute(() => moveTechnicalIndicator(controller, instance.id, target.id, placement));
  };
  const groups = technicalIndicatorGroups(
    state.preferences.technicalIndicators ?? [],
    state.preferences.technicalPaneLayout
  );
  const definition = getTechnicalIndicatorDefinition(instance.definitionId);
  const canMove = definition?.status === "computed" && !definition.priceRegionStyles;
  const destination = (key: "price" | "new" | `pane:${string}`) =>
    execute(() => moveTechnicalIndicatorToPane(controller, instance.id, key));
  const sections = [
    {
      title: null,
      items: [
        command("settings", text("Настройки…", "Settings…"), settings),
        {
          id: "order",
          label: text("Порядок слоёв", "Visual order"),
          children: [
            {
              title: null,
              items: [
                command(
                  "layer-front",
                  text("Перенести поверх", "Bring to front"),
                  () => move(group.instances.at(-1), "after"),
                  at === group.instances.length - 1
                ),
                command(
                  "layer-forward",
                  text("На слой вперёд", "Bring forward"),
                  () => move(group.instances[at + 1], "after"),
                  at === group.instances.length - 1
                ),
                command(
                  "layer-backward",
                  text("На слой назад", "Send backward"),
                  () => move(group.instances[at - 1], "before"),
                  at === 0
                ),
                command(
                  "layer-back",
                  text("Поместить позади", "Send to back"),
                  () => move(group.instances[0], "before"),
                  at === 0
                )
              ]
            }
          ]
        },
        ...(canMove
          ? [
              {
                id: "move",
                label: text("Переместить", "Move to"),
                children: [
                  {
                    title: null,
                    items: [
                      ...(group.key !== "price"
                        ? [
                            command("move-price", text("На график цены", "Price chart"), () =>
                              destination("price")
                            )
                          ]
                        : []),
                      command("move-new", text("В новую панель", "New pane"), () =>
                        destination("new")
                      ),
                      ...groups
                        .filter((item) => item.pane.kind === "pane" && item.key !== group.key)
                        .map((item, index) =>
                          command(
                            `move-${item.key}`,
                            `${text("В панель", "Pane")} ${index + 1}: ${item.instances.map(technicalInstanceLabel).join(" · ")}`,
                            () => destination(item.key as `pane:${string}`)
                          )
                        )
                    ]
                  }
                ]
              }
            ]
          : []),
        {
          id: "visibility",
          label: text("Видимость на интервалах", "Visibility on intervals"),
          children: [
            {
              title: null,
              items: (
                [
                  ["seconds", "Секунды", "Seconds"],
                  ["minutes", "Минуты", "Minutes"],
                  ["hours", "Часы", "Hours"],
                  ["days", "Дни", "Days"],
                  ["weeks", "Недели", "Weeks"],
                  ["months", "Месяцы", "Months"],
                  ["ranges", "Диапазоны", "Ranges"]
                ] as const
              ).map(([key, ru, en]) => ({
                ...command(`visibility-${key}`, text(ru, en), () =>
                  execute(() =>
                    updateTechnicalIndicator(controller, instance.id, (item) => ({
                      ...item,
                      visibility: {
                        ...item.visibility,
                        [key satisfies keyof TechnicalIndicatorVisibility]:
                          item.visibility?.[key] === false
                      }
                    }))
                  )
                ),
                kind: "checkbox" as const,
                checked: instance.visibility?.[key] !== false
              }))
            }
          ]
        }
      ]
    },
    {
      title: null,
      items: [
        command(
          "hide",
          text(instance.visible ? "Скрыть" : "Показать", instance.visible ? "Hide" : "Show"),
          toggle
        ),
        command("remove", text("Удалить индикатор", "Remove indicator"), remove),
        command("objects", text("Дерево объектов", "Object tree"), () =>
          execute(() => controller.panel.select("objects", false))
        )
      ]
    }
  ];
  const limited =
    technicalCalculationUnavailableReason(instance, state.candles?.length ?? 0) ===
    "calculation-limit";
  return (
    <>
      <button
        type="button"
        className="technical-indicator-title"
        disabled={blocked}
        title={`${label} · ${text("Настройки", "Settings")}`}
        onClick={settings}
      >
        {label}
        {limited && <span role="status"> · {calculationLimitMessage(english)}</span>}
        {instance.visible && (
          <SupplementalStudyStatus definitionId={instance.definitionId} english={english} />
        )}
      </button>
      <TechnicalIndicatorCrosshairValues instance={instance} />
      <span
        className="technical-row-actions indicator-widget-actions"
        role="group"
        aria-label={`${label}: ${text("управление", "actions")}`}
      >
        <button
          type="button"
          disabled={blocked}
          title={text(instance.visible ? "Скрыть" : "Показать", instance.visible ? "Hide" : "Show")}
          aria-label={text(
            instance.visible ? "Скрыть" : "Показать",
            instance.visible ? "Hide" : "Show"
          )}
          onClick={toggle}
        >
          <VisibilityIcon hidden={!instance.visible} />
        </button>
        <button
          type="button"
          disabled={blocked}
          title={text("Настройки", "Settings")}
          aria-label={text("Настройки", "Settings")}
          onClick={settings}
        >
          <IndicatorWidgetIcon kind="settings" />
        </button>
        <button
          type="button"
          disabled={blocked}
          title={text("Удалить индикатор", "Remove indicator")}
          aria-label={text("Удалить индикатор", "Remove indicator")}
          onClick={remove}
        >
          <IndicatorWidgetIcon kind="remove" />
        </button>
        <button
          ref={trigger}
          type="button"
          disabled={blocked}
          title={text("Управление индикатором", "Indicator actions")}
          aria-label={text("Управление индикатором", "Indicator actions")}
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
    </>
  );
}
