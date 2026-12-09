# Зона ai (`ai/` и `backend/data/prompts/`)

> [!NOTE]
> Роль AI-инженера (`@salkaroo`, отдельная ветка `dev/ai`). Промпты ведутся напрямую в едином каталоге `backend/data/prompts/` без дублирования в `ai/prompts/`.

Можно менять: `ai/`, **`backend/data/prompts/` (строго `.txt`, `.json`, `.md`)**, `contracts/backend-ai.md`, `docs/decisions/`, `team/status/ai.md`. Любой код (`.py`, `.sh`, др.) и чужие файлы в `dev/ai` запрещены (`scope-guard`).

## Статус `2b01d02` и что делать прямо сейчас (Шаг `2.3` — до объединения с `frontend`, срок до `14.12`)

- **Готово на backend (`main 2b01d02`):** `AgentRunner` + `ToolRegistry` (`5` read-tools `0 PII`), все `10` режимов (`general`, `ikr`, `research_plan`, `research_analysis`, `smarter`, `canvas`, `story_map`, `backlog`, `sprint`, `team_review`), runtime-промпты v2.1 в [`backend/data/prompts/`](../backend/data/prompts/), `mock evals 10/10` и **live `GigaChat-2-Pro E01–E08 PASS` (`0 repair`, кэш до `8884` ток.)**.
- **Твои задачи сейчас (Шаг `2.3` в `dev/ai`, до заморозки `14.12`):**
  1. Проревьюить и при необходимости доработать `10` промптов v2.1 **напрямую в [`backend/data/prompts/`](../backend/data/prompts/)** (сохраняя стиль `teach`, неизменный `messages[0]`, `get_project_overview()` и кавычки `artifact_type` в `system-v2.1.txt` под автотесты CI).
  2. Оформить **`docs/decisions/0004-llm-selection.md`** по [шаблону ADR](../docs/decisions/0000-template.md) (результаты `GigaChat-2-Pro` vs `GigaChat-3-Ultra`, итоги `PERS-spike` из [ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md) и условный План B `Cloud.ru`).
  3. Зафиксировать оценку педагогических рубрик **`R1–R5`** и заметки по тренеру в `ai/` (например, `ai/rubrics-r1-r5.md`).
  4. *(Условно, для Шага `2.4`)* После ОК `@shtukaturka228` и `@adoroannegare` (и backend-PR) обновить промпт `research_plan` под `research_title` и `confirmed_ikr` (`product_concept` на ИКР отсечён). *(С `14.12` по `18.12` — только полировка формулировок.)*

## Как работать и проверять

- **На сайте GitHub или с ИИ-агентом (`.\scripts\setup.ps1 ai` оставляет видимыми `ai/`, `backend/data/prompts/` и `backend/docs/`):** правь промпты в [`backend/data/prompts/`](../backend/data/prompts/), заметки в `ai/` и `ADR 0004` в `docs/decisions/`.
- **Порядок чтения при старте:** [AGENTS.md](../AGENTS.md) → [ai/AGENTS.md](AGENTS.md) → [contracts/backend-ai.md](../contracts/backend-ai.md) → [backend/docs/ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md) → [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md) → [backend/data/prompts/README.md](../backend/data/prompts/README.md).
- **Локальная проверка:** `.\scripts\check-scope.ps1` (в CI `main` дополнительно прогоняются `pytest`, в т.ч. проверки на `system-v2.1.txt` и режимные промпты).
