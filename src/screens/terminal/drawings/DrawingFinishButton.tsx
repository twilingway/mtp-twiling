import { t } from "../../../i18n/messages.js";

export function DrawingFinishButton(props: { disabled: boolean; finish(): void }) {
  return (
    <button
      type="button"
      className="drawing-finish"
      disabled={props.disabled}
      style={{
        position: "absolute",
        left: 12,
        top: 48,
        zIndex: 12,
        minHeight: 44,
        padding: "8px 16px"
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        props.finish();
      }}
    >
      {t("Завершить рисунок")}
    </button>
  );
}
