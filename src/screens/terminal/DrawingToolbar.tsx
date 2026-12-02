import { selectDrawingToolbarState } from "./terminal-state-selection.js";
import { shallowEqual } from "./snapshot-selector.js";
import { t } from "../../i18n/messages.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { drawingToolbarSettings, type DrawingTarget } from "../../model/drawing-toolbar.js";
import { useTerminal } from "./context.js";
import { DrawingToolIcon, type DrawingIconName } from "./DrawingToolIcon.js";
import { ChartMeasurementButton } from "./ChartMeasurement.js";
import { ChartFitButton } from "./ChartFitButton.js";
import { ChartRangeZoomButton, ChartZoomOutButton } from "./ChartRangeZoom.js";
import { useMobileLayout } from "./use-mobile-layout.js";
import { FavoriteDrawingWidget } from "./drawings/FavoriteDrawingWidget.js";
import { useFavoriteWidgetVisibility } from "./drawings/favorite-drawing-widget.js";
import { magnetMenuSections } from "./drawing-toolbar-magnet-menu.js";
import { EmojiPalette } from "./EmojiPalette.js";
import { chooseDrawingEmoji } from "./emoji-drawing-actions.js";
import {
  DrawingToolbarLock,
  selectedToolbarLock,
  toggleToolbarLock,
  toolbarLockSections
} from "./drawing-toolbar-lock.js";
import {
  DrawingToolbarMenu,
  DrawingToolbarSplit,
  type ToolbarMenuItem,
  type ToolbarMenuSection
} from "./DrawingToolbarMenu.js";
import {
  TOOLBAR_GROUPS,
  TOOLBAR_TARGETS as targets,
  TARGET_NAMES as targetNames,
  rememberedToolbarTool,
  toolbarToolAvailable,
  type ToolbarGroup,
  type ToolbarTool
} from "./toolbar-registry.js";

interface OpenMenu {
  key: string;
  anchor: HTMLElement;
  owner: string;
  scope: string;
}
const disabledReason = "Пока не реализовано";

export function DrawingToolbar() {
  const { controller, state } = useTerminal(selectDrawingToolbarState, shallowEqual);
  const mobile = useMobileLayout();
  const settings = drawingToolbarSettings(state.preferences.chartSettings);
  const [favoritesVisible, setFavoritesVisible] = useFavoriteWidgetVisibility(
    state.owner,
    mobile,
    settings.favorites.length > 0
  );
  const selectedLock = selectedToolbarLock(state);
  const showValuesOnHold = state.preferences.chartSettings.ohlcOnHold === true;
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [confirmation, setConfirmation] = useState<{
    target: DrawingTarget;
    owner: string;
    scope: string;
  } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const rail = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const closeMenu = useCallback((restoreFocus = false) => {
    setMenu(null);
    setConfirmation(null);
    if (restoreFocus) trigger.current?.focus();
  }, []);
  useEffect(() => {
    closeMenu();
  }, [
    state.owner,
    state.authenticated,
    state.dialog,
    state.preferences.symbol,
    state.preferences.instrumentUid,
    state.selectedUid,
    closeMenu
  ]);
  const run = (action: () => Promise<unknown>, close = true) => {
    if (close) closeMenu();
    void action().catch((error: unknown) =>
      controller.notify(error instanceof Error ? error.message : t("Не удалось выполнить действие"))
    );
  };
  const openMenu = (key: string, anchor: HTMLElement) => {
    trigger.current = anchor;
    setConfirmation(null);
    setMenu((current) =>
      current?.key === key
        ? null
        : { key, anchor, owner: state.owner, scope: controller.tools.scopeKey() }
    );
  };
  const choose = (group: ToolbarGroup, item: ToolbarTool) => {
    if (!toolbarToolAvailable(item)) return;
    if (item.image && !controller.chart) {
      controller.notify(t("Сначала откройте график."));
      return;
    }
    const owner = state.owner;
    if (item.image) file.current?.click();
    run(async () => {
      if (item.tool) await controller.tools.choose(item.tool);
      else if (item.cursor) await controller.tools.setCursor(item.cursor);
      if (!item.image || controller.getSnapshot().owner !== owner) return;
      const current = drawingToolbarSettings(controller.getSnapshot().preferences.chartSettings);
      await controller.tools.setOptions({
        lastTools: { ...current.lastTools, [group.id]: item.id }
      });
    });
  };
  const selected = (item: ToolbarTool): boolean =>
    item.tool
      ? state.activeTool === item.tool
      : Boolean(item.cursor && state.activeTool === null && settings.cursor === item.cursor);
  const toolRow = (group: ToolbarGroup, item: ToolbarTool): ToolbarMenuItem => ({
    id: item.id,
    label: item.label,
    icon: item.icon,
    disabled: !toolbarToolAvailable(item),
    checked: selected(item),
    kind: "radio",
    ...(item.shortcut ? { shortcut: item.shortcut } : {}),
    favorite: settings.favorites.includes(item.id),
    onFavorite: () => run(() => controller.tools.toggleFavorite(item.id), false),
    action: () => choose(group, item)
  });
  const remove = (
    target: DrawingTarget,
    forceLocked = false,
    expectedScope = menu?.scope ?? controller.tools.scopeKey()
  ) => {
    if (controller.tools.scopeKey() !== expectedScope) {
      closeMenu();
      return;
    }
    const owner = state.owner;
    run(async () => {
      const removed = await controller.tools.remove(target, forceLocked, expectedScope);
      if (controller.getSnapshot().owner !== owner || controller.tools.scopeKey() !== expectedScope)
        return;
      if (removed) closeMenu(true);
      else setConfirmation({ target, owner, scope: expectedScope });
    }, false);
  };
  const scopeActive = (kind: "lock" | "hide", target: DrawingTarget): boolean => {
    const drawings = kind === "lock" ? settings.drawingsLocked : settings.drawingsHidden;
    const indicators = kind === "lock" ? settings.indicatorsLocked : settings.indicatorsHidden;
    return target === "drawings"
      ? drawings
      : target === "indicators"
        ? indicators
        : drawings && indicators;
  };
  const scopeRows = (kind: "lock" | "hide"): ToolbarMenuItem[] =>
    targets.map((target) => ({
      id: `${kind}-${target}`,
      label:
        t(
          kind === "lock"
            ? scopeActive(kind, target)
              ? "Разблокировать"
              : "Заблокировать"
            : "Скрыть"
        ) +
        " " +
        t(targetNames[target]),
      icon: kind === "lock" ? "lock" : "show",
      kind: "radio",
      checked: scopeActive(kind, target),
      action: () =>
        run(() =>
          kind === "lock"
            ? controller.tools.toggleLock(target)
            : controller.tools.toggleHide(target)
        )
    }));
  const group = TOOLBAR_GROUPS.find((item) => item.id === menu?.key);
  let title = group?.title ?? t("Инструменты");
  let sections: ToolbarMenuSection[] =
    group?.sections.map((part) => ({
      title: part.title,
      items: part.items.map((item) => toolRow(group, item))
    })) ?? [];
  if (group?.id === "cursors")
    sections.push({
      title: null,
      items: [
        {
          id: "values-tooltip-on-long-press",
          label: t("Подсказывать значения при удержании"),
          kind: "checkbox",
          checked: showValuesOnHold,
          action: () =>
            run(() => controller.setChartSettings({ ohlcOnHold: !showValuesOnHold }), false)
        }
      ]
    });
  if (menu?.key === "magnet") {
    title = t("Магнит");
    sections = magnetMenuSections(
      settings,
      mobile,
      (magnet) => run(() => controller.tools.setOptions({ magnet })),
      () => run(() => controller.tools.toggleOption("snapIndicators"), false)
    );
  } else if (menu?.key === "lock") {
    title = t("Блокировка объектов");
    sections = toolbarLockSections(selectedLock, scopeRows("lock"), () =>
      run(() => toggleToolbarLock(controller))
    );
  } else if (menu?.key === "hide") {
    title = t("Видимость объектов");
    const rows = scopeRows("hide");
    rows.splice(2, 0, {
      id: "hide-positions-and-orders",
      label: t("Скрыть позиции и заявки"),
      disabled: true,
      reason: t("Торговые операции не входят в терминал")
    });
    sections = [{ title: null, items: rows }];
  } else if (menu?.key === "trash") {
    const counts = {
      drawings: state.objectCount,
      indicators: Object.values(state.preferences.indicators).filter(Boolean).length
    };
    title = t("Удалить объекты");
    sections = [
      {
        title: t("Текущий инструмент"),
        items: targets.map((target) => ({
          id: `remove-${target}`,
          label:
            t("Удалить ") +
            t(targetNames[target]) +
            t(" (") +
            (target === "all" ? counts.drawings + counts.indicators : counts[target]) +
            t(")"),
          icon: "trash",
          action: () => remove(target)
        }))
      },
      {
        title: null,
        items: [
          {
            id: "alwaysRemoveLockedDrawingsSwitcher",
            label: t("Всегда удалять зафиксированные объекты"),
            kind: "checkbox",
            checked: settings.deleteLocked,
            action: () => run(() => controller.tools.toggleOption("deleteLocked"), false)
          }
        ]
      }
    ];
  }
  if (confirmation?.owner === state.owner && confirmation.scope === controller.tools.scopeKey()) {
    const target = confirmation.target;
    title = t("Удалить зафиксированные объекты?");
    sections = [
      {
        title: t("Будут удалены ") + t(targetNames[target]) + t(", включая зафиксированные"),
        items: [
          { id: "cancel-delete", label: t("Отмена"), action: () => closeMenu(true) },
          {
            id: "confirm-delete",
            label: t("Удалить, включая зафиксированные"),
            icon: "trash",
            action: () => remove(target, true, confirmation.scope)
          }
        ]
      }
    ];
  }
  const button = (
    id: string,
    label: string,
    icon: DrawingIconName,
    action: () => void,
    active = false,
    disabled = false
  ) => (
    <button
      type="button"
      key={id}
      id={id}
      className={`tool ${active ? "active" : ""}`}
      title={disabled ? `${t(label)} — ${t(disabledReason)}` : t(label)}
      aria-label={disabled ? `${t(label)} — ${t(disabledReason)}` : t(label)}
      aria-pressed={active}
      disabled={disabled}
      onClick={action}
    >
      <DrawingToolIcon name={icon} />
    </button>
  );
  const utility = (
    key: string,
    label: string,
    icon: DrawingIconName,
    action: () => void,
    active: boolean
  ) => (
    <DrawingToolbarSplit
      key={key}
      id={key}
      toolId={key}
      label={t(label)}
      menuLabel={t(label)}
      icon={icon}
      active={active}
      expanded={menu?.key === key}
      mobileMenu={mobile}
      onChoose={() => {
        closeMenu();
        action();
      }}
      onMenu={(anchor) => openMenu(key, anchor)}
    />
  );
  return (
    <aside
      ref={rail}
      className="drawing-tools drawing-toolbar"
      aria-label={t("Инструменты рисования")}
      onKeyDown={(event) => {
        if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key) || menu) return;
        const buttons = Array.from(
          rail.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []
        );
        const index = buttons.indexOf(event.target as HTMLButtonElement);
        if (index < 0) return;
        event.preventDefault();
        buttons[
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? buttons.length - 1
              : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length
        ]?.focus();
      }}
    >
      {TOOLBAR_GROUPS.map((part) => {
        const last = rememberedToolbarTool(part, settings.lastTools);
        const active = part.sections.some((section) => section.items.some(selected));
        return (
          <DrawingToolbarSplit
            key={part.id}
            id={part.id}
            toolId={last.id}
            label={`${t(part.title)}: ${t(last.label)}`}
            menuLabel={t(part.title)}
            icon={last.icon}
            active={active}
            disabled={!toolbarToolAvailable(last)}
            expanded={menu?.key === part.id}
            mobileMenu={mobile}
            onChoose={() => {
              if (part.id !== "symbols") return choose(part, last);
              const anchor = rail.current?.querySelector<HTMLElement>(
                '[data-tool-group="symbols"] .drawing-tool-main'
              );
              if (anchor) openMenu(part.id, anchor);
            }}
            onMenu={(anchor) => openMenu(part.id, anchor)}
          />
        );
      })}
      <span className="tool-divider" />
      <ChartMeasurementButton onChoose={closeMenu} />
      <ChartRangeZoomButton onChoose={closeMenu} />
      <ChartZoomOutButton onChoose={closeMenu} />
      <span className="tool-divider" />
      {utility(
        "magnet",
        settings.magnet === "strong" ? t("Сильный магнит") : t("Магнит"),
        settings.magnet === "strong" ? "strongMagnet" : "magnet",
        () => run(() => controller.tools.toggleMagnet()),
        settings.magnet !== "off"
      )}
      {button(
        "stay-in-drawing-mode",
        t("Продолжить в режиме рисования"),
        "keepDrawing",
        () => run(() => controller.tools.toggleOption("stayInDrawingMode")),
        settings.stayInDrawingMode
      )}
      <DrawingToolbarLock
        status={selectedLock}
        mobile={mobile}
        expanded={menu?.key === "lock"}
        onChoose={() => run(() => toggleToolbarLock(controller))}
        onMenu={(anchor) => openMenu("lock", anchor)}
      />
      {utility(
        "hide",
        t(scopeActive("hide", settings.hideTarget) ? "Показать" : "Скрыть") +
          " " +
          t(targetNames[settings.hideTarget]),
        settings.drawingsHidden || settings.indicatorsHidden ? "hideOff" : "show",
        () => run(() => controller.tools.toggleHide()),
        scopeActive("hide", settings.hideTarget)
      )}
      <span className="tool-divider" />
      <button
        type="button"
        id="delete-drawings"
        className="tool"
        title={t("Удалить объекты")}
        aria-label={t("Удалить объекты")}
        aria-haspopup="menu"
        aria-expanded={menu?.key === "trash"}
        onClick={(event) => openMenu("trash", event.currentTarget)}
      >
        <DrawingToolIcon name="trash" />
      </button>
      <div className="rail-spacer" />
      <ChartFitButton />
      {button(
        "favorite-drawings",
        t("Избранные инструменты"),
        "star",
        () => {
          closeMenu();
          setFavoritesVisible(!favoritesVisible);
        },
        favoritesVisible
      )}
      {button("chart-settings-button", t("Настройки графика"), "settings", () =>
        controller.setDialog("chart-settings")
      )}
      <input
        ref={file}
        id="image-file"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        hidden
        onChange={(event) => {
          const image = event.target.files?.[0];
          event.target.value = "";
          if (image) run(() => controller.attachImage(image));
        }}
      />
      {favoritesVisible && !state.dialog && (
        <FavoriteDrawingWidget
          key={`${state.owner}:${mobile ? "mobile" : "desktop"}`}
          owner={state.owner}
          mobile={mobile}
          favorites={settings.favorites}
          selected={selected}
          onChoose={choose}
          onClose={() => setFavoritesVisible(false)}
        />
      )}
      {menu?.owner === state.owner &&
        menu.scope === controller.tools.scopeKey() &&
        (menu.key === "symbols" ? (
          <EmojiPalette
            key={`${menu.key}:${menu.owner}`}
            owner={state.owner}
            anchor={menu.anchor}
            mobile={mobile}
            onChoose={async (glyph, signal) => {
              await chooseDrawingEmoji(controller, glyph, signal);
              if (!signal.aborted) closeMenu();
            }}
            onClose={closeMenu}
            onError={(message) => controller.notify(message)}
          />
        ) : (
          <DrawingToolbarMenu
            key={`${menu.key}:${menu.owner}`}
            id="drawing-toolbar-menu"
            title={t(title)}
            anchor={menu.anchor}
            sections={sections}
            mobile={mobile}
            onClose={closeMenu}
          />
        ))}
    </aside>
  );
}
