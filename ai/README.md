# AI-инженер (`ai/` и `backend/data/prompts/`)

> [!NOTE]
> Рабочая папка роли `ai` (@salkaroo) в ветке `dev/ai`. Правила для ИИ-агента — в [AGENTS.md](AGENTS.md).

- **Задачи:** [Доска Miro](https://miro.com/app/board/uXjVEHRi8WA=/) (активная разработка до **`14.12`**, далее полировка **`14–18.12`**)
- **Единый SSOT промптов v2.1 (все `10` режимов):** [**`backend/data/prompts/`**](../backend/data/prompts/) — правятся напрямую в `dev/ai` (только `.txt`, `.json`, `.md`).
- **Что сделать в Шаге `2.3` (до объединения с `frontend`):** ревью `10` промптов в [`backend/data/prompts/`](../backend/data/prompts/), `docs/decisions/0004-llm-selection.md` и оценка рубрик `R1–R5` (заметки в `ai/`).
- **Контракт и база (`main 2b01d02`):** `AgentRunner` + `5` read-tools (`0 PII`), live `GigaChat-2-Pro E01–E08 PASS` (`0 repair`) — см. [contracts/backend-ai.md](../contracts/backend-ai.md), [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md) и [backend/docs/ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md).

## Как сдать результат
1. **На сайте GitHub (`dev/ai`):** редактируй файлы в `backend/data/prompts/` (`.txt/.json/.md`), `ai/` и `docs/decisions/`, затем открой PR `dev/ai → main`.
2. **С ИИ-агентом:** `.\scripts\setup.ps1 ai`, запрос: `Моя роль — ai. Работаем в ветке dev/ai. Прочитай AGENTS.md, ai/AGENTS.md, contracts/backend-ai.md, backend/docs/ai-engineer-package-v2.md, docs/decisions/0005-llm-json-contract-and-providers.md и backend/data/prompts/README.md, проверь промпты и помоги с задачей Шага 2.3.`
