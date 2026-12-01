# Зона teamlead (`docs/management/`)

> [!NOTE]
> Упрощённая некодовая роль (координация и управление проектом). Ветка `dev/docs` общая для AI, дизайна, аналитики и тимлида (опциональна).

Можно менять: `docs/management/`, `docs/decisions/`, `team/status/teamlead.md`. Чужие папки (`ai/`, `design/`, `docs/product/`, `backend/`, `frontend/`) и код в ветке `dev/docs` запрещены (`scope-guard`).

## Как работать (два варианта)

1. **Без ветки и git (проще всего):** ставь задачи через Issues и Project «DreamForge», а итоги встреч и планы фиксируй в комментариях к Issue — разработчик или мейнтейнер перенесёт их в репозиторий.
2. **Через общую ветку `dev/docs`:** на сайте GitHub ([папка `docs/management/` в `dev/docs`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/docs/management)) или локально с ИИ-агентом после `.\scripts\setup.ps1 teamlead` (скроет лишние папки `backend/` и `frontend/`). Правь только `docs/management/`, `docs/decisions/` и `team/status/teamlead.md`.

## Задачи и артефакты

- Координация ролей и контроль сроков спринтов
- Планы спринтов, заметки встреч (Daily, Demo, Retro)
- Реестр рисков, блокеров и договорённостей команды
- Участие в согласовании архитектурных и продуктовых решений (ADR в `docs/decisions/`)
