# Tasks

## 1. Доказательства и фиксация контракта

- [x] 1.1 Evidence: завершить построчную таблицу 85 инструментов с ролями, действиями, условиями,
      URL/SHA256 и отдельными статусами source/visual; проверка: ровно 85 уникальных tool IDs и
      отсутствие чисел, выведенных только из pointsCount.
- [x] 1.2 Evidence: проверить перенесённые условные и вычисляемые контракты text, regressionTrend,
      anchoredVwap, fixedRangeVolumeProfile и anchoredVolumeProfile; проверка: таблица связывает
      реальные pane/common-mapper доказательства с ценами из данных и отделяет selection markers.
- [x] 1.3 Координатор/Core: зафиксировать typed targets, control ID, layout/solver inputs, no-op и
      axis-target контракт из design; проверка: независимое ревью и назначенные владельцы общих
      файлов до изменения потребителей.
- [x] 1.4 Geometry/Evidence: зафиксировать Disjoint source formulas и выбранный контракт: missing
      marker=legacy parallel, new opposed после template, shared log projected construction;
      проверка: reference содержит линейные A/B/C/D формулы, несовпадение source data/screen на log
      и утверждённый план совместимости без TV-log claim. Реализация и тесты относятся к 3.5.

## 2. Общая чистая модель

- [x] 2.1 Core: добавить types/layout/dispatch в новых model-модулях с отдельными body, anchor,
      derived и annotation targets и control `id/target/pixel/shape/cursor/axisPoint?`; проверка:
      тесты семантического dispatch, стабильных ID и разных controls с общей целью, отсутствия
      React/DOM/ChartAdapter imports и неизменности geometry.points. Контракт готов к реализации.
- [x] 2.2 Core: выделить общую временную область и конструкцию канала для contour/controls/solver;
      проверка: тесты на разрывах торгов, месячных интервалах, обратных опорах и log price совпадают
      с контуром, включая continuous inverse.
- [x] 2.3 Core: добавить базовый solver с атомарным no-op, исходным состоянием жеста и минимальной
      проекцией; проверка: тесты null/nonfinite projection, совпавших опор и отсутствия накопления
      округления; valid no-op возвращает original draft, invalid только null с keep-last-valid,
      unhandled только undefined. Возврат указателя к началу убирает предыдущую preview.
- [x] 2.4 Core: сохранить Arc height/normal, projection radius, timeCycles и polyline closure в
      прямом редактировании; проверка: соответствующие старые модельные тесты и новые случаи typed
      anchor/body/clone проходят после общей сборки координатора.

## 3. Семейства с производными геометрическими элементами

- [x] 3.1 Core/Geometry: реализовать Parallel Channel 6 и Rectangle 8 с углами и серединами, затем
      Gann Box 4 без лишних midpoints; проверка: тест каждого target отдельно проверяет изменённые и
      сохранённые координаты, reversed/crossed/vertical/degenerate случаи и прежнее число опор.
      Log-план: A100/B400/C200, B→200 при fixed A/C и PRICE offset100 меняет gap11.16→20.27; A/C
      сохраняют screen width у A, B/D сохраняют price offset, controls и pixel-midpoints на actual
      strokes. Не вводить parallelGeometry-флаг или TV-native log parity claim.
- [x] 3.2 Core/Geometry: реализовать Flat Top/Bottom 4 и его связанные временные границы; проверка:
      независимые тесты обоих производных углов и неизменных границ, обновлённый reference.
- [x] 3.3 Geometry: добавить совместимое чтение/validation/import/export/clipboard/coordinate edit
      ellipse legacy2 и oriented3 с неизменным созданием из двух кликов; проверка: legacy round-trip
      нового клиента, отмена 3→2 и отсутствие записи при простом выборе legacy2; старые reader
      guards проверяются отдельно от known-association metadata-only publish. Не считать новый
      валидатор исправлением уже выпущенного старого клиента или гарантией универсального old-format
      pause; rollback/mixed-version граница описана в design/reference.
- [x] 3.4 Core/Geometry: реализовать Ellipse 4 и Rotated Rectangle 6, сохранив у последнего legacy3
      encoding; проверка: контур до/после нейтрального преобразования, сохранение ширины при
      переносе диаметра/центральной линии, все width targets и смена движка без скачка.
- [x] 3.5 Core/Geometry: после 1.4 реализовать Disjoint legacy-parallel/opposed controls/solver с
      общей projected construction и маркером новых объектов после template; проверка: линейные
      A/B/C/D coupling примеры, log pointer consistency, четыре controls и сохранение старых
      объектов без изменения при read/selection/body/clone, без новых UI настроек/backup major.

## 4. Специализированные цели и сохранённые семейства

- [x] 4.1 Core/Geometry: реализовать Circle center→body, Risk/Reward 4, Brush body markers2 и
      Highlighter0; проверка: центр сохраняет радиус, width/stop/target меняют свою роль, кисть не
      деформирует endpoint, creation counts и расчётные подписи сохраняются.
- [x] 4.2 Core/Geometry: реализовать Emoji4, Table4 и Signpost height-control через совместимые
      settings; проверка: центр/минимальный размер, неподвижный противоположный угол таблицы,
      сохранённые cells, отдельные rotation hit zones и round-trip настроек.
- [x] 4.3 Core/Geometry: перенести обычные line/pattern/Fib/fork/range/curve/annotation семьи в
      typed-control dispatch с их особыми проекциями; проверка: построчные counts/roles всех готовых
      записей, Fib Channel3, горизонтальная/вертикальная линия на 90% viewport, Arc/sector радиусы,
      Gann Fixed endpoint и тело-only маркеры. Новые исключения записать в reference.
- [x] 4.4 Core/Geometry: после 1.2 реализовать подтверждённые условные text/study/regression наборы;
      проверка: условия появления, действительные study данные и отсутствие обещанных edit anchors у
      элементов, которые служат только выделению/переносу.

## 5. Отображение, попадание и жест

- [x] 5.1 Render: подключить общий controls layout к paint/hit test с отдельным construction path;
      проверка: одна позиция в рисовании и hit result, deterministic overlap priority, layer order,
      touch radius, отсутствие дополнительных опор в creation/marquee; невидимый divider имеет одну
      hitSegment-цель по всей границе без дублирующих endpoint handles.
- [x] 5.2 Render: подключить axis-target политику без автоматического дублирования всех маркеров;
      проверка: channel corners4 против controls6, прежние horizontal labels и отсутствие
      бессмысленных подписей у screen-size controls.
- [x] 5.3 Interaction: передать typed target через ChartSurface и drag, сохранив tagged annotation
      adapter до замены соответствующей presentation; проверка: body/Ctrl-clone, магнит/шаг цены,
      pointer capture, lock, pan suppression и старые table/signpost gestures; позиционные controls
      сохраняют grab offset, включая захват внутри расширенной hit-области, без начального скачка.
- [x] 5.4 Interaction: сохранить begin/preview/finish и историю; проверка: один undo/redo на жест,
      no-op/selection без записи, Escape/pointercancel rollback и clone cancellation с исходными
      representation/ID/settings.

## 6. Общая проверка и ревью

- [x] 6.1 Координатор: выполнить `pnpm check` и `pnpm spec:validate` для одной общей версии;
      проверка: успешные результаты команд и точный SHA/ветка проверенной сборки.
- [x] 6.2 Evidence: в свежем визуальном агенте через Chrome DevTools MCP проверить оба движка на
      реальных данных, desktop и touch viewport; проверка: файлы скриншотов и текстовый отчёт о
      каждом готовом семействе без image payload в основном контексте.
- [x] 6.3 Evidence: выполнить построчный native edit/undo/redo/Escape прогон всех 85 инструментов на
      обоих движках и семейную матрицу общих body/clone/lock/repeat жестов; проверка: 170/170
      построчных случаев, отдельные family/lifecycle результаты и 243 модельных control targets с
      явным разграничением source, model, browser interaction и просмотренных визуальных кадров.
      Программная подготовка fixture и выбор инструмента не считаются ручным созданием; непройденные
      условия не считать полным соответствием.
- [x] 6.4 Независимый reviewer: проверить чистые границы, совместимость старых данных, полноту
      требований и ограничения доказательств; проверка: закрытые существенные замечания и
      обновлённые artifacts без преждевременно отмеченных задач.

## Workflow follow-up

- После реализации и проверок согласовать фактическое поведение со спецификациями и архивировать
  изменение по процедуре OpenSpec. До этого tasks остаются открытыми.
