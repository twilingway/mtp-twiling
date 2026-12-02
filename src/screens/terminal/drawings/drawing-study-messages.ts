import { currentDisplayPreferences } from "../../../i18n/preferences.js";

const english = {
  "Источник цены": "Price source",
  Открытие: "Open",
  Максимум: "High",
  Минимум: "Low",
  Закрытие: "Close",
  "Верхнее отклонение": "Upper deviation",
  "Нижнее отклонение": "Lower deviation",
  "Средняя линия": "Median line",
  Количество: "Quantity",
  "Риск в денежных единицах": "Risk amount",
  "Стоимость пункта (вручную)": "Point value (manual)",
  "Размер лота": "Lot size",
  "Денежный расчёт доступен после ввода стоимости пункта. Валюта не определяется автоматически.":
    "Enter a point value to calculate amounts. Currency is not inferred.",
  "Автоматический расчёт": "Automatic calculation",
  "Не задано": "Not set",
  "Строк профиля": "Profile rows",
  "Область стоимости, %": "Value area, %",
  "Сторона профиля": "Profile side",
  Слева: "Left",
  Справа: "Right",
  "Ширина профиля, %": "Profile width, %",
  "Продолжить расчёт вправо": "Extend calculation right",
  "Объём профиля": "Profile volume",
  "Общий объём": "Total volume",
  "Вверх/вниз по направлению свечей": "Up/down by candle direction",
  "Дельта по направлению свечей": "Delta by candle direction",
  "Профиль приближённо распределяет OHLCV младших свечей по ценам. Направление свечи не означает покупки или продажи.":
    "The profile estimates volume at prices from lower-timeframe OHLCV. Candle direction does not represent buys or sells.",
  "Вид шаблона": "Pattern style",
  Бары: "Bars",
  Свечи: "Candles",
  Линия: "Line",
  "Зеркально по времени": "Mirror time",
  "Перевернуть по цене": "Flip price",
  "Средний размер свечи, тиков": "Average candle range, ticks",
  "Отклонение от маршрута, тиков": "Deviation from path, ticks",
  "Исторический масштаб": "Historical scale",
  "Исторический снимок сохраняется вместе с рисунком.":
    "The historical snapshot is saved with the drawing.",
  "Это сценарий на основе исторических свечей, а не будущие котировки.":
    "This is a scenario based on historical candles, not future market quotes.",
  "Степень волны": "Wave degree",
  "Показывать волну": "Show wave",
  "Жирные подписи": "Bold labels",
  "Курсивные подписи": "Italic labels",
  "Цвет заливки": "Fill color"
} as const;

export type DrawingStudyMessage = keyof typeof english;
export function studyText(value: string): string {
  return currentDisplayPreferences().locale === "en" && Object.hasOwn(english, value)
    ? english[value as DrawingStudyMessage]
    : value;
}
