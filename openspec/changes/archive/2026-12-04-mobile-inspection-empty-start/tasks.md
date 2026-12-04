# Tasks

## 1. Исправление старта

- [x] 1.1 Разрешить projected target и actual-only карточку/метаданные; проверить future-start→real,
      оба onHold, future-up и неизменный desktop hover в focused tests.
- [x] 1.2 Добавить raw pixel crosshair обоим адаптерам, строго pinned SDK hook и отрицательные тесты
      неподходящего SDK; проверить, что нет fake bars, clamping к последнему бару и camera
      mutations.

## 2. Проверка результата

- [x] 2.1 Независимо воспроизвести на обоих движках native touch со старта справа, вход на бары,
      выход и повторный вход, up/pan/pinch и desktop hover; сохранить просмотренные PNG.
- [x] 2.2 Выполнить pnpm check, deployment safeguards и pnpm spec:validate без ошибок.
- [x] 2.3 Получить независимое source/operations review, проверить состав изменений и чистую сборку.

## Workflow follow-up

- Согласовать основную спецификацию и архивировать изменение.
- Создать PR, дождаться успешных CI head/main, опубликовать оба стенда и проверить публичную сборку.
