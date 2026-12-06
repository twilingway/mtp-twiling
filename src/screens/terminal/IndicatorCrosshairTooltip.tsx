import { useEffect, useRef, useState } from "react";
import type { TechnicalPaneMetric } from "../../charts/adapter.js";
import { precision } from "../../charts/adapter.js";
import { indicatorTooltipGroups, placeIndicatorTooltip } from "../../model/indicator-tooltip.js";
import { chartPalette, readableChartColor } from "../../model/theme.js";
import { selectedMarketRow } from "../../model/selected-instrument.js";
import { ohlcCandleIndex } from "../../model/ohlc-legend.js";
import { intlLocale } from "../../i18n/preferences.js";
import { resolveTimeZone } from "../../i18n/timezones.js";
import { useTerminal } from "./context.js";
import { shallowEqual } from "./snapshot-selector.js";
import { selectIndicatorCrosshairState } from "./IndicatorCrosshairValues.js";
import type { TerminalState } from "./state.js";

const selectTooltipState = (state: TerminalState) => ({
  ...selectIndicatorCrosshairState(state),
  blocked: !!(
    state.dialog ||
    state.contextMenu ||
    state.activeTool ||
    state.profileTransition ||
    state.importingBackup ||
    state.importRecoveryRequired
  )
});

interface Anchor {
  x: number;
  y: number;
  pane: string;
  scope: string;
}

/** A separate hover subscriber keeps pointer work outside chart construction and toolbars. */
export function IndicatorCrosshairTooltip({
  metrics
}: {
  metrics: readonly TechnicalPaneMetric[];
}) {
  const { controller, state } = useTerminal(selectTooltipState, shallowEqual),
    root = useRef<HTMLDivElement>(null),
    [anchor, setAnchor] = useState<Anchor | null>(null),
    [held, holdTimestamp] = useState<{ timestamp: number; scope: string } | null>(null),
    p = state.preferences,
    scope = JSON.stringify([
      state.owner,
      state.chartRevision,
      p.symbol,
      p.instrumentUid,
      p.timeframe,
      p.engine
    ]);
  useEffect(() => {
    const body = root.current?.closest<HTMLElement>(".chart-body");
    if (!body) return;
    const move = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest(".indicator-crosshair-tooltip"))
        return;
      if (event.buttons !== 0 && event.pointerType !== "touch") {
        setAnchor(null);
        return;
      }
      const current = controller.getSnapshot();
      if (
        current.dialog ||
        current.contextMenu ||
        current.activeTool ||
        current.profileTransition ||
        current.importingBackup ||
        current.importRecoveryRequired
      ) {
        setAnchor(null);
        return;
      }
      const bounds = body.getBoundingClientRect(),
        x = event.clientX - bounds.left,
        y = event.clientY - bounds.top,
        pane = metrics.find(
          (item) => y >= item.top && y < item.top + item.height && x >= 0 && x < item.width
        );
      setAnchor(pane ? { x, y, pane: pane.key, scope } : null);
    };
    const leave = (event: PointerEvent) => {
      if (event.pointerType !== "touch") setAnchor(null);
    };
    body.addEventListener("pointermove", move, true);
    body.addEventListener("pointerdown", move, true);
    body.addEventListener("pointerleave", leave);
    return () => {
      body.removeEventListener("pointermove", move, true);
      body.removeEventListener("pointerdown", move, true);
      body.removeEventListener("pointerleave", leave);
    };
  }, [controller, metrics, scope]);
  const timestamp = state.blocked
      ? null
      : (state.timestamp ?? (held?.scope === scope ? held.timestamp : null)),
    bar = timestamp === null ? undefined : state.candles[ohlcCandleIndex(state.candles, timestamp)],
    linkedPoint = bar
      ? controller.chart?.pointToPixel({ timestamp: bar.timestamp, value: bar.close })
      : null,
    positionAnchor =
      anchor?.scope === scope
        ? anchor
        : linkedPoint
          ? { ...linkedPoint, pane: "price", scope }
          : null,
    technical =
      timestamp === null ? [] : (controller.chart?.getTechnicalIndicatorValues?.(timestamp) ?? []),
    legacy =
      timestamp === null ? [] : (controller.chart?.getLegacyIndicatorValues?.(timestamp) ?? []),
    cards =
      positionAnchor && timestamp !== null
        ? metrics
            .filter((pane) => pane.height > 0)
            .flatMap((pane) => {
              const groups = indicatorTooltipGroups(
                  pane.key,
                  p.engine,
                  p.technicalIndicators ?? [],
                  technical,
                  legacy,
                  p.indicators,
                  p.chartSettings
                ),
                compact = pane.height <= 52,
                height = Math.min(
                  260,
                  42 + groups.reduce((sum, group) => sum + 24 + group.values.length * 20, 0)
                ),
                point = {
                  x: positionAnchor.x,
                  y: positionAnchor.pane === pane.key ? positionAnchor.y : pane.top + 16
                },
                position = placeIndicatorTooltip(point, pane, { width: 250, height });
              return groups.length ? [{ pane, groups, position, compact }] : [];
            })
        : [];
  const palette = chartPalette(p.chartSettings),
    row = selectedMarketRow(state.rows, p),
    english = p.locale === "en",
    locale = intlLocale(p.locale),
    dateTime =
      timestamp === null
        ? ""
        : new Intl.DateTimeFormat(locale, {
            dateStyle: "short",
            timeStyle: "medium",
            timeZone: resolveTimeZone(p.timeZone)
          }).format(timestamp);
  return (
    <div ref={root} className="indicator-crosshair-tooltip-host">
      {cards.map(({ pane, groups, position, compact }) => (
        <div
          key={pane.key}
          className="indicator-crosshair-tooltip"
          role="tooltip"
          aria-label={
            english ? "Indicator values at crosshair" : "Значения индикаторов под перекрестием"
          }
          data-indicator-tooltip-pane={pane.key}
          data-compact={compact || undefined}
          style={{
            ...position,
            background: palette.background,
            color: palette.text,
            borderColor: palette.border
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onWheel={(event) => event.stopPropagation()}
          onPointerEnter={() => timestamp !== null && holdTimestamp({ timestamp, scope })}
          onPointerLeave={() => holdTimestamp(null)}
        >
          {!compact && <div className="indicator-tooltip-time">{dateTime}</div>}
          {groups.map((group) => {
            const digits = group.precision ?? (group.pricePrecision && row ? precision(row) : 2),
              format = new Intl.NumberFormat(locale, {
                minimumFractionDigits: digits,
                maximumFractionDigits: digits
              });
            return (
              <section key={group.id} data-indicator-tooltip-id={group.id}>
                <strong>{group.title}</strong>
                <dl>
                  {group.values.map((value) => (
                    <div key={value.outputId}>
                      <dt>{value.title}</dt>
                      <dd
                        style={{ color: readableChartColor(value.color, palette.background, 4.5) }}
                        data-tooltip-value={value.outputId}
                      >
                        {value.value === null ? "—" : format.format(value.value)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            );
          })}
        </div>
      ))}
    </div>
  );
}
