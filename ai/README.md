# AI-инженер (`ai/` и `backend/data/prompts/`)

> [!NOTE]
> Рабочая папка роли `ai` (@salkaroo) в ветке `dev/docs`. Правила для ИИ-агента — в [AGENTS.md](AGENTS.md).

- **Задачи:** [Доска Miro](https://miro.com/app/board/uXjVEHRi8WA=/)
- **Единый SSOT промптов v2.1 (все `10` режимов):** [**`backend/data/prompts/`**](../backend/data/prompts/) — правятся напрямую в `dev/docs` (только `.txt`, `.json`, `.md`), без копирования в `ai/prompts/`.
- **Файлы и артефакты в `ai/`:** `models-comparison.md` → `docs/decisions/0004-*.md`, `trainer-concept.md`, `trainer-tasks.md`, `tests/` (единый реестр `E01–E12`).
- **Контракт и база (`main 2b01d02`):** `AgentRunner` + `5` read-tools (`0 PII`), live `GigaChat-2-Pro E01–E08 PASS` (`0 repair`) — см. [contracts/backend-ai.md](../contracts/backend-ai.md), [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md) и [backend/docs/ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md).

## Как сдать результат
1. **На сайте GitHub (`dev/docs`):** редактируй файлы в `backend/data/prompts/` (`.txt/.json/.md`), `ai/` и `docs/decisions/`, затем открой PR `dev/docs → main`.
2. **С ИИ-агентом:** `.\scripts\setup.ps1 ai`, запрос: `Моя роль — ai. Прочитай AGENTS.md, ai/AGENTS.md и contracts/backend-ai.md, проверь backend/data/prompts/ и помоги с задачей.`
