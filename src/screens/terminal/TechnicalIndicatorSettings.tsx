import { renderTechnicalOutputStyles } from "./TechnicalOutputStyles.js";
import type { TechnicalOutputStylePatch } from "./TechnicalOutputStyles.js";
import { renderTechnicalInputSelect } from "./TechnicalInputSelect.js";
import { TechnicalMtpStyles } from "./TechnicalMtpStyles.js";
import { acceptsIndicatorInput } from "../../model/technical-indicators/scalar-input.js";
import { validateIndicatorGraph } from "../../model/technical-indicators/input-graph.js";
import {
  renderTechnicalDisplaySettings,
  renderTechnicalVisibilitySettings
} from "./TechnicalDisplaySettings.js";
import { useRef, useState } from "react";
import { calculateAtrTimeframe } from "../../model/technical-indicators/atr-timeframe.js";
import { technicalCalculationContext } from "../../charts/technical-calculation-context.js";
import {
  technicalChoiceLabel,
  technicalParameterLabel
} from "../../i18n/messages-technical-settings.js";
import { useTerminal } from "./context.js";
import { CorrelationInstrumentSelect } from "./CorrelationInstrumentSelect.js";
import { MarketBreadthFilePicker } from "./MarketBreadthFilePicker.js";
import { useMarketBreadth } from "./MarketBreadthContext.js";
import { isMarketBreadthStudy } from "../../model/technical-indicators/catalog-expansion/market-breadth.js";
import { Modal } from "./Modal.js";
import { useIndicatorMenuAction } from "./useIndicatorMenuAction.js";
import {
  addTechnicalIndicatorOnOutput,
  updateTechnicalIndicator
} from "./technical-indicator-actions.js";
import {
  getTechnicalIndicatorDefinition,
  PRICE_SOURCES,
  technicalIndicatorDefinitions
} from "../../model/technical-indicators/definitions.js";
import { isTechnicalIndicatorInstance } from "../../model/technical-indicators/instances.js";
import {
  technicalCalculationUnavailableReason,
  calculationLimitMessage
} from "../../model/technical-indicators/channel-average-runtime.js";
import type {
  OutputStyle,
  TechnicalIndicatorInstance
} from "../../model/technical-indicators/types.js";
import {
  technicalIndicatorGroups,
  technicalPaneKey
} from "../../model/technical-indicator-layout.js";

export function TechnicalIndicatorSettings({ instance }: { instance: TechnicalIndicatorInstance }) {
  const { controller, state } = useTerminal();
  const breadth = useMarketBreadth();
  const breadthStudy = isMarketBreadthStudy(instance.definitionId);
  const initial = useRef({ state, session: controller.sessionKey(), instance }).current;
  const locale = state.preferences.locale ?? "ru";
  const english = locale === "en";
  const text = (ru: string, en: string) => (english ? en : ru);
  const definition = technicalIndicatorDefinitions.find(
    (item) => item.id === instance.definitionId
  )!;
  const [parameters, setParameters] = useState<Record<string, string | boolean>>(() =>
    Object.fromEntries(
      definition.parameters.map((parameter) => {
        const value =
          (instance.params as Record<string, string | number | boolean | undefined>)[
            parameter.key
          ] ?? parameter.defaultValue;
        return [parameter.key, typeof value === "boolean" ? value : String(value)];
      })
    )
  );
  const [pane, setPane] = useState(technicalPaneKey(instance.pane));
  const [input, setInput] = useState(instance.input);
  const [styles, setStyles] = useState<Record<string, OutputStyle> | undefined>(instance.styles);
  const [display, setDisplay] = useState(instance.display);
  const [visibility, setVisibility] = useState(instance.visibility);
  const [visibilityRanges, setVisibilityRanges] = useState(instance.visibilityRanges);
  const [tab, setTab] = useState("inputs");
  const atr = instance.definitionId === "atr";
  const [error, setError] = useState("");
  const draft = {
    ...instance,
    input,
    params: Object.fromEntries(
      definition.parameters.map((parameter) => [
        parameter.key,
        parameter.type === "integer" || parameter.type === "number"
          ? Number(parameters[parameter.key])
          : parameters[parameter.key]
      ])
    )
  };
  const limited =
    isTechnicalIndicatorInstance(draft) &&
    technicalCalculationUnavailableReason(draft, state.candles?.length ?? 0) ===
      "calculation-limit";
  const timeframeReason =
    isTechnicalIndicatorInstance(draft) && draft.definitionId === "atr"
      ? calculateAtrTimeframe(
          [],
          { ...draft.params, smoothing: draft.params.smoothing ?? "RMA" },
          technicalCalculationContext(
            state.preferences.timeframe,
            state.rows?.find((row) => row.uid === state.preferences.instrumentUid)
          )
        ).reason
      : undefined;
  const { pending, run } = useIndicatorMenuAction(controller);
  const groups = technicalIndicatorGroups(state.preferences.technicalIndicators ?? []);
  const ownPane = `pane:${instance.id}`;
  const availablePanes = [
    ...new Set([
      ownPane,
      ...groups.filter((group) => group.pane.kind === "pane").map((group) => group.key)
    ])
  ];
  const current =
    state.owner === initial.state.owner &&
    controller.sessionKey() === initial.session &&
    state.chartRevision === initial.state.chartRevision &&
    state.preferences.symbol === initial.state.preferences.symbol &&
    state.preferences.instrumentUid === initial.state.preferences.instrumentUid &&
    state.preferences.timeframe === initial.state.preferences.timeframe &&
    state.preferences.engine === initial.state.preferences.engine;
  const styleOutputs = [
    ...definition.outputs,
    ...(definition.priceRegionStyles ?? []),
    ...(definition.presentation?.referenceLevels ?? []).map((level) => ({
      id: level.id,
      title: level.title,
      color: level.color
    })),
    ...(definition.presentation?.fills ?? [])
      .filter((fill) => fill.extent === "pane")
      .map((fill) => ({ id: fill.id, title: "Background", color: fill.color }))
  ];
  const displayStyle = (id: string, stored: typeof styles): OutputStyle => ({
    color: styleOutputs.find((output) => output.id === id)!.color,
    width: 1,
    visible: true,
    opacity: definition.priceRegionStyles?.find((item) => item.id === id)?.opacity ?? 1,
    lineStyle: "solid",
    ...(definition.presentation?.referenceLevels?.some((level) => level.id === id)
      ? {
          opacity: definition.presentation.referenceLevels.find((level) => level.id === id)!
            .opacity,
          lineStyle: definition.presentation.referenceLevels.find((level) => level.id === id)!
            .lineStyle
        }
      : {}),
    ...(id === "background"
      ? { opacity: definition.presentation?.fills.find((fill) => fill.id === id)?.opacity ?? 1 }
      : {}),
    ...stored?.[id]
  });
  const styleMany = (ids: readonly string[], patch: TechnicalOutputStylePatch) =>
    setStyles((previous) => {
      const next = { ...previous };
      for (const id of ids) {
        const { priceLineColor, ...fields } = patch;
        const value = { ...displayStyle(id, previous), ...fields };
        if ("priceLineColor" in patch) {
          if (priceLineColor === undefined) delete value.priceLineColor;
          else value.priceLineColor = priceLineColor;
        }
        next[id] = value;
      }
      return next;
    });
  const style = (id: string, patch: TechnicalOutputStylePatch) => styleMany([id], patch);
  return (
    <Modal
      id="technical-indicator-settings"
      title={definition.title}
      onClose={() => controller.setDialog(null)}
    >
      <form
        className="technical-settings"
        onSubmit={(event) => {
          event.preventDefault();
          const candidate: unknown = {
            ...draft,
            pane: pane === "price" ? { kind: "overlay" } : { kind: "pane", id: pane.slice(5) },
            ...(styles === undefined ? {} : { styles }),
            ...(display === undefined ? {} : { display }),
            ...(visibility === undefined ? {} : { visibility }),
            ...(visibilityRanges === undefined ? {} : { visibilityRanges })
          };
          if (input === undefined) delete (candidate as { input?: unknown }).input;
          if (!current || !isTechnicalIndicatorInstance(candidate)) {
            setError(
              text(
                "Проверьте параметры. График или аккаунт мог измениться.",
                "Check parameters. The chart or account may have changed."
              )
            );
            return;
          }
          if (
            !validateIndicatorGraph(
              (state.preferences.technicalIndicators ?? []).map((item) =>
                item.id === instance.id ? candidate : item
              )
            )
          ) {
            setError(
              text(
                "Источник несовместим или создаёт цикл. Выберите другой выход индикатора.",
                "The source is incompatible or creates a cycle. Select another indicator output."
              )
            );
            return;
          }
          void run(async () => {
            await updateTechnicalIndicator(
              controller,
              instance.id,
              () => candidate,
              initial.instance
            );
            if (controller.getSnapshot().dialog === "technical-settings")
              controller.setDialog(null);
          });
        }}
      >
        {atr && (
          <div
            className="technical-settings-tabs"
            role="tablist"
            aria-label={text("Настройки ATR", "ATR settings")}
          >
            {[
              ["inputs", "Аргументы", "Inputs"],
              ["style", "Стиль", "Style"],
              ["visibility", "Видимость", "Visibility"]
            ].map(([id, ru, en]) => (
              <button
                type="button"
                role="tab"
                key={id}
                aria-selected={tab === id}
                onClick={() => setTab(id!)}
              >
                {text(ru!, en!)}
              </button>
            ))}
          </div>
        )}
        <div className="technical-settings-body">
          <fieldset hidden={atr && tab !== "inputs"} disabled={pending || !current}>
            <legend>{text(atr ? "Аргументы" : "Параметры", "Inputs")}</legend>
            {definition.parameters.map((parameter) => (
              <label
                key={parameter.key}
                className={
                  parameter.type === "boolean" ? "technical-flag" : "technical-setting-row"
                }
              >
                <span>
                  {parameter.key === "comparisonUid"
                    ? text("Инструмент для сравнения", "Comparison instrument")
                    : parameter.key === "smoothing"
                      ? text("Сглаживание", "Smoothing")
                      : atr && parameter.key === "timeframe"
                        ? text("Интервал расчёта", "Calculation timeframe")
                        : parameter.key === "waitForTimeframeCloses"
                          ? text("Ждать закрытия интервала", "Wait for timeframe closes")
                          : technicalParameterLabel(parameter.key, locale)}
                </span>
                {parameter.key === "comparisonUid" ? (
                  <CorrelationInstrumentSelect
                    value={String(parameters[parameter.key])}
                    onChange={(value) => setParameters({ ...parameters, [parameter.key]: value })}
                  />
                ) : parameter.type === "boolean" ? (
                  <input
                    type="checkbox"
                    checked={parameters[parameter.key] === true}
                    onChange={(event) =>
                      setParameters({ ...parameters, [parameter.key]: event.target.checked })
                    }
                  />
                ) : parameter.type === "source" && acceptsIndicatorInput(instance) ? (
                  renderTechnicalInputSelect({
                    instances: state.preferences.technicalIndicators ?? [],
                    receiverId: instance.id,
                    input,
                    source: String(parameters[parameter.key]),
                    english,
                    onChange: (nextInput, source) => {
                      setInput(nextInput);
                      if (source) setParameters({ ...parameters, [parameter.key]: source });
                    }
                  })
                ) : parameter.type === "source" || parameter.type === "choice" ? (
                  <select
                    value={String(parameters[parameter.key])}
                    onChange={(event) =>
                      setParameters({ ...parameters, [parameter.key]: event.target.value })
                    }
                  >
                    {(parameter.type === "source" ? PRICE_SOURCES : parameter.choices).map(
                      (source) => (
                        <option key={source} value={source}>
                          {atr && parameter.key === "timeframe" && source === "chart"
                            ? text("Как на графике", "Chart")
                            : technicalChoiceLabel(source, locale)}
                        </option>
                      )
                    )}
                  </select>
                ) : parameter.type === "text" ? (
                  <input
                    type={parameter.format ?? "text"}
                    maxLength={parameter.maxLength}
                    required={parameter.format === "time"}
                    value={String(parameters[parameter.key])}
                    onChange={(event) =>
                      setParameters({ ...parameters, [parameter.key]: event.target.value })
                    }
                  />
                ) : (
                  <input
                    type="number"
                    required
                    min={parameter.min}
                    max={parameter.max}
                    step={parameter.type === "integer" ? 1 : "any"}
                    value={String(parameters[parameter.key])}
                    onChange={(event) =>
                      setParameters({ ...parameters, [parameter.key]: event.target.value })
                    }
                  />
                )}
              </label>
            ))}
            {!definition.priceRegionStyles && (
              <label>
                <span>{text("Расположение", "Location")}</span>
                <select value={pane} onChange={(event) => setPane(event.target.value)}>
                  <option value="price">{text("На графике цены", "On the price chart")}</option>
                  {availablePanes.map((key, index) => (
                    <option key={key} value={key}>
                      {key === ownPane
                        ? text("Своя отдельная панель", "Own separate pane")
                        : `${text("Панель", "Pane")} ${index + 1}: ${groups
                            .find((group) => group.key === key)
                            ?.instances.map((item) => {
                              const entry = getTechnicalIndicatorDefinition(item.definitionId);
                              return entry?.status === "computed"
                                ? entry.shortTitle
                                : item.definitionId;
                            })
                            .join(", ")}`}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </fieldset>
          {atr && tab === "inputs" && (
            <button
              type="button"
              className="technical-add-on-output"
              disabled={pending || !current}
              onClick={() => {
                void run(async () => {
                  await addTechnicalIndicatorOnOutput(controller, "mtp", instance.id, "value");
                  controller.setDialog(null);
                });
              }}
            >
              {text("Добавить MTP по выходу ATR", "Add MTP using ATR output")}
            </button>
          )}
          {breadthStudy && breadth && (
            <fieldset disabled={pending || !current}>
              <legend>{text("Рынок для сравнения", "Comparison market")}</legend>
              <MarketBreadthFilePicker
                english={english}
                data={breadth.input?.data ?? null}
                onChange={breadth.setData}
              />
              {breadth.input && (
                <label>
                  {text("Дата дневной свечи", "Daily candle date")}
                  <select
                    value={breadth.input.dateBasis}
                    onChange={(event) =>
                      breadth.setDateBasis(
                        event.target.value === "exchange-local" ? "exchange-local" : "utc-date"
                      )
                    }
                  >
                    <option value="utc-date">{text("Дата UTC", "UTC date")}</option>
                    <option value="exchange-local">{text("Дата биржи", "Exchange date")}</option>
                  </select>
                </label>
              )}
            </fieldset>
          )}
          {instance.definitionId === "lsma" && (
            <p>
              {text(
                "Минимальный период LSMA здесь — 2. Результат при периоде 1 не подтверждён.",
                "LSMA has a local minimum period of 2. The period 1 result is unverified."
              )}
            </p>
          )}
          {limited && <p role="status">{calculationLimitMessage(english)}</p>}
          {timeframeReason && (
            <p role="status">
              {english
                ? "This calculation timeframe requires complete source candles and confirmed exchange sessions; it is unavailable for this chart."
                : timeframeReason}
            </p>
          )}
          <fieldset hidden={atr && tab !== "style"} disabled={pending || !current}>
            <legend>{text("Стиль", "Style")}</legend>
            {instance.definitionId === "mtp" ? (
              <TechnicalMtpStyles
                definition={definition}
                preset={parameters.preset as typeof instance.params.preset}
                english={english}
                displayStyle={(id) => displayStyle(id, styles)}
                styleMany={styleMany}
              />
            ) : (
              renderTechnicalOutputStyles({
                definition,
                english,
                styleOutputs,
                displayStyle: (id) => displayStyle(id, styles),
                style,
                disabled: pending || !current
              })
            )}
            {renderTechnicalDisplaySettings({
              english,
              display,
              onChange: setDisplay,
              crosshairOnly: !atr
            })}
          </fieldset>
          {atr && (
            <fieldset hidden={tab !== "visibility"} disabled={pending || !current}>
              <legend>{text("Видимость", "Visibility")}</legend>
              {renderTechnicalVisibilitySettings({
                english,
                visibility,
                onChange: setVisibility,
                ranges: visibilityRanges,
                onRangesChange: setVisibilityRanges
              })}
            </fieldset>
          )}
          {error && <p role="alert">{error}</p>}
          {!current && (
            <p role="alert">
              {text(
                "График изменился. Откройте настройки заново.",
                "The chart changed. Reopen settings."
              )}
            </p>
          )}
          {definition.attribution && (
            <p>
              <a href={definition.attribution.url} target="_blank" rel="noreferrer">
                {definition.attribution.line}
              </a>
            </p>
          )}
        </div>
        <footer>
          <button type="button" onClick={() => controller.setDialog(null)}>
            {text("Отмена", "Cancel")}
          </button>
          <button className="primary-button" disabled={pending || !current}>
            {text("Сохранить", "Save")}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
