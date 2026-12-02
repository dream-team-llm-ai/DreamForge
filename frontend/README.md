# Frontend (`frontend/`)

> [!NOTE]
> Рабочая папка роли `frontend` (@adoroannegare) в ветке `dev/frontend`. Правила для ИИ-агента — в [AGENTS.md](AGENTS.md).

- **Твои задачи:** [Открытые Issues frontend](https://github.com/dream-team-llm-ai/DreamForge/issues?q=is%3Aopen+label%3Aarea%3Afrontend)
- **Файлы Sprint 0:** `docs/tools.md`, `docs/plan.md` и ADR `0003` по выбору инструментов веб-интерфейса.
- **Стык с backend:** стек backend уже принят в [ADR 0002](../docs/decisions/0002-backend-stack.md) (FastAPI, регистрация + JWT `Authorization: Bearer`, SSE через `fetch` + `ReadableStream`, Swagger `/docs`).

## Старт с ИИ-агентом / Git
1. Один раз: `.\scripts\setup.ps1 frontend` (Windows) или `bash scripts/setup.sh frontend`.
2. Запрос агенту: `Моя роль — frontend. Прочитай AGENTS.md, frontend/AGENTS.md и docs/decisions/0002-backend-stack.md, сделай синхронизацию и покажи мои задачи.`
