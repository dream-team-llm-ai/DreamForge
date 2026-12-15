# Backend (`backend/`)

> [!NOTE]
> Рабочая папка роли `backend` (@Gupkagrop) в ветке `dev/backend`. Правила для ИИ-агента — в [AGENTS.md](AGENTS.md).

- **Задачи:** [Доска Miro](https://miro.com/app/board/uXjVEHRi8WA=/)
- **Документация и контракты:** [план и архитектура](docs/backend-architecture-and-plan.md) · [пакет AI-агента](docs/ai-engineer-package-v2.md) · [contracts/backend-ai.md](../contracts/backend-ai.md) · [contracts/openapi.json](../contracts/openapi.json) (`73` операции на `55` путях) · [ADR 0002](../docs/decisions/0002-backend-stack.md) · [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md) · [VPS-деплой](../deploy/README.md)

## Быстрый старт (локальный контур)

1. Подготовь `backend/.env` из [`.env.example`](.env.example): `JWT_SECRET >= 32` байт (без `change-me*`), `LLM_PROVIDER=mock` (или `gigachat` + `GIGACHAT_AUTH_KEY`), `LLM_ENV=dev`. При `LLM_PROVIDER=gigachat` приложение всегда запрашивает `GigaChat-2-Pro`. Для сравнения моделей в изолированных eval используй `--models`.
2. Примени миграции, прогони идемпотентный сид («Сканер подписок» + `M01`) и запусти сервер **из папки `backend/`**:
   ```powershell
   Push-Location backend
   .\.venv\Scripts\alembic.exe upgrade head
   .\.venv\Scripts\python.exe -m app.seed
   .\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000 --workers 1
   ```
3. Во втором терминале из корня репозитория (пока `uvicorn` запущен) прогони сенсоры:
   - `.\backend\.venv\Scripts\ruff.exe format --check backend`
   - `.\backend\.venv\Scripts\ruff.exe check backend`
   - `.\backend\.venv\Scripts\mypy.exe --config-file backend\pyproject.toml backend\app backend\scripts\load_test_3_accounts.py backend\scripts\run_evals.py backend\scripts\run_quality_passport.py`
   - `.\backend\.venv\Scripts\pytest.exe backend\tests -q` (`268 passed`, включает периметр безопасности этапа 4, лестницу подсказок `SMARTER`, «Подтверждённый вклад» `ArtifactVersionInfo`, `review_trigger` в `OverviewModuleOut`, `GET /api/v1/projects/{project_id}/recap`, проектный поиск `GET /api/v1/search?project_id=...`, `agent-brief`, поля обещаний `ReviewImprovementItem`, `build_sha`/`llm_model` в `/health` и `/admin/metrics`, миграцию `0010_backlog_result_and_cycle_time` с `result_url` (`http/https`) и медианой `cycle_time`, унифицированные `409 DRAFT_STALE` `base_revisions`/`current_revisions`, оговорку об ограниченности выборки из одного материала и автотесты `run_quality_passport.py`)
   - `.\backend\.venv\Scripts\python.exe backend\scripts\run_evals.py --provider mock --cases E01,E02,E03,E04,E05,E06,E07,E08,E11,E12` и `.\backend\.venv\Scripts\python.exe backend\scripts\run_quality_passport.py --provider mock --repeats 3`
   - `hurl --test backend\tests\smoke.hurl` (`20/20`) + `alembic upgrade head && alembic check` (`0010`) + `.\scripts\check-scope.ps1`
