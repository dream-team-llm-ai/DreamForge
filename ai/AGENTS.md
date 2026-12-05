# Зона ai (`ai/`)

> [!NOTE]
> Упрощённая некодовая роль (модели, промпты, сценарии тренера). Ветка `dev/docs` общая для AI, дизайна, аналитики и тимлида (опциональна).

Можно менять: `ai/`, `contracts/backend-ai.md`, `docs/decisions/`, `team/status/ai.md`. Чужие папки (`design/`, `docs/product/`, `docs/management/`, `backend/`, `frontend/`) и код в ветке `dev/docs` запрещены (`scope-guard`).

## Как работать (два варианта)

1. **Без ветки и git (проще всего):** пиши сравнение моделей, промпты и примеры диалогов в комментарии к своему Issue на GitHub — backend/мейнтейнер перенесёт в репозиторий.
2. **Через общую ветку `dev/docs`:** на сайте GitHub ([папка `ai/` в `dev/docs`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/ai)) или локально с ИИ-агентом после `.\scripts\setup.ps1 ai` (скроет лишние папки `backend/` и `frontend/`). Правь только `ai/`, `contracts/backend-ai.md`, `docs/decisions/` и `team/status/ai.md`.

## Источники истины и согласованные решения

- Согласованный контракт с сервером: [contracts/backend-ai.md](../contracts/backend-ai.md) (согласующий — `ai`, редактор — `backend`).
- Архитектура агента и дорожная карта до защиты **19 декабря**: проект [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md) (`AgentRunner` поверх `httpx==0.29.0`, прямой `Sber GigaChat PERS` к `19.12`; `Cloud.ru` в Post-MVP) и пакет [backend/docs/ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md).

## Актуальные задачи (`Волны 1–3 до 19.12`)

- **`prompts/` — единый редакционный канон (SSOT) v2.1** (синхронизируется в runtime-копию `backend/data/prompts/` для Docker/VPS):
  - базовый педагогический стиль **`teach`** (1 логический шаг за ход, починка пробела понимания до движения дальше, без мета-болтовни про методику; динамические подсказки передаются **вне** `messages[0]` для кэша `X-Session-ID`);
  - ленивый каталог `available_materials`, инструменты **`get_materials`** (по коду) и **`get_artifact`**, точные дословные `evidence_quotes` и строгий JSON без `propose_draft` (без API-ключей!).
- **`tests/` и честная матрица `E01–E10`:**
  - живой прогон на `GigaChat PERS` (**замер до `9.12`**: `GigaChat-2-Pro` vs 1 кандидат `3-Ultra`/`2-Max`): **`E01`**, **`E02`**, **`E04`**, **`E05`** и адаптированный `E08` (анти-«сделай за меня» на ИКР/SMARTER);
  - детерминированные `pytest` (`E09`, `E10`);
  - Post-MVP после `19.12`: `E03` (`search_materials`/FTS5), `E06` (`sprint`), `E07` (`project_memory`), `E08` (`Canvas`) и рубрики `R1–R5` для миграции на `Cloud.ru`. Фиксируется наблюдаемый счёт на `k` прогонах.
- `docs/decisions/0004-*.md` — сравнение моделей и выбор (`ADR 0004`, из базы `models-comparison.md`).
- [trainer-concept.md](trainer-concept.md) и `trainer-tasks.md` — обновить схему с устаревшего `LangChain` на `AgentRunner` + `get_materials`/`get_artifact`.
