# AI-инженер (`ai/`)

> [!NOTE]
> Рабочая папка роли `ai` (@salkaroo) в ветке `dev/docs`. Правила для ИИ-агента — в [AGENTS.md](AGENTS.md).

- **Задачи:** [Доска Miro (задачи команды)](https://miro.com/app/board/uXjVEHRi8WA=/)
- **Файлы и артефакты:** `models-comparison.md`, `trainer-concept.md`, `trainer-tasks.md`, папка `prompts/` (**единственный редакционный канон (SSOT) v2.1**, копируется в `backend/data/prompts/`) и `tests/` (`E01–E10`).
- **Контракт и архитектура до `19.12`:** с `backend` согласованы [contracts/backend-ai.md](../contracts/backend-ai.md), проект [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md) (`JSON-first + AgentRunner` на `httpx==0.29.0`, прямой `GigaChat PERS` на пилот `19.12`, `Cloud.ru` в Post-MVP) и пакет [backend/docs/ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md) — опирайся на них при оформлении `ADR 0004`, промптов (`teach` + `get_materials`/`get_artifact`) и обновлении `trainer-concept.md`.

## Как сдать результат
1. **На сайте GitHub:** открой нужный файл в `ai/` → карандаш → сохрани изменения в `dev/docs`.
2. **Через чат команды (ещё проще):** скинь выбор модели и промпты в чат команды — Денис добавит в репозиторий.

*Если работаешь с ИИ-агентом:* `Моя роль — ai. Прочитай AGENTS.md, ai/AGENTS.md и contracts/backend-ai.md, сделай синхронизацию и помоги с задачей.`
