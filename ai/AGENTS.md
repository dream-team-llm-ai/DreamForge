# Зона ai (`ai/` и `backend/data/prompts/`)

> [!NOTE]
> Роль AI-инженера (`@salkaroo`, отдельная ветка `dev/ai`). Промпты ведутся напрямую в едином каталоге `backend/data/prompts/` без дублирования в `ai/prompts/`.

Можно менять: `ai/`, **`backend/data/prompts/` (строго `.txt`, `.json`, `.md`)**, `contracts/backend-ai.md`, `docs/decisions/`, `team/status/ai.md`. Любой код (`.py`, `.sh`, др.) и чужие файлы в `dev/ai` запрещены (`scope-guard`).

## Актуальный статус (Шаг `2.3` и Этапы 1–12 выполнены → пилоты `14–18.12` и защита `19.12`)

- **Готово на стенде (`dev/fullstack`, `72` операции, `21` таблица):** `AgentRunner` + `ToolRegistry` (`5` read-tools `0 PII`, nonce-обёртка `Material.title`), все `10` режимов (`general`, `ikr`, `research_plan`, `research_analysis`, `smarter`, `canvas`, `story_map`, `backlog`, `sprint`, `team_review`), оформлены [ADR 0004](../docs/decisions/0004-llm-selection.md) (`GigaChat-2-Pro`) и [ai/rubrics-r1-r5.md](rubrics-r1-r5.md), добавлены `confirmed_ikr`, 4-ступенчатая лестница подсказок в `smarter-v2.txt` и уточнение повторного анализа в `research_analysis-v2.txt`; `mock evals 10/10 PASS` и контрольные прогоны на живом `GigaChat-2-Pro` пройдены.
- **Фокус на пилоте (`14–18.12`, точечные правки без смены API/контрактов):**
  1. Оценивать живые ответы тренера по рубрикам **`R1–R5`** в [ai/rubrics-r1-r5.md](rubrics-r1-r5.md) по итогам пилотных сессий.
  2. При необходимости точечно полировать формулировки в [`backend/data/prompts/`](../backend/data/prompts/), сохраняя неизменный кэшируемый `messages[0]`, `get_project_overview()` и кавычки `artifact_type` в `system-v2.1.txt` под автотесты CI.

## Как работать и проверять

- **На сайте GitHub или с ИИ-агентом (`.\scripts\setup.ps1 ai` оставляет видимыми `ai/`, `backend/data/prompts/` и `backend/docs/`):** правь промпты в [`backend/data/prompts/`](../backend/data/prompts/), заметки в `ai/` и `ADR 0004` в `docs/decisions/`.
- **Порядок чтения при старте:** [AGENTS.md](../AGENTS.md) → [ai/AGENTS.md](AGENTS.md) → [contracts/backend-ai.md](../contracts/backend-ai.md) → [backend/docs/ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md) → [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md) → [backend/data/prompts/README.md](../backend/data/prompts/README.md).
- **Локальная проверка:** `.\scripts\check-scope.ps1` (в CI `main` дополнительно прогоняются `pytest`, в т.ч. проверки на `system-v2.1.txt` и режимные промпты).
