import { renderTechnicalOutputStyles } from "./TechnicalOutputStyles.js";
import type { TechnicalOutputStylePatch } from "./TechnicalOutputStyles.js";
import type {
  OutputStyle,
  TechnicalIndicatorDefinition
} from "../../model/technical-indicators/types.js";
import { scalarMtpPeriods } from "../../model/technical-indicators/scalar-mtp.js";

/** Three bulk editors keep 151 output styles practical without materializing untouched defaults. */
export function TechnicalMtpStyles({
  definition,
  preset,
  english,
  displayStyle,
  styleMany
}: {
  definition: TechnicalIndicatorDefinition;
  preset: "mtp160" | "mtp440" | "mtp640" | "mtpAll";
  english: boolean;
  displayStyle: (id: string) => OutputStyle;
  styleMany: (ids: readonly string[], patch: TechnicalOutputStylePatch) => void;
}) {
  const active = scalarMtpPeriods(preset);
  return (
    <div className="technical-mtp-groups">
      {[
        [4, 160],
        [164, 440],
        [446, 640]
      ].map(([from, to]) => {
        const ids = active
          .filter((period) => period >= from! && period <= to!)
          .map((period) => `sma-${period}`);
        if (!ids.length) return null;
        const first = displayStyle(ids[0]!);
        const mixed = ids.some((id) => JSON.stringify(displayStyle(id)) !== JSON.stringify(first));
        const title = `SMA ${from}–${to} · ${ids.length} ${english ? "lines" : "линий"}`;
        return (
          <section key={from} aria-label={title}>
            {mixed && (
              <p role="status">
                {english
                  ? "Mixed styles. Editing a control applies it to this group."
                  : "Разные стили. Изменение настройки применяется ко всей группе."}
              </p>
            )}
            {renderTechnicalOutputStyles({
              definition,
              english,
              styleOutputs: [{ id: ids[0]!, title, color: first.color }],
              displayStyle,
              style: (_id, patch) => styleMany(ids, patch)
            })}
          </section>
        );
      })}
    </div>
  );
}
