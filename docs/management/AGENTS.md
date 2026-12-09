# Зона teamlead (`docs/management/`)

> [!NOTE]
> Упрощённая некодовая роль (координация команды, трекинг рисков и сдача пилота). Общая ветка: `dev/docs` (опциональна).

Можно менять: `docs/management/`, `docs/decisions/`, `team/status/teamlead.md`. Чужие папки и код в `dev/docs` запрещены (`scope-guard`).

## Статус `2b01d02` и что делать прямо сейчас

- **Готово (`main 2b01d02`):** выполнен **Backend API Freeze** (`46` маршрутов, `16` таблиц, все `10/10` требований, `172` pytest, live `GigaChat-2-Pro E01–E08 PASS`); доска [Miro](https://miro.com/app/board/uXjVEHRi8WA=/) обновлена под Шаги `2.3`–`2.4` и отложенный VPS/пилот.
- **Твои задачи сейчас:**
  1. Координировать стыковку **Шага `2.3`** (`frontend` `@adoroannegare`, `ai` `@salkaroo`, `design` `@shtukaturka228`) и трекать замечания в **Шаг `2.4`** (вкл. решение `design` + `frontend` по `product_concept`/`research_title`).
  2. Сформировать `>= 3` команды по `5–7` человек (`15–21` участников) и утвердить расписание пилотных слотов и замеров 3 метрик (`>= 80%`).
  3. Актуализировать [sprint-plan.md](sprint-plan.md), [risks.md](risks.md), [meetings.md](meetings.md) и утвердить статус [ADR 0005](../decisions/0005-llm-json-contract-and-providers.md) (и `ADR 0003`/`0004` по готовности).

## Как работать
- Задачи и статусы веди на [доске Miro](https://miro.com/app/board/uXjVEHRi8WA=/), управленческие документы — в [docs/management/](.) (`dev/docs`) или через `.\scripts\setup.ps1 teamlead`.
