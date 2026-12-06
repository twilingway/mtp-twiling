# TradingView ATR reference

Проверено 2026-12-06. Это справка для реализации, а не утверждение о готовности терминала.

## Происхождение проверки

- Chrome DevTools MCP не подключился: его профиль занят. Чужой браузер сохранён.
- Использован отдельный временный Playwright Chrome, headless, viewport 1440×1000, locale en-US,
  стандартный zoom. После исследования браузер закрыт.
- Обычный анонимный Supercharts потребовал регистрацию при добавлении ATR. Настройки реально открыты
  в официальном
  [TradingView embed](https://s.tradingview.com/widgetembed/?symbol=NASDAQ%3AAAPL&interval=D&theme=light&style=1&locale=en&studies=%5B%22STD%3BATR%22%5D):
  Indicators → Average true range → двойной клик по легенде ATR. Параметр `studies` в URL сам ATR не
  добавил; добавление выполнено через UI.
- Скриншоты сохранены и просмотрены отдельным визуальным агентом:
  `.browser-artifacts/atr-reference/`. Пользовательский профиль и вкладки не менялись.
- Полная авторизованная версия Supercharts и реальные платные интервалы не проверялись. Отличия
  embed явно отмечены ниже.

## Inputs: наблюдавшиеся поля и defaults

| Field                     | Default | Options / meaning                                                                                  |
| ------------------------- | ------- | -------------------------------------------------------------------------------------------------- |
| Length                    | 14      | Число баров выбранного расчётного интервала, целое положительное. Точный UI maximum не исследован. |
| Smoothing                 | RMA     | RMA, SMA, EMA, WMA                                                                                 |
| Calculation / Timeframe   | Chart   | Интервал расчёта, отдельно от фильтра видимости                                                    |
| Wait for timeframe closes | Checked | Ожидание закрытия расчётного HTF                                                                   |

Наблюдавшийся Timeframe menu: Chart; 1, 5, 10, 15, 30, 45 seconds; 1, 3, 5, 15, 30, 45 minutes; 1,
2, 3, 4 hours; 1 day; 1 week; 1, 3, 6, 12 months. Это список текущего чистого embed;
пользовательские интервалы могут менять его.

Для HTF checked выдаёт значение после закрытия HTF и оставляет пропуски между подтверждениями.
Unchecked заполняет историю последним значением, а realtime показывает развивающийся результат. При
расчёте на меньшем интервале относительно графика доступно только последнее intrabar значение для
каждого бара графика. Это поведение расчёта, а не простое скрытие линии.
[Официальное описание MTF](https://www.tradingview.com/support/solutions/43000591555-leveraging-multi-timeframe-analysis/).

## Style: наблюдавшиеся поля и defaults

| Field                                | Default | Details                                                                     |
| ------------------------------------ | ------- | --------------------------------------------------------------------------- |
| ATR                                  | Checked | Видимость plot                                                              |
| Color                                | #B71C1C | rgb(183,28,28); palette + Add custom color                                  |
| Opacity                              | 100%    | Ползунок и числовое поле                                                    |
| Thickness                            | 1       | 1, 2, 3, 4                                                                  |
| Line style                           | Solid   | Solid, dashed, dotted представлены пиктограммами                            |
| Plot type                            | Line    | 11 вариантов ниже                                                           |
| Price line                           | Off     | Отдельный switch над вариантами plot type; **disabled в проверенном embed** |
| Output values / Precision            | Default | Default, 0, 1, 2, 3, 4, 5, 6, 7, 8                                          |
| Labels on price scale                | Checked | Числовая метка ATR на шкале                                                 |
| Values in status line                | Checked | Значение plot в легенде/status line                                         |
| Input values / Inputs in status line | Checked | Аргументы 14 RMA рядом с ATR                                                |

Price line — горизонтальная линия текущего значения ATR; это отдельный параметр от метки шкалы.
Включение и вид этой линии в embed проверить нельзя из-за disabled control. Precision меняет
округление отображаемого значения; вычисление ATR не должно округляться.
[Официальная справка ATR](https://www.tradingview.com/support/solutions/43000501823-average-true-range-atr/).

### Точные названия 11 типов

| English UI              | Pine constant               | Семантика                                            |
| ----------------------- | --------------------------- | ---------------------------------------------------- |
| Line                    | plot.style_line             | Соединяет точки, включая промежутки na               |
| Line with breaks        | plot.style_linebr           | Не соединяет через na                                |
| Step line               | plot.style_stepline         | Ступени, переход по центру бара                      |
| Step line with breaks   | plot.style_steplinebr       | Ступени с разрывами                                  |
| Step line with diamonds | plot.style_stepline_diamond | Ступени, изменения отмечены ромбами                  |
| Histogram               | plot.style_histogram        | Столбики от baseline, ширина в px                    |
| Cross                   | plot.style_cross            | Отдельные крестики                                   |
| Area                    | plot.style_area             | Заливка до baseline                                  |
| Area with breaks        | plot.style_areabr           | Заливка с разрывами; baseline не расширяет autoscale |
| Columns                 | plot.style_columns          | Столбцы от baseline; thickness не управляет шириной  |
| Circles                 | plot.style_circles          | Отдельные кружки                                     |

Baseline по умолчанию 0. Histogram/Columns включают baseline в autoscale. Для Cross/Circles
thickness — относительный размер маркера; соединение появляется только при `join=true`. Обычная
линия, разрывы и пунктир — разные параметры.
[Plots](https://www.tradingview.com/pine-script-docs/visuals/plots/),
[Step diamonds](https://www.tradingview.com/pine-script-reference/v6/#const_plot.style_stepline_diamond),
[Step breaks](https://www.tradingview.com/pine-script-reference/v6/#const_plot.style_steplinebr).

## Visibility: live defaults

Все показанные группы включены; min/max включительны.

| Group   | Minimum  | Maximum          |
| ------- | -------- | ---------------- |
| Seconds | 1        | 59               |
| Minutes | 1        | 59               |
| Hours   | 1        | 24               |
| Days    | 1        | 366              |
| Weeks   | 1        | 52               |
| Months  | 1        | 12               |
| Ranges  | Checkbox | No numeric range |

Ticks в проверенном embed отсутствует. Нельзя считать это доказательством отсутствия Ticks в полном
Supercharts. Фильтр определяет интервалы графика, на которых индикатор виден; он не меняет Length
или Calculation Timeframe.
[Официальное описание видимости](https://www.tradingview.com/blog/en/customizable-indicator-visibility-25782/).

## Формула и начало ряда

Источник: browser-rendered
[Pine v6 reference](https://www.tradingview.com/pine-script-reference/v6/#fun_ta.atr), конкретные
разделы также сохранены в `.browser-artifacts/atr-reference/official-reference.json`.

`TR=max(H−L,abs(H−previousClose),abs(L−previousClose))`. ATR использует `ta.tr(true)`: если
previousClose отсутствует, TR=H−L.
[Built-ins](https://www.tradingview.com/pine-script-docs/language/built-ins/).

| Smoothing | Formula / seed                                           | First output on continuous valid TR |
| --------- | -------------------------------------------------------- | ----------------------------------- |
| RMA       | alpha=1/n; seed=SMA(n); next=alpha×TR+(1−alpha)×previous | Index n−1                           |
| SMA       | Mean of latest n TR                                      | Index n−1                           |
| EMA       | alpha=2/(n+1); seed=first TR; same recurrence            | Index 0                             |
| WMA       | Latest-to-oldest weights n…1; divide by n(n+1)/2         | Index n−1                           |

Начальные индексы — вывод из официальных seed/examples для непрерывных конечных исходных данных.
Reference отмечает игнорирование na; таблица не специфицирует все варианты повреждённого OHLC. До
готовности окна RMA/SMA/WMA результат отсутствует; его нельзя заменять нулём или средним
укороченного окна. История до видимого viewport участвует в рекуррентных методах; совпадение только
по видимым барам не гарантируется.
[RMA](https://www.tradingview.com/pine-script-reference/v6/#fun_ta.rma),
[EMA](https://www.tradingview.com/pine-script-reference/v6/#fun_ta.ema),
[SMA](https://www.tradingview.com/pine-script-reference/v6/#fun_ta.sma),
[WMA](https://www.tradingview.com/pine-script-reference/v6/#fun_ta.wma).

## Компактное управление индикатором

В легенде визуально подтверждены ATR, аргументы 14 RMA, текущее/выбранное значение и компактная
группа действий: Hide (eye), Settings, Remove (trash), More options. Двойной клик по названию
открывает настройки. Панель индикатора имеет отдельные кнопки перемещения вверх, удаления, изменения
высоты/сворачивания и maximization справа сверху; точная семантика каждой пиктограммы в этом
исследовании не проверялась. Полное More menu и перетаскивание порядка не проверены.

## Числовая сверка: BYBIT perpetual BTCUSDT

2026-12-06 отдельно проверен официальный embed с `BYBIT:BTCUSDT.P`, `1D`, ATR `14 RMA`. Выбран
полностью закрытый дневной бар **2026-12-05 00:00 UTC**: дата `05 Dec '26` и значение легенды
визуально подтверждены на `.browser-artifacts/atr-reference/bybit-closed-bar.png`.

| Witness                     | TradingView                           | Наш `calculations.ts::atr`, Bybit REST |
| --------------------------- | ------------------------------------- | -------------------------------------- |
| Open / High / Low / Close   | 45466.8 / 45900.0 / 40769.5 / 43056.8 | Те же значения                         |
| ATR, Precision Default      | 3929.3                                | 3929.3                                 |
| ATR, explicit Precision 2   | 3929.28                               | 3929.28                                |
| ATR before display rounding | Не извлекался                         | 3929.27700211459842                    |
| Difference after rounding   | —                                     | 0 при обеих точностях                  |

Использованы 1000 реальных дневных свечей
[Bybit linear BTCUSDT REST](https://api.bybit.com/v5/market/kline?category=linear&symbol=BTCUSDT&interval=D&limit=1000),
отсортированных по времени; наш исходный `atr` выполнен через отдельный esbuild bundle в ignored
artifacts, без общей сборки. Формат запроса и порядок полей проверены по
[официальной Bybit Kline документации](https://bybit-exchange.github.io/docs/v5/market/kline).

На BYBIT Default показывает **один** знак, тогда как на AAPL показывал два; это подтверждает
зависимость от точности инструмента, а не универсальный fixed2/fixed6. Explicit Precision 2 численно
подтверждена accessibility DOM; соответствующий PNG просмотрен, но захват попал в перерисовку
выбранной легенды, поэтому самостоятельным визуальным доказательством числа служит снимок Default.

Scalar witness и метаданные: `.browser-artifacts/atr-reference/bybit-numerical-witness.json`. Полный
REST response сохранён локально; массивы цен в основной чат не передавались. Свой временный Chrome
закрыт. Это точная сверка одного закрытого бара и реальных данных; она не доказывает совпадение всей
истории или причины любого другого пользовательского расхождения.

## Артефакты и пределы проверки

`manifest.json` перечисляет просмотренные PNG. `inputs.png`, `style.png`, `visibility.png`,
`plot-types.png`, `precision.png`, `smoothing.png`, `timeframe.png`, `color-thickness.png`,
`legend-actions.png`. Некоторые снимки сделаны во время анимации dropdown; текст значений
дополнительно проверен accessibility DOM. Timeframe screenshot показывает только верх длинного
списка, полный перечень подтверждён DOM.

Числовая сверка одного реального бара приведена выше; функции ATR на контролируемых синтетических
входах не исполнялись в TradingView. Console/network completeness не проверялась. Утверждение об
изоляции — организационное (отдельный агент и временный браузер); rollout payload counts и сетевые
байты не измерялись.
