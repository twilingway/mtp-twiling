import { useCallback, useId, useRef, useState } from "react";
import { useTerminal } from "./context.js";
import { DEFAULT_TECHNICAL_PANE_HEIGHT_RATIO } from "../../model/technical-indicator-layout.js";
import type { TechnicalIndicatorGroup } from "../../model/technical-indicator-layout.js";
import { DrawingToolbarMenu } from "./DrawingToolbarMenu.js";
import type { ToolbarMenuItem } from "./DrawingToolbarMenu.js";
import { useIndicatorMenuAction } from "./useIndicatorMenuAction.js";
import {
  changeTechnicalPane,
  moveTechnicalPane,
  removeTechnicalPane,
  resizeTechnicalPane
} from "./technical-indicator-actions.js";

type PaneDirection = -1 | 1;

export function TechnicalPaneCommands({
  group,
  previous,
  next,
  focused,
  toggleFocus
}: {
  group: TechnicalIndicatorGroup;
  previous: string | undefined;
  next: string | undefined;
  focused: boolean;
  toggleFocus: () => void;
}) {
  const { state, controller } = useTerminal();
  const { pending, run } = useIndicatorMenuAction(controller);
  const menuId = useId();
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeMenu = useCallback((restore = false) => {
    setAnchor(null);
    if (restore) trigger.current?.focus({ preventScroll: true });
  }, []);
  const english = state.preferences.locale === "en";
  const text = (ru: string, en: string) => (english ? en : ru);
  const locked = !!(state.importingBackup || state.importRecoveryRequired || state.backupBusy);
  const blocked = pending || locked;
  const { pane } = group;
  if (pane.kind !== "pane") return null;
  const collapsed = group.preference?.collapsed === true;
  const ratio = group.preference?.heightRatio ?? DEFAULT_TECHNICAL_PANE_HEIGHT_RATIO;
  const menuLabel = text("Действия панели индикатора", "Indicator pane actions");
  const collapseLabel =
    collapsed && !focused
      ? text("Развернуть панель", "Expand pane")
      : text("Свернуть панель", "Collapse pane");
  const focusLabel = focused
    ? text("Восстановить раскладку", "Restore layout")
    : text("Развернуть панель на весь график", "Maximize pane in chart");
  const command = (id: string, label: string, action: () => Promise<void>): ToolbarMenuItem => ({
    id,
    label,
    action: () => {
      if (blocked) return;
      closeMenu(true);
      void run(action);
    }
  });
  const move = (direction: PaneDirection, destination: string) =>
    moveTechnicalPane(controller, pane.id, destination, direction < 0 ? "before" : "after");
  const choices = [
    ...(previous
      ? [
          command("pane-up", text("Переместить панель выше", "Move pane up"), () =>
            move(-1, previous)
          )
        ]
      : []),
    ...(next
      ? [
          command("pane-down", text("Переместить панель ниже", "Move pane down"), () =>
            move(1, next)
          )
        ]
      : []),
    ...(!collapsed && !focused && ratio < 0.8
      ? [
          command("pane-grow", text("Увеличить высоту", "Increase height"), () =>
            resizeTechnicalPane(controller, pane.id, 1)
          )
        ]
      : []),
    ...(!collapsed && !focused && ratio > 0.05
      ? [
          command("pane-shrink", text("Уменьшить высоту", "Decrease height"), () =>
            resizeTechnicalPane(controller, pane.id, -1)
          )
        ]
      : []),
    command("pane-remove", text("Удалить панель", "Remove pane"), () =>
      removeTechnicalPane(controller, pane.id)
    )
  ];
  return (
    <div
      className="technical-pane-actions"
      data-menu-open={(!blocked && anchor !== null) || undefined}
      role="group"
      aria-label={menuLabel}
    >
      {previous && (
        <button
          type="button"
          disabled={locked}
          aria-disabled={pending || undefined}
          title={text("Переместить панель выше", "Move pane up")}
          aria-label={text("Переместить панель выше", "Move pane up")}
          onClick={() => {
            if (!blocked) void run(() => move(-1, previous));
          }}
        >
          <svg viewBox="0 0 14 14" aria-hidden="true">
            <path d="M7 12V2m-4 4 4-4 4 4" />
          </svg>
        </button>
      )}
      <button
        type="button"
        disabled={locked}
        aria-disabled={pending || undefined}
        title={text("Удалить панель", "Remove pane")}
        aria-label={text("Удалить панель", "Remove pane")}
        onClick={() => {
          if (!blocked) void run(() => removeTechnicalPane(controller, pane.id));
        }}
      >
        <svg viewBox="0 0 14 14" aria-hidden="true">
          <path d="M2 3h10M5 1h4M4 3l.5 9h5L10 3M6 5v5m2-5v5" />
        </svg>
      </button>
      <button
        type="button"
        disabled={locked}
        aria-disabled={pending || undefined}
        aria-label={collapseLabel}
        aria-expanded={focused || !collapsed}
        title={collapseLabel}
        onClick={() => {
          if (blocked) return;
          if (focused) toggleFocus();
          void run(() => changeTechnicalPane(controller, pane.id, focused || !collapsed));
        }}
      >
        <svg viewBox="0 0 14 14" aria-hidden="true">
          <path d={collapsed && !focused ? "m3 9 4-4 4 4" : "m3 5 4 4 4-4"} />
        </svg>
      </button>
      <button
        type="button"
        disabled={locked}
        aria-disabled={pending || undefined}
        aria-label={focusLabel}
        title={focusLabel}
        aria-pressed={focused}
        onClick={() => {
          if (!blocked) toggleFocus();
        }}
      >
        <svg viewBox="0 0 14 14" aria-hidden="true">
          <path
            d={focused ? "M7 3v4H3m8 4V7H7M4 4l3 3m0 0 3 3" : "M2 6V2h4m6 6v4H8M2 2l4 4m2 2 4 4"}
          />
        </svg>
      </button>
      <button
        ref={trigger}
        type="button"
        disabled={locked}
        aria-disabled={pending || undefined}
        aria-label={menuLabel}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        aria-controls={anchor ? menuId : undefined}
        title={menuLabel}
        onClick={(event) => {
          if (!blocked) setAnchor(anchor ? null : event.currentTarget);
        }}
        onKeyDown={(event) => {
          if (!blocked && event.key === "ArrowDown") {
            event.preventDefault();
            setAnchor(event.currentTarget);
          }
        }}
      >
        <svg viewBox="0 0 14 14" aria-hidden="true">
          <circle cx="3" cy="7" r="0.75" />
          <circle cx="7" cy="7" r="0.75" />
          <circle cx="11" cy="7" r="0.75" />
        </svg>
      </button>
      {anchor && !blocked && (
        <DrawingToolbarMenu
          id={menuId}
          title={menuLabel}
          anchor={anchor}
          sections={[{ title: null, items: choices }]}
          onClose={closeMenu}
        />
      )}
    </div>
  );
}
