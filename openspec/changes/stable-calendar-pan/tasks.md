# Tasks

## 1. Календарная проекция

- [x] 1.1 Реализовать стабильный семантический кеш и KLine-привязку; проверить pan, refill,
      изменение масштаба, DST, будущие даты и ревизии focused calendar tests.

## 2. Подготовленные слои

- [x] 2.1 Переносить overscan-слои сетки и оси Lightweight; проверить raster reuse, clipping,
      DPR/resize, invalidation и освобождение в focused raster tests.
- [x] 2.2 Добавить debounce перестройки запаса на 100 мс; проверить серию сдвигов, trailing refresh,
      немедленное заполнение перед краем и отмену callback при dispose в focused raster tests.

## 3. Интеграция

- [ ] 3.1 Независимое ревью, pnpm check и pnpm spec:validate проходят.
- [ ] 3.2 Проверить мышь и touch в desktop/mobile viewport; записать просмотренные визуальные
      свидетельства и сравнение с TradingView, ограничения доступа и фактические измерения.

## Workflow follow-up

- Синхронизировать основную спецификацию и архивировать изменение после проверок.
