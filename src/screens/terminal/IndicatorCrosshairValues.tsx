import type { IndicatorKey } from "../../model/types.js";
import type { TechnicalIndicatorInstance } from "../../model/technical-indicators/types.js";
import type { IndicatorCrosshairValue } from "../../model/indicator-crosshair-values.js";
import { getTechnicalIndicatorDefinition } from "../../model/technical-indicators/definitions.js";
import { selectedMarketRow } from "../../model/selected-instrument.js";
import { chartPalette, readableChartColor } from "../../model/theme.js";
import { drawingToolbarSettings } from "../../model/drawing-toolbar.js";
import { precision } from "../../charts/adapter.js";
import { intlLocale } from "../../i18n/preferences.js";
import { useTerminal } from "./context.js";
import { shallowEqual } from "./snapshot-selector.js";
import type { TerminalState } from "./state.js";
import { useChartValuesRevision } from "./chart-values-observer.js";

/** Only the value strip subscribes to volatile hover; controls and canvas keep stable snapshots. */
export const selectIndicatorCrosshairState = (state: TerminalState) => ({
  preferences: state.preferences,
  rows: state.rows,
  candles: state.candles,
  timestamp: state.crosshairBar?.timestamp ?? null,
  chartRevision: state.chartRevision,
  owner: state.owner
});

function Values({
  values,
  digits,
  locale,
  background
}: {
  values: readonly IndicatorCrosshairValue[];
  digits: number;
  locale: string;
  background: string;
}) {
  const format = new Intl.NumberFormat(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  });
  return (
    <span
      className="indicator-crosshair-values"
      aria-label={locale.startsWith("en") ? "Indicator values" : "Значения индикатора"}
    >
      {values.map((item) => (
        <span
          key={item.outputId}
          data-indicator-value={item.outputId}
          title={`${item.outputId}: ${item.value === null ? "—" : format.format(item.value)}`}
          style={{ color: readableChartColor(item.color, background, 4.5) }}
        >
          {item.value === null ? "—" : format.format(item.value)}
        </span>
      ))}
    </span>
  );
}

export function TechnicalIndicatorCrosshairValues({
  instance
}: {
  instance: TechnicalIndicatorInstance;
}) {
  const { controller, state } = useTerminal(selectIndicatorCrosshairState, shallowEqual);
  useChartValuesRevision(controller);
  const p = state.preferences,
    definition = getTechnicalIndicatorDefinition(instance.definitionId),
    timestamp = state.timestamp ?? state.candles.at(-1)?.timestamp,
    row = selectedMarketRow(state.rows, p);
  if (
    !instance.visible ||
    instance.display?.statusLineValues === false ||
    drawingToolbarSettings(p.chartSettings).indicatorsHidden ||
    definition?.status !== "computed" ||
    timestamp === undefined
  )
    return null;
  const values =
      controller.chart
        ?.getTechnicalIndicatorValues?.(timestamp)
        .filter((value) => value.instanceId === instance.id) ?? [],
    policy =
      definition.presentation?.precisionPolicy ??
      (instance.definitionId === "atr" ? "native-price" : undefined),
    digits =
      instance.display?.precision ??
      (policy === "native-price" && row ? precision(row) : policy === "legacy-fixed-6" ? 6 : 2);
  return (
    <Values
      values={values}
      digits={digits}
      locale={intlLocale(p.locale)}
      background={chartPalette(p.chartSettings).background}
    />
  );
}

export function LegacyIndicatorCrosshairValues({ indicator }: { indicator: IndicatorKey }) {
  const { controller, state } = useTerminal(selectIndicatorCrosshairState, shallowEqual);
  useChartValuesRevision(controller);
  const p = state.preferences,
    timestamp = state.timestamp ?? state.candles.at(-1)?.timestamp,
    row = selectedMarketRow(state.rows, p);
  if (
    indicator.startsWith("mtp") ||
    !p.indicators[indicator] ||
    drawingToolbarSettings(p.chartSettings).indicatorsHidden ||
    (indicator === "mtpAll" && p.chartSettings.mtpAllHidden) ||
    timestamp === undefined
  )
    return null;
  const values =
    controller.chart
      ?.getLegacyIndicatorValues?.(timestamp)
      .filter((value) => value.instanceId === indicator) ?? [];
  return (
    <Values
      values={values}
      digits={indicator === "volume" ? 2 : row ? precision(row) : 2}
      locale={intlLocale(p.locale)}
      background={chartPalette(p.chartSettings).background}
    />
  );
}
