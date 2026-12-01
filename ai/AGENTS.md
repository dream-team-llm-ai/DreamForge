# Зона ai (`ai/`)

> [!NOTE]
> Упрощённая некодовая роль (модели, промпты, сценарии тренера). Ветка `dev/docs` общая для AI, дизайна, аналитики и тимлида (опциональна).

Можно менять: `ai/`, `contracts/backend-ai.md`, `docs/decisions/`, `team/status/ai.md`. Чужие папки (`design/`, `docs/product/`, `docs/management/`, `backend/`, `frontend/`) и код в ветке `dev/docs` запрещены (`scope-guard`).

## Как работать (два варианта)

1. **Без ветки и git (проще всего):** пиши сравнение моделей, промпты и примеры диалогов в комментарии к своему Issue на GitHub — backend/мейнтейнер перенесёт в репозиторий.
2. **Через общую ветку `dev/docs`:** на сайте GitHub ([папка `ai/` в `dev/docs`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/ai)) или локально с ИИ-агентом после `.\scripts\setup.ps1 ai` (скроет лишние папки `backend/` и `frontend/`). Правь только `ai/`, `contracts/backend-ai.md`, `docs/decisions/` и `team/status/ai.md`.

## Задачи Sprint 0 (итог: «Выбранная модель и первый промпт»)

- `models-comparison.md` — сравнение моделей и выбор (итог → ADR `0004`)
- `trainer-concept.md` — логика ИИ-тренера и режимы по этапам PDLC
- `trainer-tasks.md` — задачи тренера на каждом этапе
- `prompts/`, `tests/` — тексты промптов (`.md`/`.txt`) и тестовые диалоги (без API-ключей!)
