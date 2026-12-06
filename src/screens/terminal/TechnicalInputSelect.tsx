import { PRICE_SOURCES } from "../../model/technical-indicators/definitions.js";
import { technicalInputKey, technicalInputOptions } from "./technical-input-options.js";
import { technicalChoiceLabel } from "../../i18n/messages-technical-settings.js";
import type {
  PriceSource,
  TechnicalIndicatorInstance
} from "../../model/technical-indicators/types.js";

type Input = TechnicalIndicatorInstance["input"];
export function renderTechnicalInputSelect({
  instances,
  receiverId,
  input,
  source,
  english,
  onChange
}: {
  instances: readonly TechnicalIndicatorInstance[];
  receiverId: string;
  input: Input;
  source: string;
  english: boolean;
  onChange: (input: Input, source?: PriceSource) => void;
}) {
  const options = technicalInputOptions(instances, receiverId);
  const value = input ? technicalInputKey(input) : source;
  const missing = input && !options.some((option) => option.key === value);
  return (
    <>
      <select
        value={value}
        onChange={(event) => {
          const option = options.find((item) => item.key === event.target.value);
          if (option) onChange(option.input);
          else {
            const price = PRICE_SOURCES.find((item) => item === event.target.value);
            if (price) onChange(undefined, price);
          }
        }}
      >
        <optgroup label={english ? "Market data" : "Рыночные данные"}>
          {PRICE_SOURCES.map((price) => (
            <option key={price} value={price}>
              {technicalChoiceLabel(price, english ? "en" : "ru")}
            </option>
          ))}
        </optgroup>
        <optgroup label={english ? "Indicator output" : "Выход индикатора"}>
          {missing && (
            <option value={value} disabled>
              {english ? "Unavailable source" : "Источник недоступен"}: {input.instanceId} ·{" "}
              {input.outputId}
            </option>
          )}
          {options.map((option) => (
            <option key={option.key} value={option.key}>
              {option.label}
            </option>
          ))}
        </optgroup>
      </select>
    </>
  );
}
