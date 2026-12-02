import { useState } from "react";
import {
  TOOLBAR_GROUPS,
  toolbarToolAvailable,
  type ToolbarGroup,
  type ToolbarTool
} from "../toolbar-registry.js";

type WidgetLayout = "desktop" | "mobile";

function visibilityKey(owner: string, layout: WidgetLayout): string {
  return `mtp.drawing-widget.favorites.visible.v1:${encodeURIComponent(owner)}:${layout}`;
}

export function readFavoriteWidgetVisibility(
  owner: string,
  layout: WidgetLayout,
  fallback: boolean
): boolean {
  try {
    const saved = localStorage.getItem(visibilityKey(owner, layout));
    return saved === "true" ? true : saved === "false" ? false : fallback;
  } catch {
    return fallback;
  }
}

export function writeFavoriteWidgetVisibility(
  owner: string,
  layout: WidgetLayout,
  visible: boolean
): void {
  try {
    localStorage.setItem(visibilityKey(owner, layout), String(visible));
  } catch {
    // The toolbar remains usable when browser storage is unavailable.
  }
}

export function useFavoriteWidgetVisibility(owner: string, mobile: boolean, hasFavorites: boolean) {
  const layout = mobile ? "mobile" : "desktop";
  const key = visibilityKey(owner, layout);
  const [current, setCurrent] = useState<{ key: string; visible: boolean } | null>(null);
  const visible =
    current?.key === key
      ? current.visible
      : readFavoriteWidgetVisibility(owner, layout, hasFavorites);
  const setVisible = (value: boolean) => {
    writeFavoriteWidgetVisibility(owner, layout, value);
    setCurrent({ key, visible: value });
  };
  return [visible, setVisible] as const;
}

export function favoriteDrawingTools(
  favorites: readonly string[]
): { group: ToolbarGroup; item: ToolbarTool }[] {
  const byId = new Map(
    TOOLBAR_GROUPS.flatMap((group) =>
      group.sections.flatMap((section) =>
        section.items.map((item) => [item.id, { group, item }] as const)
      )
    )
  );
  return [...new Set(favorites)].flatMap((id) => {
    const entry = byId.get(id);
    return entry && toolbarToolAvailable(entry.item) ? [entry] : [];
  });
}
