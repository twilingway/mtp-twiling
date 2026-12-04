import { t } from "../../i18n/messages.js";
import { useTerminal } from "./context.js";

/** Touch inspection owns long press, so keep chart actions available explicitly. */
export function ChartMenuButton() {
  const { controller, state } = useTerminal();
  const open = state.contextMenu?.target?.kind === "chart";
  return (
    <button
      type="button"
      className="chart-menu-button"
      aria-label={t("Меню графика")}
      title={t("Меню графика")}
      aria-haspopup="menu"
      aria-expanded={open}
      onClick={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        controller.setContext(
          open ? null : { x: bounds.left, y: bounds.bottom + 4, target: { kind: "chart" } }
        );
      }}
    >
      <span aria-hidden="true">⋯</span>
    </button>
  );
}
