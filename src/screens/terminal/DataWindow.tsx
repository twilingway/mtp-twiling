import { useState, type CSSProperties } from "react";
import { precision } from "../../charts/adapter.js";
import { formatBarTime } from "../../i18n/bar-time.js";
import { intlLocale } from "../../i18n/preferences.js";
import { NATIVE_PERIOD_LABELS } from "../../model/intervals/native-timeframes.js";
import { t } from "../../i18n/messages.js";
import {
  dataWindowDailyChange,
  dataWindowIndicatorGroups,
  dataWindowSelection,
  formatDataWindowNumber
} from "../../model/data-window.js";
import type { DataWindowGroup } from "../../model/data-window.js";
import { createOhlcLegend } from "../../model/ohlc-legend.js";
import { selectedMarketRow } from "../../model/selected-instrument.js";
import { chartPalette, readableChartColor } from "../../model/theme.js";
import { TRADINGVIEW_CANDLE_STYLE } from "../../model/candle-palette.js";
import { drawingToolbarSettings } from "../../model/drawing-toolbar.js";
import { useTerminal } from "./context.js";
import { useChartValuesRevision } from "./chart-values-observer.js";
import { shallowEqual } from "./snapshot-selector.js";
import { importWritable } from "./controller-transfer-guard.js";
import { updateTechnicalIndicator } from "./technical-indicator-actions.js";
import { useIndicatorMenuAction } from "./useIndicatorMenuAction.js";
import { VisibilityIcon } from "./VisibilityIcon.js";
import { providerLabel } from "./provider-label.js";
import type { TerminalState } from "./state.js";

export const selectDataWindowState = (state: TerminalState) => ({
  preferences: state.preferences,
  rows: state.rows,
  candles: state.candles,
  timestamp: state.crosshairBar?.timestamp ?? null,
  owner: state.owner,
  chartRevision: state.chartRevision,
  writable: importWritable(state) && !state.backupBusy,
  transitioning: !!state.profileTransition
});

/** Only this open panel subscribes to crosshair updates; the surrounding controls stay stable. */
export function DataWindow() {
  const { controller, state } = useTerminal(selectDataWindowState, shallowEqual);
  const [collapsed, setCollapsed] = useState<{ owner: string; ids: ReadonlySet<string> }>({
    owner: state.owner,
    ids: new Set()
  });
  useChartValuesRevision(controller);
  const { pending, run } = useIndicatorMenuAction(controller),
    p = state.preferences,
    english = p.locale === "en",
    text = (ru: string, en: string) => (english ? en : ru),
    locale = intlLocale(p.locale),
    palette = chartPalette(p.chartSettings),
    row = selectedMarketRow(state.rows, p),
    digits = row ? precision(row) : 2,
    selection = dataWindowSelection(state.candles, state.timestamp),
    timestamp = state.transitioning ? null : selection.timestamp,
    bar = timestamp === null ? undefined : state.candles[selection.index],
    candle = createOhlcLegend(bar, state.candles[selection.index - 1]?.close, p.chartSettings),
    daily = state.transitioning ? { change: null, percent: null } : dataWindowDailyChange(row),
    date = timestamp === null ? null : formatBarTime(timestamp, p.timeframe, p),
    technical =
      timestamp === null ? [] : (controller.chart?.getTechnicalDataWindowValues?.(timestamp) ?? []),
    legacy =
      timestamp === null ? [] : (controller.chart?.getLegacyIndicatorValues?.(timestamp) ?? []),
    groups = dataWindowIndicatorGroups(
      {
        settings: p.chartSettings,
        flags: p.indicators,
        instances: p.technicalIndicators ?? [],
        layout: p.technicalPaneLayout,
        timeframe: p.timeframe,
        priceDigits: digits
      },
      technical,
      legacy
    ),
    tools = drawingToolbarSettings(p.chartSettings),
    disabledReason = tools.indicatorsLocked
      ? text("Индикаторы заблокированы", "Indicators are locked")
      : tools.indicatorsHidden
        ? text("Все индикаторы скрыты", "All indicators are hidden")
        : !state.writable || pending
          ? text("Дождитесь завершения операции", "Wait for the operation to finish")
          : "",
    format = (value: number | null, precision = digits, signed = false) =>
      formatDataWindowNumber(value, precision, locale, signed),
    change = (value: number | null, percent: number | null) =>
      value === null
        ? "—"
        : `${format(value, digits, true)}${percent === null ? "" : ` (${format(percent, 2, true)}%)`}`,
    movementColor = (value: number | null) =>
      value === null || value === 0
        ? palette.muted
        : readableChartColor(
            value > 0
              ? (p.chartSettings.upColor ?? TRADINGVIEW_CANDLE_STYLE.upColor)
              : (p.chartSettings.downColor ?? TRADINGVIEW_CANDLE_STYLE.downColor),
            palette.background,
            4.5
          ),
    toggle = (group: DataWindowGroup) => {
      const current = controller.getSnapshot(),
        options = drawingToolbarSettings(current.preferences.chartSettings);
      if (
        disabledReason ||
        group.intervalFiltered ||
        !importWritable(current, state.owner) ||
        current.backupBusy ||
        current.chartRevision !== state.chartRevision ||
        current.preferences.symbol !== p.symbol ||
        current.preferences.instrumentUid !== p.instrumentUid ||
        current.preferences.timeframe !== p.timeframe ||
        current.preferences.engine !== p.engine ||
        options.indicatorsLocked ||
        options.indicatorsHidden
      )
        return;
      void run(() =>
        group.legacyKey
          ? controller.toggleIndicator(group.legacyKey)
          : updateTechnicalIndicator(controller, group.id, (instance) => ({
              ...instance,
              visible: !instance.visible
            }))
      );
    },
    fields = [
      ["open", text("Цена откр.", "Open"), format(candle.values.open)],
      ["high", text("Макс.", "High"), format(candle.values.high)],
      ["low", text("Мин.", "Low"), format(candle.values.low)],
      ["close", text("Цена закрытия", "Close"), format(candle.values.close)],
      ["change", text("Изменение", "Change"), change(candle.change, candle.percent)],
      [
        "volume",
        text("Объём", "Volume"),
        format(bar && Number.isFinite(bar.volume) && bar.volume >= 0 ? bar.volume : null, 2)
      ],
      [
        "daily-change",
        row?.comparisonBasis === "rolling-24h"
          ? text("Изменение за 24 ч", "24-hour change")
          : row?.comparisonBasis === "exchange-day"
            ? text("Изменение последнего дня", "Last day change")
            : text("Изменение котировки", "Latest quote change"),
        change(daily.change, daily.percent)
      ]
    ],
    source = row?.providerRef
      ? providerLabel(row.providerRef)
      : (row?.exchange ?? row?.realExchange),
    heading = [
      row?.providerRef?.symbol ?? row?.ticker ?? p.symbol,
      t(NATIVE_PERIOD_LABELS[p.timeframe], p.locale),
      source
    ]
      .filter(Boolean)
      .join(" · "),
    style: CSSProperties = {
      background: palette.background,
      color: palette.text,
      borderColor: palette.border
    };
  return (
    <section
      className="data-window"
      aria-label={text("Окно данных", "Data Window")}
      style={style}
      data-data-window-timestamp={timestamp ?? undefined}
    >
      <div className="data-window-date">
        <span>{text("Дата", "Date")}</span>
        <time dateTime={timestamp === null ? undefined : new Date(timestamp).toISOString()}>
          {date ? [date.date, date.time, date.timeZone].filter(Boolean).join(" · ") : "—"}
        </time>
      </div>
      <section className="data-window-instrument" aria-label={text("Данные свечи", "Candle data")}>
        <h3 title={heading}>
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M5 2v3m0 7v5M3 5h4v7H3Zm11-2v3m0 8v4m-2-12h4v8h-4Z" />
          </svg>
          <span>{heading}</span>
        </h3>
        <dl>
          {fields.map(([id, label, value]) => (
            <div key={id}>
              <dt>{label}</dt>
              <dd
                data-data-window-field={id}
                style={{
                  color: id === "daily-change" ? movementColor(daily.change) : candle.color
                }}
              >
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      {groups.map((group) => (
        <section
          key={group.id}
          className="data-window-group"
          data-data-window-group={group.id}
          data-hidden={group.hidden || undefined}
        >
          <header>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="m1 12 5-5 5 5 8-7" />
            </svg>
            <h3>
              <button
                type="button"
                className="data-window-group-toggle"
                disabled={group.hidden}
                title={group.hidden ? text("Индикатор скрыт", "Indicator is hidden") : group.title}
                aria-label={`${
                  group.hidden || (collapsed.owner === state.owner && collapsed.ids.has(group.id))
                    ? text("Развернуть", "Expand")
                    : text("Свернуть", "Collapse")
                } ${group.title === "Volume" ? text("Объём", "Volume") : group.title}`}
                aria-expanded={
                  !group.hidden && !(collapsed.owner === state.owner && collapsed.ids.has(group.id))
                }
                onClick={() =>
                  setCollapsed((previous) => {
                    const ids = new Set(previous.owner === state.owner ? previous.ids : []);
                    if (ids.has(group.id)) ids.delete(group.id);
                    else ids.add(group.id);
                    return { owner: state.owner, ids };
                  })
                }
              >
                <svg viewBox="0 0 20 20" aria-hidden="true">
                  <path d="m7 4 6 6-6 6" />
                </svg>
                <span>{group.title === "Volume" ? text("Объём", "Volume") : group.title}</span>
              </button>
            </h3>
            <button
              type="button"
              disabled={!!disabledReason || group.intervalFiltered}
              title={
                disabledReason ||
                (group.intervalFiltered
                  ? text(
                      "Индикатор скрыт на этом интервале",
                      "Indicator is hidden on this interval"
                    )
                  : "") ||
                (group.hidden
                  ? text("Показать индикатор", "Show indicator")
                  : text("Скрыть индикатор", "Hide indicator"))
              }
              aria-label={`${group.hidden ? text("Показать", "Show") : text("Скрыть", "Hide")} ${group.title}`}
              aria-pressed={!group.hidden}
              onClick={() => toggle(group)}
            >
              <VisibilityIcon hidden={group.hidden} />
            </button>
          </header>
          {!group.hidden && !(collapsed.owner === state.owner && collapsed.ids.has(group.id)) && (
            <dl>
              {group.outputs.map((output) => (
                <div key={output.id}>
                  <dt title={output.label}>
                    {output.label === "Volume" ? text("Объём", "Volume") : output.label}
                  </dt>
                  <dd
                    data-data-window-output={output.id}
                    style={{ color: readableChartColor(output.color, palette.background, 4.5) }}
                  >
                    {format(output.value, group.digits)}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      ))}
    </section>
  );
}
