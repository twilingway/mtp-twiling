import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "../../../i18n/messages.js";
import type { PixelPoint } from "../../../model/types.js";
import { DrawingToolIcon } from "../DrawingToolIcon.js";
import type { ToolbarGroup, ToolbarTool } from "../toolbar-registry.js";
import { clampObjectWidget } from "./mobile-object-widget.js";
import { favoriteDrawingTools } from "./favorite-drawing-widget.js";
import { readWidgetPosition, writeWidgetPosition } from "./floating-widget-position.js";

interface FavoriteDrawingWidgetProps {
  owner: string;
  mobile: boolean;
  favorites: readonly string[];
  selected: (item: ToolbarTool) => boolean;
  onChoose: (group: ToolbarGroup, item: ToolbarTool) => void;
  onClose: () => void;
}

function viewport() {
  const visible = window.visualViewport;
  return {
    left: visible?.offsetLeft ?? 0,
    top: visible?.offsetTop ?? 0,
    width: visible?.width ?? window.innerWidth,
    height: visible?.height ?? window.innerHeight
  };
}

export function FavoriteDrawingWidget({
  owner,
  mobile,
  favorites,
  selected,
  onChoose,
  onClose
}: FavoriteDrawingWidgetProps) {
  const layout = mobile ? "mobile" : "desktop";
  const root = useRef<HTMLDivElement>(null);
  const [initial] = useState(() => readWidgetPosition(owner, "favorites", layout));
  const preferred = useRef<PixelPoint | null>(initial);
  const position = useRef<PixelPoint>(initial ?? { x: 70, y: 120 });
  const [point, setPoint] = useState(position.current);
  const drag = useRef<{
    pointer: number;
    x: number;
    y: number;
    origin: PixelPoint;
    preferred: PixelPoint | null;
  } | null>(null);
  const tools = favoriteDrawingTools(favorites);
  const place = useCallback(
    (next?: PixelPoint) => {
      const element = root.current;
      if (!element) return;
      if (next) preferred.current = next;
      const visible = viewport();
      element.style.maxWidth = `${Math.max(0, visible.width - 12)}px`;
      const bounds = element.getBoundingClientRect();
      const heading = document
        .querySelector<HTMLElement>('.chart-panel[data-chart-active="true"] .chart-heading')
        ?.getBoundingClientRect();
      const fallback = {
        x: visible.left + (visible.width > 800 ? 80 : 60),
        y: Math.max(visible.top + 88, (heading?.bottom ?? visible.top + 50) + (mobile ? 112 : 60))
      };
      const clamped = clampObjectWidget(preferred.current ?? fallback, bounds, visible);
      position.current = clamped;
      setPoint((previous) =>
        previous.x === clamped.x && previous.y === clamped.y ? previous : clamped
      );
    },
    [mobile]
  );
  useLayoutEffect(() => {
    place();
    const resize = () => place();
    const observer = new ResizeObserver(resize);
    if (root.current) observer.observe(root.current);
    const heading = document.querySelector<HTMLElement>(
      '.chart-panel[data-chart-active="true"] .chart-heading'
    );
    if (heading) observer.observe(heading);
    window.addEventListener("resize", resize);
    window.visualViewport?.addEventListener("resize", resize);
    window.visualViewport?.addEventListener("scroll", resize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resize);
      window.visualViewport?.removeEventListener("resize", resize);
      window.visualViewport?.removeEventListener("scroll", resize);
    };
  }, [place]);
  const cancelDrag = () => {
    const active = drag.current;
    if (!active) return;
    drag.current = null;
    preferred.current = active.preferred;
    place();
  };
  const save = () => {
    preferred.current = position.current;
    writeWidgetPosition(owner, "favorites", layout, position.current);
  };
  return createPortal(
    <div
      ref={root}
      id="favorite-drawing-widget"
      className="favorite-drawing-widget"
      role="toolbar"
      aria-label={t("Избранные инструменты")}
      data-mobile={mobile || undefined}
      style={{ left: point.x, top: point.y }}
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          if (drag.current) cancelDrag();
          else onClose();
        }
      }}
    >
      <button
        type="button"
        className="favorite-drawing-handle"
        aria-label={t("Переместить панель")}
        title={t("Переместить панель")}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          drag.current = {
            pointer: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            origin: position.current,
            preferred: preferred.current
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const active = drag.current;
          if (!active || active.pointer !== event.pointerId) return;
          place({
            x: active.origin.x + event.clientX - active.x,
            y: active.origin.y + event.clientY - active.y
          });
        }}
        onPointerUp={(event) => {
          if (drag.current?.pointer !== event.pointerId) return;
          drag.current = null;
          save();
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={cancelDrag}
        onLostPointerCapture={cancelDrag}
        onKeyDown={(event) => {
          const shifts: Record<string, PixelPoint> = {
            ArrowLeft: { x: -12, y: 0 },
            ArrowRight: { x: 12, y: 0 },
            ArrowUp: { x: 0, y: -12 },
            ArrowDown: { x: 0, y: 12 }
          };
          const shift = shifts[event.key];
          if (!shift) return;
          event.preventDefault();
          event.stopPropagation();
          place({ x: position.current.x + shift.x, y: position.current.y + shift.y });
          save();
        }}
      >
        <span aria-hidden="true">⠿</span>
      </button>
      <div className="favorite-drawing-items">
        {tools.length ? (
          tools.map(({ group, item }) => (
            <button
              key={item.id}
              type="button"
              data-favorite-tool={item.id}
              title={t(item.label) + (item.shortcut ? ` (${item.shortcut})` : "")}
              aria-label={t(item.label)}
              aria-pressed={selected(item)}
              onClick={() => onChoose(group, item)}
            >
              <DrawingToolIcon name={item.icon} />
            </button>
          ))
        ) : (
          <span className="favorite-drawing-empty">
            {t("Добавьте инструменты звёздочкой в меню")}
          </span>
        )}
      </div>
      <button
        type="button"
        className="favorite-drawing-close"
        aria-label={t("Скрыть избранные инструменты")}
        title={t("Скрыть избранные инструменты")}
        onClick={onClose}
      >
        <DrawingToolIcon name="close" />
      </button>
    </div>,
    document.body
  );
}
