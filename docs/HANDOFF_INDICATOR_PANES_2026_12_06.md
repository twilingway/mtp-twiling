# Задача для новой сессии: индикаторы, рисование и мобильный интерфейс

Продолжи работу в `D:\MySource\ReactJS\tradingview-personal`. Сначала прочитай этот файл и
`AGENTS.md`. Пользователь явно запросил передачу в новую сессию; предыдущая работа остановлена. Не
начинать исследование и готовое сворачивание заново. Отвечать коротко по-русски.

## Порядок работы

1. Довести уже слитое сворачивание значений индикаторов 0.3.65 до проверенной публикации.
2. Реализовать наложение совместимых индикаторов на числовой выход другого индикатора, прежде всего
   MTP на ATR. Источник расчёта и размещение в одной панели — разные настройки.
3. Сделать рисование доступным в панелях индикаторов в обоих движках, с правильной шкалой,
   выделением, редактированием, сохранением и мобильными жестами.
4. Добавить отдельный цвет линии цены индикатора в настройках стиля, с сохранением в профиле.
5. Исправить окно инструментов/котировок на телефоне в горизонтальной ориентации: расширенная
   карточка инструмента сейчас вытесняет список и график. Нужен компактный сворачиваемый вид.

Независимые части можно выполнять параллельно по правилам проекта, с конкретным владением файлами.
Координатор один управляет сборками, стендом 5210 и публикацией. Не бросать текущую задачу при
следующих сообщениях пользователя.

## Что уже готово: сворачивание 0.3.65

- PR48 слит: https://github.com/twilingway/mtp-twiling/pull/48 .
- Точный main: `61661a6cd9e85603d9d1b46ba470ac117fbdd768`.
- Подготовленный feature commit: `3b486515ba45ff5e1cdb4119b4e54c13793252a4`.
- Их дерево одинаково: `e607ae263101d121950bec4dbbd3193fdb06399d`.
- Версия `0.3.65`, build `976e50ef7a33f6f9`, allowlist 130 файлов.
- Заголовок группы в окне данных сворачивает/разворачивает значения; стрелка, клавиатура и тач
  поддержаны. Глаз отдельно меняет видимость индикатора. Перекрестие/котировки не раскрывают группу.
  У скрытого индикатора раскрытие недоступно. После размонтирования окна состояние сворачивания
  сбрасывается: отдельного сохранения этого UI-состояния в профиле не добавляли.
- Изменены только `DataWindow.tsx`, `public/data-window.css`, соответствующий существующий тест,
  сценарий `openspec/specs/indicator-data-window/spec.md` и версия в `package.json`.
- `pnpm check`: 3716 passed, 0 failed, 4 optional skipped. `spec:validate`: 160 passed.
- Независимое ревью кода и адаптированных release helpers пройдено.
- PR CI127, run `47679754699` — SUCCESS.
- Exact-main CI128, run `47687122528`, последний раз ещё IN_PROGRESS. ОБЯЗАТЕЛЬНО проверить заново.

### Публикация и таймер: важное текущее состояние

При последней проверке оба сайта ещё обслуживали **0.3.64**:

- SHA `7c2330632be1d90efecbdfef0aba4b2bcb9d2e91`, build `f5da27ac7dbd218d`.
- `https://mtp.twiling.ru/` — VDS, `/srv/mtp/current`.
- `https://mtp-test.twiling.ru/` — Mac mini, `/Users/twilingmini/mtp-test-runtime/site/current`.

Для контролируемой публикации временно удерживался только собственный `mtp-deploy.timer`. **Перед
передачей он восстановлен и проверен ACTIVE. Невыполненной обязанности восстановить его нет.**
Durable marker `manual-hold-45dc2658-a2bc-4826-a956-97a1dec89d48.json` переведён в `restored`,
`state.json` содержит `held=false`, `mustRestore=false` и доказательство восстановления. Последний
запуск `mtp-deploy.service` после восстановления имел состояние `failed`; причина в этой сессии не
подтверждена. Сайты при этом оставались доступны на 0.3.64. Проверить журнал именно этого сервиса,
не перезапускать соседние сервисы и не скрывать ошибку через reset-failed.

После зелёного main CI обычный таймер **может сам опубликовать production 0.3.65**. Поэтому нельзя
слепо запускать прежние команды с ожиданием current=0.3.64. Сначала заново проверить оба current,
main/CI и реальные публичные version/deployment/hash. Не откатывать опубликованный сайт ради теста.

Release tooling: `.browser-artifacts/collapse-data-values-0365-release/`:

- `README.md`, `manifest.json`, `release-pin.json`, `state.json` — точные привязки и состояние.
- `prepared-build.json` — чистая сборка и проверенное сохранение публичной OAuth-конфигурации.
- `worktree/` — чистый feature commit с тем же деревом, `node_modules` junction на основной проект.
- `inspect-targets.mjs before|after` — чтение обоих серверов.
- `package-exact-main.mjs MAIN_SHA` — требует свежий успешный exact-main CI и совпадение дерева.
- `stage-release.mjs test|production MAIN_SHA` — staging без смены current.
- `activate-staged.mjs test|production MAIN_SHA CI_RUN` — guards ожидаемого предыдущего SHA.
- `verify-public-release.mjs test|production MAIN_SHA` — все assets, hash/MIME/CSP/strict TLS.
- `hold-production-owned.mjs`, `close-owned-hold.mjs` — использовать только для нового доказанного
  собственного удержания, если оно реально нужно; старое удержание уже закрыто для передачи.
- `restore-held-for-handoff.mjs` уже ВЫПОЛНЕН; повторно без причины не запускать.
- `handoff-timer-restored.json`, `targets-after.json` — последние фактические доказательства.

18 скопированных helpers отличаются от предыдущих 0.3.64 только версией и previous SHA; 20 модулей
прошли синтаксис, 47 mock-сценариев — PASS. Новые package/stage/activation/public proofs для 0.3.65
ещё не получены. Не копировать в них результаты прошлого релиза. При ещё не обновлённых сайтах:
дождаться exact-main CI, упаковка → test → публичная проверка/ визуальный smoke → production →
публичная проверка. Если production уже обновился автоматически, проверить его и отдельно привести
test к тому же точному main.

## Честные границы браузерной проверки 0.3.65

Артефакты: `.browser-artifacts/collapse-data-values-0365/`.

- Первый агент проверил реальные Bybit BTCUSDT, 151 значение MTP, ATR/SMI, мышь/Space/Enter,
  касания, независимость групп/глаза, перекрестие и реальные обновления котировок. Оба движка;
  desktop 1440×1000 и мобильная эмуляция 390×844, 320×568. Это НЕ физический телефон.
- `local-checkpoint.json`, `exact-smoke.json` — результаты; старые exact-1440/320 screenshots с
  заполненными реальными данными просмотрены внутри изолированного визуального агента.
- Последний агент сохранил `finish-handoff-report.json` и `finish-local.json`. Его НОВЫЕ снимки
  desktop сделаны слишком рано, до загрузки истории: график пустой/значения прочерками. Поэтому
  свежий окончательный визуальный PASS по загруженным данным заявлять нельзя. Нужно ждать реальные
  свечи и числовые значения, а не только наличие элементов `dd`.
- Было создано два controlled PWA baseline на 0.3.64: BTCUSDT Bybit linear / Д / KLine / ATR21 RMA,
  MTP160 и MTP440. Но **обновление 64→65 и сохранение настроек после него не проверены**.
- По просьбе о передаче все собственные browser contexts закрыты, baseline не оставлен живым. Не
  имитировать наличие сохранившейся сессии. Если старой публичной версии уже нет, не откатывать
  production; отдельно организовать честную локальную проверку обновления и указать её границы.
- Root static server PTY74577 остановлен. Dev/PTYS27234,76343 уже не действуют. Агент закрыл свои
  DevTools pages2/3/5 и Playwright runners/потомков; `finish-handoff-report.json` содержит cleanup.
  Начальная about:blank страница DevTools оставлена; пользовательский Chrome сохранён.

## Ветка следующих изменений: реализация ещё НЕ начата

- Worktree: `.browser-artifacts/indicator-pane-work-0366`.
- Ветка: `feat/indicator-pane-tools`, основана на main `61661a6...`.
- Есть только новый untracked `openspec/changes/indicator-pane-tools/.openspec.yaml`.
- Proposal/design/delta specs/tasks НЕ написаны. Сначала получить инструкции артефактов через
  `pnpm spec instructions ... --change indicator-pane-tools`, оформить OpenSpec и зафиксировать
  контракты. Версию 0.3.66 ещё не выставляли. Production-кода по новым пунктам нет.

### Индикатор как источник другого индикатора

Подтверждённое исследование:

- MTP от ATR математически корректен: каждая линия — SMA от ряда ATR. Простое перемещение ценового
  MTP в панель ATR оставляет расчёт от цены, поэтому так делать нельзя.
- `model/technical-indicators/types.ts:157`: PriceSource только OHLC/volume; `params.source` не
  умеет ссылаться на выход другого экземпляра. `TechnicalIndicatorSettings.tsx` даёт статический
  список источников, выбор `pane` независим.
- `charts/technical-render-data.ts:170–215` считает каждый экземпляр от исходных bars; DAG и
  зависимых cache keys нет. `model/mtp.ts:71–87`: legacy MTP — отдельная SMA(close) модель с общими
  prefix/worker, не TechnicalIndicatorInstance. Не переключать общий MTP(close) на ATR глобально.
- Нужны явные ссылки на instanceId/outputId, проверка совместимости принимающей формулы и DAG,
  расчёт до применения стиля/offset/округления, инвалидирование при изменении источника.
- Не создавать искусственные OHLC из ряда индикатора. Числовой источник подходит SMA/EMA/WMA,
  DEMA/TEMA/HMA/SMMA, RSI/MACD/Bollinger/%B/Bandwidth/Momentum/ROC/CCI/CMO, LSMA/StochRSI/KAMA,
  Envelope/PMO/PPO/Linear Regression Channel/Ulcer/Pring K/RCI без VWMA. VWMA/VWAP требуют ещё
  настоящего volume. ATR/Stochastic/ADX и другие OHLC-формулы нельзя автоматически превращать в
  принимающие один числовой ряд. При этом ВЫХОД ATR/ADX может быть источником SMA/MTP.
- Для многолинейного источника выбирать конкретный выход, для нескольких ATR — конкретный ID.
- Циклы/самоссылки отклонять до записи и при импорте/Drive. Исчезнувший источник не заменять close;
  скрытие источника не прерывает расчёт. Warmup/missing timestamp остаются null, без будущих данных.
  ATR14 RMA → SMA4 появляется на 17-й свече, SMA640 — на 653-й при непрерывных исходных данных.
- Новому MTP-экземпляру нужен независимый источник и производительная отрисовка большого числа MA;
  не ухудшить старый специализированный raster path созданием сотен лишних native series.

Официальные источники TradingView:

- https://www.tradingview.com/support/solutions/43000474048-how-to-apply-an-indicator-or-strategy-to-another-indicator/
- https://www.tradingview.com/pine-script-docs/concepts/inputs/#source-input
- https://www.tradingview.com/pine-script-docs/faq/indicators/#how-can-i-use-the-output-from-one-script-as-input-to-another

### Рисование в панелях индикаторов

- DrawingBase/Point в `model/types.ts` не имеют привязки к шкале/индикатору. Сейчас всё связано с
  main price pane: `ChartSurface.tsx`, `drawing-inverse-projection.ts`, `chart-drawing-hit.ts`;
  `lightweight.ts` drawing primitive прикреплён только к main series; `kline.ts` и
  `kline-drawing-indicators.ts` используют candle_pane.
- Нужна необязательная стабильная привязка В DrawingBase (не в каждом anchor), отсутствие которой
  означает прежнюю main price scale. Имя поля ещё НЕ утверждено. Не назвать его `owner`: Drive
  sanitizer запрещает owner на любой глубине. Нужны indicator instance и источник шкалы, не native
  индекс панели. Legacy volume в LW — overlay со scale volume, в KLine — отдельная volume_pane.
- Runtime resolver должен давать pane bounds/top, прямую/обратную проекцию произвольного значения,
  precision/minMove и область clipping. `indicatorPointToPixel()` только существующего sample
  недостаточен. Существующий `plotSize()` глобально не менять: им пользуется ценовая навигация.
- Фиксировать шкалу на первом pointer-down до завершения жеста. При удалении/перемещении источника
  безопасно отменять незавершённый жест. Рисунок следует индикатору при move/merge/reorder.
- Учесть `chart-drawing-drag/selection/touch`, `drawing-editing`, `controller-editing`,
  `AnnotationInlineEditor`, `DrawingCoordinatesFields`, `DrawingAxisLabels`, repaint при Y-scale
  подпанели (`kline-front-projection.ts`), front/back paint и hit-test по отдельным панелям.
- Magnet и биржевой шаг цены сейчас main-only: не притягивать RSI/MACD к OHLC и не округлять их
  шагом цены инструмента. Ручная геометрия может использовать любой числовой домен; инструменты
  вроде volume profile, barsPattern, anchored VWAP требуют явной совместимости с реальными OHLCV.
- Сохранение: `backup-format.ts`, clipboard strict whitelist `drawing-editing.ts:169–219`,
  `services/drive/backup.ts:156–167`, reader guards/roundtrip должны знать новую привязку. Старая
  версия приложения должна безопасно отказаться от непонятных данных, не затереть их.
- Drawings общие по owner/symbol, а наборы индикаторов могут различаться между workspace slots.
  Неизвестный instanceId сохраняется как недоступная привязка, не переносится молча на main price.
- ВАЖНО: принятая spec `indicator-widget-management`, Scenario «Удаление одной панели», требует
  сохранить рисунки при удалении панели. Поэтому не копировать TV каскадное удаление автоматически.
  Сохранять orphan и обеспечивать понятное состояние в дереве объектов.

TV документирует ownerStudyId, следование рисунка индикатору и собственное каскадное удаление:
https://www.tradingview.com/charting-library-docs/latest/ui_elements/drawings/drawings-api/ . Живая
проверка TradingView гостевым профилем остановилась на требовании бесплатного аккаунта при
добавлении ATR. Поэтому поведение ATR-панели там проверено ПО ДОКУМЕНТАЦИИ, не визуально. Снимки:
`.browser-artifacts/tv-indicator-panes-reference-2026-12-06/`; полного report нет.

### Отдельный цвет линии цены

- Предложенный контракт: `OutputStyle.priceLineColor?: string` (#RRGGBB), отсутствие сохраняет
  прежнее поведение; UI-сброс «Как у индикатора». Независим от основного цвета графика индикатора.
- Точки: `types.ts`, строгая валидация `instances.ts:36`, `presentation.ts:172`,
  `technical-render-data.ts:287–295`, `TechnicalOutputStyles.tsx:124` (сейчас priceLine UI у ATR),
  draft/save в `TechnicalIndicatorSettings.tsx`; Drive allowlists `backup.ts:129`,
  `reader-guard.ts:95–106`.
- LW: `lightweight-technical-options.ts:51–55`, обновление через applyOptions. Native priceLineColor
  также красит фон last-value axis label; сброс должен явно передать `""`, иначе старый цвет
  остаётся. KLine: горизонталь `kline-technical-geometry.ts:327–338`, метка отдельно в
  `kline-technical-labels.ts:86`. Выбрать согласованный контракт, не оставить движки разными; строго
  независимая горизонталь в LW потребует отдельной price line/paint логики.
- Проверить старый профиль, save/cancel/reset, reload и JSON/Drive roundtrip, opacity, оба движка.

### Телефон, горизонтальная ориентация

Пользователь прислал экран около 1280×570: справа список котировок с поиском/шапкой и большая
карточка BTCUSDT под ним. Список почти не остаётся видимым. Исследование/реализация НЕ начаты. Нужны
сворачиваемая компактная карточка, доступное раскрытие/закрытие и разумные размеры списка. Проверять
ширину И высоту/тач-режим: телефон landscape может оказаться шире desktop breakpoint. Проверить
минимум 667×375, 844×390 и близкий к пользовательскому размер, также portrait/desktop; достаточную
площадь касаний, независимый scroll, экранную клавиатуру поиска и поворот экрана. Баннер ошибки
Яндекс Диска виден на скриншоте, но отдельного исправления синхронизации не запрошено.

## Повторные запросы MCP-разрешений

Пользователь раздражён повторными запросами. AGENTS уже разрешает DevTools и резервный Playwright;
не задавать собственные повторные вопросы. Однако системные approvals обходить нельзя.

Кнопка «Всегда разрешать» НЕ устранила запросы в текущей сессии. Проверено:
`C:\Users\AlekseiHome\.codex\config.toml` уже содержит `approval_mode = "approve"` для
chrome_devtools.tools.take_screenshot, new_page, take_snapshot, evaluate_script, fill, resize_page.
Проектный `.codex/config.toml` содержит только настройки agents, не override MCP. Значит сохранение
настройки произошло; точная причина игнорирования текущей сессией НЕ установлена. Не обещать, что
очередное нажатие решит проблему, и не отключать глобальную песочницу/все approvals. В новой сессии
проверить, подхватились ли настройки; при необходимости отдельно перезапустить MCP через настройки
клиента. Документация: https://learn.chatgpt.com/docs/extend/mcp . Глобальная конфигурация нами не
менялась. Вызовы с require_escalated использовать только когда действительно нужны ограничениям
среды; обычные чтения/доступные действия выполнять без эскалации.

## Что сохранять и как завершать

- Два пользовательских dirty файла в основном worktree: `.vscode/settings.json`,
  `docs/DEV_TASK_QUEUE.md`. НЕ добавлять в commit/не откатывать. Этой передачей добавлен отдельный
  untracked `docs/HANDOFF_INDICATOR_PANES_2026_12_06.md`; это документ пользователя, не production
  fix.
- Ключи/токены/браузерные артефакты не печатать и не коммитить. Не копировать целиком IndexedDB
  через JSON: это ломает binary history; не выводить samples с возможными приватными полями. Для
  baseline использовать обычный UI в собственном тестовом профиле.
- Для визуальных проверок — свежий агент без истории по isolated-ui-review; родителю только
  текст/пути. DevTools MCP по умолчанию, Playwright отдельным профилем при недоступности DevTools.
- Старые агенты не считать живыми; их PTYS не считать действующими без проверки. Не трогать
  пользовательский Chrome, соседние процессы/проекты и piano5190. Терминал — только свой 5210.
- pnpm.cmd; строгая TS/чистая математика, production-модули до 500 строк или обоснование. Без any,
  ts-nocheck, fake quotes/OHLC. Обязательные pnpm check, spec:validate, подходящий browser smoke,
  независимое ревью. Сначала OpenSpec-контракты для новых функциональных изменений.
- Публикация ранее авторизована: отдельная ветка/PR/зелёный exact-main CI, тестовый сайт и
  production, сохранение данных/настроек. Если вновь удерживаешь свой таймер, восстанови и докажи до
  завершения.
- Финально различать «написано», «проверено», «слито», «опубликовано». Сейчас 0.3.65 СЛИТА, но
  подтверждённая публикация/обновление PWA не завершены; новые функции только исследованы.
