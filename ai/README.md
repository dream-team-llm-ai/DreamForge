# AI-инженер (`ai/` и `backend/data/prompts/`)

> [!NOTE]
> Рабочая папка роли `ai` (@salkaroo) в ветке `dev/ai`. Правила для ИИ-агента — в [AGENTS.md](AGENTS.md).

- **Задачи:** [Доска Miro](https://miro.com/app/board/uXjVEHRi8WA=/) (выкладка на VPS и пилоты **`14–18.12`** → защита **`19.12`**)
- **Единый SSOT промптов v2.1 (все `10` режимов):** [**`backend/data/prompts/`**](../backend/data/prompts/) — правятся напрямую в `dev/ai` (только `.txt`, `.json`, `.md`).
- **Что сделано (Шаг `2.3` и Этапы 1–12):** ревью `10` промптов, [ADR 0004](../docs/decisions/0004-llm-selection.md), [рубрики `R1–R5`](rubrics-r1-r5.md), `confirmed_ikr`, 4-ступенчатая лестница `SMARTER` (`smarter-v2.txt`) и уточнение повторного анализа (`research_analysis-v2.txt`). Далее — оценка живых ответов пилота `14–18.12`.
- **Контракт и база (`dev/fullstack`, `72` операции):** `AgentRunner` + `5` read-tools (`0 PII`, nonce-обёртка `Material.title`), `mock evals 10/10 PASS`, live `GigaChat-2-Pro` — см. [contracts/backend-ai.md](../contracts/backend-ai.md), [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md) и [backend/docs/ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md).

## Как сдать результат
1. **На сайте GitHub (`dev/ai`):** редактируй файлы в `backend/data/prompts/` (`.txt/.json/.md`), `ai/` и `docs/decisions/`, затем открой PR `dev/ai → main`.
2. **С ИИ-агентом:** `.\scripts\setup.ps1 ai`, запрос: `Моя роль — ai. Работаем в ветке dev/ai. Прочитай AGENTS.md, ai/AGENTS.md, contracts/backend-ai.md, backend/docs/ai-engineer-package-v2.md, docs/decisions/0005-llm-json-contract-and-providers.md и backend/data/prompts/README.md, проверь промпты и помоги с задачей Шага 2.3.`
