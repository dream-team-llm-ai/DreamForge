# Зона ai (`ai/`)

> [!NOTE]
> Упрощённая некодовая роль (модели, промпты, сценарии тренера). Ветка `dev/docs` общая для AI, дизайна, аналитики и тимлида (опциональна).

Можно менять: `ai/`, `contracts/backend-ai.md`, `docs/decisions/`, `team/status/ai.md`. Чужие папки (`design/`, `docs/product/`, `docs/management/`, `backend/`, `frontend/`) и код в ветке `dev/docs` запрещены (`scope-guard`).

## Как работать (два варианта)

1. **Без ветки и git (проще всего):** пиши сравнение моделей, промпты и примеры диалогов в комментарии к своему Issue на GitHub — backend/мейнтейнер перенесёт в репозиторий.
2. **Через общую ветку `dev/docs`:** на сайте GitHub ([папка `ai/` в `dev/docs`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/ai)) или локально с ИИ-агентом после `.\scripts\setup.ps1 ai` (скроет лишние папки `backend/` и `frontend/`). Правь только `ai/`, `contracts/backend-ai.md`, `docs/decisions/` и `team/status/ai.md`.

## Источники истины и согласованные решения

- Согласованный контракт с сервером: [contracts/backend-ai.md](../contracts/backend-ai.md) (согласующий — `ai`, редактор — `backend`).
- Архитектура агента и провайдеров: проект [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md) (`AgentRunner` поверх `httpx==0.29.0`, прямой `Sber GigaChat PERS` → `Cloud.ru` в Sprint 3) и пакет [backend/docs/ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md).

## Актуальные задачи (`Sprint 1–3`)

- `docs/decisions/0004-*.md` — сравнение моделей и финальный выбор (`ADR 0004`, из базы `models-comparison.md`)
- `prompts/` — канонические промпты **v2.1** под каталог `available_materials`, read-tools (`get_materials`, `search_materials`, `get_artifact`) и строгий JSON без `propose_draft` (без API-ключей!)
- `tests/` — сценарии и eval-набор **`E01–E10`** + педагогические рубрики `R1–R5` (`100%` на `E02/E04/E09/E10`, `3/3` в PR и `>= 9/10` перед миграцией на Cloud.ru)
- [trainer-concept.md](trainer-concept.md) и `trainer-tasks.md` — обновить схему с устаревшего `LangChain` на `AgentRunner` + инструменты; режимы и задачи по этапам PDLC
