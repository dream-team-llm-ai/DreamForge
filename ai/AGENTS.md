# Зона ai (`ai/` и `backend/data/prompts/`)

> [!NOTE]
> Роль AI-инженера (`@salkaroo`, отдельная ветка `dev/ai`). Промпты ведутся напрямую в едином каталоге `backend/data/prompts/` без дублирования в `ai/prompts/`.

Можно менять: `ai/`, **`backend/data/prompts/` (строго `.txt`, `.json`, `.md`)**, `contracts/backend-ai.md`, `docs/decisions/`, `team/status/ai.md`. Любой код (`.py`, `.sh`, др.) и чужие файлы в `dev/ai` запрещены (`scope-guard`).

## Статус `2b01d02` и что делать прямо сейчас (Шаг `2.3`)

- **Готово на backend (`main 2b01d02`):** `AgentRunner` + `ToolRegistry` (`5` read-tools `0 PII`), все `10` режимов (`general`, `ikr`, `research_plan`, `research_analysis`, `smarter`, `canvas`, `story_map`, `backlog`, `sprint`, `team_review`), runtime-промпты v2.1 в [`backend/data/prompts/`](../backend/data/prompts/), `mock evals 10/10` и **live `GigaChat-2-Pro E01–E08 PASS` (`0 repair`, кэш до `8884` ток.)**.
- **Твои задачи сейчас (Шаг `2.3` на `dev/ai`):**
  1. Проревьюить и при необходимости доработать `10` промптов v2.1 **напрямую в [`backend/data/prompts/`](../backend/data/prompts/)** (сохраняя стиль `teach`, неизменный `messages[0]`, `get_project_overview()` и кавычки `artifact_type` в `system-v2.1.txt` под автотесты CI).
  2. Оформить **`docs/decisions/0004-llm-selection.md`** (опираясь на [models-comparison.md](models-comparison.md), результаты `GigaChat-2-Pro` vs `GigaChat-3-Ultra` и условный План B `Cloud.ru`).
  3. Провести оценку педагогических рубрик **`R1–R5`** и обновить [trainer-concept.md](trainer-concept.md) / `trainer-tasks.md` (с `LangChain` на `AgentRunner`, `5` read-tools и `10` режимов).
  4. *(Условно, для Шага `2.4`)* После ОК `@shtukaturka228` и `@adoroannegare` (и backend-PR) обновить промпты `ikr` / `research_plan` под `product_concept` и `research_title`.

## Как работать и проверять

- **На сайте GitHub или с ИИ-агентом (`.\scripts\setup.ps1 ai` откроет `ai/` и `backend/data/prompts/`):** правь промпты в [`backend/data/prompts/`](../backend/data/prompts/), документы в `ai/` и `ADR 0004` в `docs/decisions/`.
- **Локальная проверка:** `.\scripts\check-scope.ps1` (в CI `main` дополнительно прогоняются `pytest`, в т.ч. проверки на `system-v2.1.txt` и режимные промпты).
- **Источники истины:** [contracts/backend-ai.md](../contracts/backend-ai.md) (ты согласующий), [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md) и [backend/docs/ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md).
