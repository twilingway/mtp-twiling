# Design

## Context

См. proposal.md. Основной session не запускает REST при возврате видимости и не обрабатывает
bank-reconnect. Полный reload меняет lifecycle/feed; для догрузки уже существует неселектирующий
`MarketClient.loadCandles`.

## Goals / Non-Goals

Восстанавливать подтверждённый хвост всех окон без смены live leases или камеры. Сохранять
существующее чтение истории по умолчанию. Схема IndexedDB и обновление оболочки PWA не меняются;
фоновые таймеры Android не считаются надёжными часами.

## Decisions

### Сверка отдельна от полной загрузки

Новый coordinator на экземпляр MarketClient группирует immutable target по
`owner + uid + effective Timeframe`. Timeframe здесь фактически передаётся в запрос и возвращается в
результате. Общий transport-интервал не объединяет разные серии. Существующий ограничитель
параллельной истории сохраняется.

`HistoryTailTarget` содержит client/owner/uid/symbol/timeframe/providerRef и callbacks `current`,
`ready`, `readCandles`, `rangeFloor(now)`, `replaceCandles`. `registerHistoryTailTarget` возвращает
`historySettled(range, covered)`, `beforeLive(bar)`, `dispose`. Регистрация заменяется при смене
scope. Callbacks меняют только ряд свечей. Один target не отменяет запрос другого окна.

`invalidateHistoryTailTargets(client, scope?)` перед очисткой меняет поколение затронутых
регистраций и запрещает позднюю запись в UI. Существующие pause/abort/flush границы провайдеров
сохраняются и защищают кеш от записи старого ответа после purge.

Полный `loadHistory(true)` отклонён: он сбрасывает history lifecycle либо feed.

### Граница не зависит от новой live-свечи

Регистрация хранит последнее подтверждение REST, снимок до background и самый ранний
неподтверждённый anchor скачка WS. `beforeLive` вызывается до append. Новая WS-свеча не продвигает
подтверждённую REST-границу. Чистый range planner получает явные now/anchor/timeframe/floor,
перекрывает два интервала и ограничивает глубину истории. Календарные интервалы используют
существующую календарную арифметику.

Во время REST регистрация буферизует новые WS. Итоговый merge использует текущий ряд, REST и затем
liveSinceRequest; перед записью повторно проверяется scope/generation. Применение не меняет loading,
cursor старой истории, view или chartRevision.

### Подтверждение приходит от провайдера

Опция `revalidateRange?: true` заставляет повторно запросить только заданный хвост, обходя coverage
и recent shortcut. Обычные запросы используют прежний кеш. После успешного online REST банковский и
публичный результаты устанавливают `requestedRangeCovered: true`, включая допустимый пустой
диапазон. Cache-only, неавторизованный и частично неудачный результат не подтверждают диапазон.

`requests > 0` и количество свечей не являются доказательством полноты. Для обычного online-чтения
сохраняется прежняя семантика валидного, ранее подтверждённого coverage; требование полностью
свежего REST относится к revalidateRange.

### Lifecycle имеет одного владельца

TerminalSession устанавливает один комплект document/window listeners для visibilitychange,
pagehide/pageshow, freeze/resume, focus и online. Одна серия событий объединяется с обоими reconnect
типами. Hidden сохраняет anchor, но не запрещает ограниченную фоновую догрузку при работающем
JavaScript. Только freeze/pagehide приостанавливают повторы до resume/pageshow. Online и
transport/live-gap события работают также при hidden. Начальная загрузка заканчивается без отмены.
При ошибке anchor сохраняется; bounded backoff действует и у свёрнутого работающего приложения.
Dispose снимает listeners/targets и запрещает позднее применение результата.

`backgroundHistoryTailTargets(client)` сохраняет снимок без заморозки coordinator;
`suspendHistoryTailTargets(client)` используется для явной freeze/pagehide. Lifecycle callback
получает отдельный background-сигнал. Это сохраняет прежнюю семантику suspend в тестах.

### Восстановление транспорта без смены подписок

`MarketClient.wakeTransports()` передаёт wake существующим bank/public transports при online,
resume/pageshow/focus/возврате visibility. Здоровый OPEN с недавним валидным frame/pong и
действующие connect/retry deadlines остаются без изменений. Просроченный socket изолируется от
нового поколения до reconnect; CONNECTING/CLOSING не ждут бесконечного callback. После быстрых
попыток public transports планируют редкий backoff, работающий и hidden. Bank auth4016 и rate4008
deadline не обходятся. Wake не вызывает start/select/setSubscriptions и не пересоздаёт live leases.

### Владение реализацией

- Provider worker: опции/results и банковский/публичный loader, отдельные регрессии.
- Transport worker: bank/Bybit/OKX wake, bounded slow retry и прокладка MarketClient.
- Core worker: range, lifecycle, coordinator, основной controller bridge и его тесты.
- Panel worker: workspace panel/feed и panel-тесты после фиксации registration API.
- Координатор: OpenSpec/version, все запуски тестов/сборок и публикация.

## Risks / Trade-offs

- Лишние REST после burst событий → singleflight и подтверждённая граница серии.
- Поздний ответ после import/clear → immutable scope, current/generation guard.
- WS опережает REST → buffer с приоритетом обновлений, пришедших во время запроса.
- Торговые паузы → успешный пустой ответ завершает сверку без выдуманных свечей.
- Android не доставил одно событие → несколько независимых lifecycle сигналов, подтверждённая
  REST-граница и сохранение anchor до обработки WS.
- Реальное двухчасовое приостановление не эмулируется одним resize → отдельные детерминированные
  lifecycle/provider тесты и честные границы browser evidence.

## Migration Plan

Изменения живут в памяти клиента и используют существующие локальные свечи/coverage. Версия 0.3.68
публикуется после завершения 0.3.67: PR/CI/main, test smoke, production smoke и восстановление
собственного таймера. Откат статической оболочки сохраняет совместимость данных. Готовая
изолированная worktree используется повторно для сборки и удаляется после публикации с архивом
ignored результатов; чужие копии сохраняются.
