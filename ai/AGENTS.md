# Зона ai (`ai/`)

> [!NOTE]
> Упрощённая некодовая роль (модели, промпты, сценарии тренера). Ветка `dev/docs` общая для AI, дизайна, аналитики и тимлида (опциональна).

Можно менять: `ai/`, `contracts/backend-ai.md`, `docs/decisions/`, `team/status/ai.md`. Чужие папки (`design/`, `docs/product/`, `docs/management/`, `backend/`, `frontend/`) и код в ветке `dev/docs` запрещены (`scope-guard`).

## Как работать (два варианта)

1. **Без ветки и git (проще всего):** пиши сравнение моделей, промпты и примеры диалогов в комментарии к своему Issue на GitHub — backend/мейнтейнер перенесёт в репозиторий.
2. **Через общую ветку `dev/docs`:** на сайте GitHub ([папка `ai/` в `dev/docs`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/ai)) или локально с ИИ-агентом после `.\scripts\setup.ps1 ai` (скроет лишние папки `backend/` и `frontend/`). Правь только `ai/`, `contracts/backend-ai.md`, `docs/decisions/` и `team/status/ai.md`.

## Источники истины и согласованные решения

- Согласованный контракт с сервером: [contracts/backend-ai.md](../contracts/backend-ai.md) (согласующий — `ai`, редактор — `backend`).
- Архитектура агента и дорожная карта до защиты **19 декабря**: проект [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md) (`AgentRunner` поверх `httpx==0.29.0`, прямой `Sber GigaChat PERS` к `19.12` + условный План B `Cloud.ru` на гейте `9.12`) и пакет [backend/docs/ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md).

## Актуальные задачи (`Волны 1–2 до заморозки 13.12 → защита 19.12`)

- **`prompts/` — единый редакционный канон (SSOT) v2.1 для всех `10` режимов** (синхронизируется в `backend/data/prompts/`):
  - базовый стиль **`teach`** (1 логический шаг за ход, починка пробела до движения дальше, без мета-болтовни про методику; динамические инструкции смены инструмента и шага — **вне** `messages[0]` для кэша `X-Session-ID`);
  - добавить отсутствующие промпты для **`canvas`** (`92:422`), **`story_map`** (канон `92:632`), **`research_analysis`** и **`team_review`** (`Daily/Demo/Retro`), а также обновить **`backlog`** (`upsert_items` по `id`+ревизии с предупреждением о дубле заголовка, `executor: human|agent`) и **`sprint`** (численная доступность, `backlog_item_ids`, `implementation_plan`, DoD) по [backend/docs/ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md);
  - ленивый каталог `available_materials`, 5 read-tools (**`get_materials`**, **`get_artifact`**, **`get_project_overview`**, **`list_backlog`**, **`get_sprint`**), точные `evidence_quotes` и строгий JSON без `propose_draft` (без API-ключей!).
- **`tests/` и единый реестр `E01–E12` (покрывает все 10 режимов, `320:3` и команды `5–7` чел.):**
  - замер до **`9.12`**: `GigaChat-2-Pro` vs `GigaChat-3-Ultra` / `2-Max` + оценка условного Плана B (`Cloud.ru`) на гейте `9.12` (рубрики `R1–R5` + регрессия адаптера);
  - полный прогон единого канонического реестра **`E01–E12`** до **`13.12`** с фиксацией наблюдаемого счёта на `k` прогонах (`E09`/`E10` в `pytest`; за пределы `19.12` вынесены только `search_materials`/FTS5 и `project_memory`).
- `docs/decisions/0004-*.md` — сравнение моделей и выбор (`ADR 0004`, из базы `models-comparison.md`).
- [trainer-concept.md](trainer-concept.md) и `trainer-tasks.md` — обновить с `LangChain` на `AgentRunner`, 5 read-tools и 10 режимов.
