# Verification

- Calendar cache, raster и camera focused tests прошли; 120 pan кадров не обходят даты заново.
- TypeScript, ESLint, сборка, spec:validate и независимое ревью прошли.
- Warm pan40×1px: ноль календарных fillText, по40blit оси/сетки; sourceX совпадает.
- Просмотрены desktop1440×900, mobile390×844,320×568,667×375; обе библиотеки, touch KLine,
  zoom/resize/Y-pan, большой pan/refill без пустых дат.
- Effective chart DPR1 в мобильной эмуляции явно отделён от forced actual-Canvas DPR2,75 теста.
- Подробности и ограничения: docs/STABLE_CALENDAR_PAN_QA_2026_12_10.md.
- Полный pnpm check/spec:validate в CI обязательны перед merge/публикацией PR #52.
