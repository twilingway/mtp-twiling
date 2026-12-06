import { useEffect, useRef, useState } from "react";
import type { TechnicalPaneMetric } from "../../charts/adapter.js";
import { precision } from "../../charts/adapter.js";
import {
  indicatorTooltipGroups,
  indicatorTooltipSize,
  indicatorTooltipCollisionRows,
  placeIndicatorTooltip,
  separateIndicatorTooltips
} from "../../model/indicator-tooltip.js";
import { chartPalette, readableChartColor } from "../../model/theme.js";
import { selectedMarketRow } from "../../model/selected-instrument.js";
import { intlLocale } from "../../i18n/preferences.js";
import { useTerminal } from "./context.js";
import { shallowEqual } from "./snapshot-selector.js";
import { selectIndicatorCrosshairState } from "./IndicatorCrosshairValues.js";
import type { TerminalState } from "./state.js";
import { useChartValuesRevision } from "./chart-values-observer.js";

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

/** A separate hover subscriber keeps pointer work outside chart construction and toolbars. */
export function IndicatorCrosshairTooltip({
  metrics,
  drawingProjection
}: {
  metrics: readonly TechnicalPaneMetric[];
  drawingProjection?: EventTarget;
}) {
  const { controller, state } = useTerminal(selectTooltipState, shallowEqual);
  useChartValuesRevision(controller);
  const root = useRef<HTMLDivElement>(null),
    touchReading = useRef(false),
    [held, holdTimestamp] = useState<{ timestamp: number; scope: string } | null>(null),
    [projectionRevision, redrawProjection] = useState(0),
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
    const clear = () => {
      touchReading.current = false;
      holdTimestamp(null);
    };
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || !root.current?.contains(event.target)) clear();
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("blur", clear);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("blur", clear);
    };
  }, []);
  useEffect(() => {
    touchReading.current = false;
    holdTimestamp(null);
  }, [state.blocked, scope]);
  const timestamp = state.blocked
      ? null
      : (state.timestamp ?? (held?.scope === scope ? held.timestamp : null)),
    palette = chartPalette(p.chartSettings),
    row = selectedMarketRow(state.rows, p),
    english = p.locale === "en",
    locale = intlLocale(p.locale),
    technical =
      timestamp === null ? [] : (controller.chart?.getTechnicalIndicatorValues?.(timestamp) ?? []),
    legacy =
      timestamp === null ? [] : (controller.chart?.getLegacyIndicatorValues?.(timestamp) ?? []),
    occupied = new Map<string, ReturnType<typeof placeIndicatorTooltip>[]>(),
    cards =
      timestamp !== null
        ? metrics
            .filter((pane) => pane.height > 0 && pane.key !== "price")
            .flatMap((pane) => {
              const groups = indicatorTooltipGroups(
                pane.key,
                p.engine,
                p.technicalIndicators ?? [],
                technical,
                legacy,
                p.indicators,
                p.chartSettings
              ).map((group) => {
                const digits =
                    group.precision ?? (group.pricePrecision && row ? precision(row) : 2),
                  format = new Intl.NumberFormat(locale, {
                    minimumFractionDigits: digits,
                    maximumFractionDigits: digits
                  });
                return {
                  ...group,
                  values: group.values.map((value) => ({
                    ...value,
                    text: value.value === null ? "—" : format.format(value.value)
                  }))
                };
              });
              return groups.flatMap((group) => {
                const projected = group.values.flatMap((value) => {
                  const point =
                    value.value === null
                      ? null
                      : controller.chart?.indicatorPointToPixel?.(
                          timestamp,
                          group.id,
                          value.outputId
                        );
                  return point &&
                    Number.isFinite(point.x) &&
                    Number.isFinite(point.y) &&
                    point.x >= 0 &&
                    point.x <= pane.width
                    ? [{ point, outputId: value.outputId }]
                    : [];
                })[0];
                if (!projected) return [];
                const size = indicatorTooltipSize(
                    group.values.map((value) => value.text),
                    pane.width
                  ),
                  horizontal = size.height > pane.height,
                  position = placeIndicatorTooltip(
                    projected.point,
                    pane,
                    horizontal ? { ...size, height: 20 } : size,
                    occupied.get(pane.key)
                  );
                occupied.set(pane.key, [...(occupied.get(pane.key) ?? []), position]);
                return [
                  {
                    pane,
                    groups: [group],
                    position,
                    horizontal,
                    outputId: projected.outputId,
                    point: projected.point
                  }
                ];
              });
            })
        : [];
  for (const pane of metrics) {
    const inPane = cards.filter((card) => card.pane.key === pane.key),
      positions = separateIndicatorTooltips(
        pane.width,
        inPane.map((card) => card.position)
      );
    inPane.forEach((card, index) => {
      card.position = positions[index]!;
    });
    for (const cluster of indicatorTooltipCollisionRows(positions)) {
      const first = inPane[cluster[0]!]!;
      first.groups = cluster.flatMap((index) => inPane[index]!.groups);
      first.horizontal = true;
      first.position = placeIndicatorTooltip(first.point, pane, {
        width: Math.max(0, pane.width - 8),
        height: 20
      });
      for (const index of cluster.slice(1)) cards.splice(cards.indexOf(inPane[index]!), 1);
    }
  }
  useEffect(() => {
    const host = root.current;
    if (!host || timestamp === null) return;
    let frame = 0;
    const position = () => {
      frame = 0;
      const placedInPane = new Map<
        string,
        { card: HTMLElement; position: ReturnType<typeof placeIndicatorTooltip> }[]
      >();
      for (const card of host.querySelectorAll<HTMLElement>("[data-indicator-tooltip-instance]")) {
        const pane = metrics.find((item) => item.key === card.dataset.indicatorTooltipPane),
          point = controller.chart?.indicatorPointToPixel?.(
            timestamp,
            card.dataset.indicatorTooltipInstance!,
            card.dataset.indicatorTooltipOutput!
          );
        if (
          !pane ||
          !point ||
          !Number.isFinite(point.x) ||
          !Number.isFinite(point.y) ||
          point.x < 0 ||
          point.x > pane.width
        ) {
          card.style.visibility = "hidden";
          continue;
        }
        const placed = placeIndicatorTooltip(
          point,
          pane,
          {
            width: card.offsetWidth,
            height: card.offsetHeight
          },
          placedInPane.get(pane.key)?.map((item) => item.position)
        );
        placedInPane.set(pane.key, [
          ...(placedInPane.get(pane.key) ?? []),
          { card, position: placed }
        ]);
      }
      for (const pane of metrics) {
        const entries = placedInPane.get(pane.key) ?? [],
          positions = separateIndicatorTooltips(
            pane.width,
            entries.map((item) => item.position)
          );
        entries.forEach(({ card }, index) =>
          Object.assign(card.style, {
            left: `${positions[index]!.left}px`,
            top: `${positions[index]!.top}px`,
            visibility: "visible"
          })
        );
      }
    };
    const schedule = () => {
      if (!frame)
        frame = window.requestAnimationFrame(() => {
          frame = 0;
          redrawProjection((revision) => revision + 1);
        });
    };
    position();
    drawingProjection?.addEventListener("change", schedule);
    return () => {
      window.cancelAnimationFrame(frame);
      drawingProjection?.removeEventListener("change", schedule);
    };
  }, [controller, drawingProjection, metrics, timestamp, p, scope, projectionRevision]);
  return (
    <div ref={root} className="indicator-crosshair-tooltip-host">
      {cards.map(({ pane, groups, position, horizontal, outputId }) => (
        <div
          key={`${pane.key}/${groups[0]!.id}`}
          className="indicator-crosshair-tooltip"
          role="tooltip"
          aria-label={
            english ? "Indicator values at crosshair" : "Значения индикаторов под перекрестием"
          }
          data-indicator-tooltip-pane={pane.key}
          data-indicator-tooltip-instance={groups[0]!.id}
          data-indicator-tooltip-output={outputId}
          data-horizontal={horizontal || undefined}
          data-merged={groups.length > 1 || undefined}
          tabIndex={horizontal ? 0 : undefined}
          style={{
            ...position,
            background: palette.background,
            color: palette.text,
            borderColor: palette.border
          }}
          onPointerEnter={(event) => {
            if (horizontal && timestamp !== null) {
              touchReading.current = event.pointerType === "touch";
              holdTimestamp({ timestamp, scope });
            }
          }}
          onPointerLeave={(event) => {
            if (event.pointerType !== "touch" && !touchReading.current) holdTimestamp(null);
          }}
          onFocus={() => horizontal && timestamp !== null && holdTimestamp({ timestamp, scope })}
          onBlur={() => {
            if (!touchReading.current) holdTimestamp(null);
          }}
          onPointerDown={(event) => {
            if (!horizontal) return;
            touchReading.current = event.pointerType === "touch";
            if (timestamp !== null) holdTimestamp({ timestamp, scope });
            event.stopPropagation();
          }}
          onKeyDown={(event) => {
            if (horizontal) {
              touchReading.current = false;
              event.stopPropagation();
            }
          }}
          onWheel={(event) => horizontal && event.stopPropagation()}
        >
          {groups.map((group) => (
            <span
              key={group.id}
              className="indicator-tooltip-group"
              data-indicator-tooltip-id={group.id}
            >
              {group.values.map((value) => (
                <span
                  key={value.outputId}
                  aria-label={`${group.title}, ${value.title}: ${value.text}`}
                  style={{ color: readableChartColor(value.color, palette.background, 4.5) }}
                  data-tooltip-value={value.outputId}
                >
                  {value.text}
                </span>
              ))}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}
