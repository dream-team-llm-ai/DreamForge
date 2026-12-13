# Зона teamlead (`docs/management/`)

> [!NOTE]
> Упрощённая некодовая роль (координация команды, трекинг рисков и сдача пилота). Общая ветка: `dev/docs` (опциональна).

Можно менять: `docs/management/`, `docs/decisions/`, `team/status/teamlead.md`. Чужие папки и код в `dev/docs` запрещены (`scope-guard`).

## Актуальный статус (Этапы 1–12 подготовлены → выкладка на VPS и пилоты `14–18.12`)

- **Готово (`dev/fullstack`):** `72` операции `/api/v1` на `54` путях, `21` таблица (`0001–0009`), все `10/10` требований, `242` `pytest`, `68` frontend-тестов, `DESIGN.md` + SEO под РФ, `security-audit`, лестница `SMARTER`, `DecisionTrail`, `review_trigger`, 2-аккаунтная браузерная репетиция защиты и live `GigaChat-2-Pro`; доска [Miro](https://miro.com/app/board/uXjVEHRi8WA=/) ведёт задачи к выкладке на VPS, пилотам `14–18.12` и защите `19.12`.
- **Твои задачи сейчас:**
  1. Координировать выкладку на production VPS (`deploy/README.md`) и запуск пилотных сессий `14–18.12` (`>= 3` команды по `5–7` чел., `15–21` участников) с замером 3 метрик (`>= 80%`).
  2. Зафиксировать решение по [ADR 0004](../decisions/0004-llm-selection.md) / [ADR 0005](../decisions/0005-llm-json-contract-and-providers.md) и контролировать подготовку к защите `19.12` на [Miro](https://miro.com/app/board/uXjVEHRi8WA=/).

## Как работать
- Задачи и статусы веди на [доске Miro](https://miro.com/app/board/uXjVEHRi8WA=/), управленческие документы — в [docs/management/](.) (`dev/docs`) или через `.\scripts\setup.ps1 teamlead`.
