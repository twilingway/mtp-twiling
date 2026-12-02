import { useLayoutEffect, useRef, useState } from "react";
import { t } from "../../../i18n/messages.js";
import { useTerminal } from "../context.js";
import { DrawingToolIcon } from "../DrawingToolIcon.js";
import { clampObjectWidget } from "./mobile-object-widget.js";
import { readWidgetPosition } from "./floating-widget-position.js";

export function SelectionGroupWidget({ mobile }: { mobile: boolean }) {
  const { controller, state } = useTerminal();
  const layout = mobile ? "mobile" : "desktop";
  const root = useRef<HTMLDivElement>(null);
  const [point, setPoint] = useState(
    () => readWidgetPosition(state.owner, "object", layout) ?? { x: 12, y: 108 }
  );
  const count = state.selectedObjects?.length ?? 0;
  useLayoutEffect(() => {
    const place = () => {
      const bounds = root.current?.getBoundingClientRect();
      if (!bounds) return;
      const visible = window.visualViewport;
      const viewport = {
        left: visible?.offsetLeft ?? 0,
        top: visible?.offsetTop ?? 0,
        width: visible?.width ?? window.innerWidth,
        height: visible?.height ?? window.innerHeight
      };
      const preferred = readWidgetPosition(state.owner, "object", layout) ?? { x: 12, y: 108 };
      const next = clampObjectWidget(preferred, bounds, viewport);
      setPoint((previous) => (previous.x === next.x && previous.y === next.y ? previous : next));
    };
    place();
    const observer = new ResizeObserver(place);
    if (root.current) observer.observe(root.current);
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
    };
  }, [state.owner, layout]);
  return (
    <div
      ref={root}
      className="mobile-object-widget selection-group-widget"
      role="group"
      aria-label={t("Выбранные объекты")}
      style={{ left: point.x, top: point.y }}
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
    >
      <span className="selection-group-count">
        {t("Выбрано объектов")}: {count}
      </span>
      <button
        type="button"
        aria-label={t("Удалить выбранные объекты")}
        title={t("Удалить выбранные объекты")}
        onClick={() => {
          void controller.tools
            .deleteSelectedObjects()
            .catch((error: unknown) =>
              controller.notify(
                error instanceof Error ? error.message : t("Не удалось выполнить действие.")
              )
            );
        }}
      >
        <DrawingToolIcon name="trash" />
      </button>
      <button
        type="button"
        aria-label={t("Снять выделение")}
        title={t("Снять выделение")}
        onClick={() => controller.selectObject(null)}
      >
        <DrawingToolIcon name="close" />
      </button>
    </div>
  );
}
