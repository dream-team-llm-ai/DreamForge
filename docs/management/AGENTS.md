# Зона teamlead (`docs/management/`)

> [!NOTE]
> Упрощённая некодовая роль (координация команды, трекинг рисков и сдача пилота). Общая ветка: `dev/docs` (опциональна).

Можно менять: `docs/management/`, `docs/decisions/`, `team/status/teamlead.md`. Чужие папки и код в `dev/docs` запрещены (`scope-guard`).

## Статус `2b01d02` и что делать прямо сейчас (до `14.12` → пилот `14–18.12`)

- **Готово (`main 2b01d02`):** выполнен **Backend API Freeze** (`46` маршрутов, `16` таблиц, все `10/10` требований, `172` pytest, live `GigaChat-2-Pro E01–E08 PASS`); доска [Miro](https://miro.com/app/board/uXjVEHRi8WA=/) обновлена под Feature Freeze `14.12`, полировку/VPS/пилот `14–18.12` и защиту `19.12`.
- **Твои задачи сейчас:**
  1. Координировать подготовку **Шага `2.3`** (`ai` `@salkaroo`, `design` `@shtukaturka228`) и объединение **Шага `2.4`** (`frontend` `@adoroannegare` + фиксы `backend`) до заморозки **`14.12`**.
  2. Сформировать `>= 3` команды по `5–7` человек (`15–21` участников) и утвердить расписание пилотных слотов на `14–18.12` с замером 3 метрик (`>= 80%`).
  3. Утвердить статус [ADR 0005](../decisions/0005-llm-json-contract-and-providers.md) (и `ADR 0003`/`0004` по готовности), вести протоколы и риски в `docs/management/` и на Miro.

## Как работать
- Задачи и статусы веди на [доске Miro](https://miro.com/app/board/uXjVEHRi8WA=/), управленческие документы — в [docs/management/](.) (`dev/docs`) или через `.\scripts\setup.ps1 teamlead`.
