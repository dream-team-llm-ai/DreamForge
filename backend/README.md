# Backend (`backend/`)

> [!NOTE]
> Рабочая папка backend (`FastAPI`, `SQLAlchemy async`, `SQLite WAL`, `Alembic`, `AgentRunner`). Правила для ИИ-агента — в [AGENTS.md](AGENTS.md).

- **Задачи и контракты:** [Доска Miro](https://miro.com/app/board/uXjVEHRi8WA=/) · [contracts/backend-ai.md](../contracts/backend-ai.md) · [contracts/openapi.json](../contracts/openapi.json) (`73` операции на `55` путях) · [ADR 0002](../docs/decisions/0002-backend-stack.md) · [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md) · [VPS-деплой](../deploy/README.md)

## Быстрый старт и проверки

1. Подготовь `backend/.env` из [`.env.example`](.env.example) (`JWT_SECRET >= 32` байт, `LLM_PROVIDER=mock` или `gigachat` + `GIGACHAT_AUTH_KEY`, `LLM_ENV=dev`).
2. Миграции, сид и сервер из `backend/`:
   ```powershell
   Push-Location backend
   .\.venv\Scripts\alembic.exe upgrade head
   .\.venv\Scripts\python.exe -m app.seed
   .\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000 --workers 1
   ```
3. Сенсоры из корня репозитория:
   - `.\backend\.venv\Scripts\ruff.exe format --check backend` и `.\backend\.venv\Scripts\ruff.exe check backend`
   - `.\backend\.venv\Scripts\mypy.exe --config-file backend\pyproject.toml backend\app backend\scripts\load_test_3_accounts.py backend\scripts\run_evals.py backend\scripts\run_quality_passport.py`
   - `.\backend\.venv\Scripts\pytest.exe backend\tests -q` (`283 passed`)
   - `.\backend\.venv\Scripts\python.exe backend\scripts\run_evals.py --provider mock --cases E01,E02,E03,E04,E05,E06,E07,E08,E11,E12` (`10/10 PASS`)
   - `.\backend\.venv\Scripts\python.exe backend\scripts\run_quality_passport.py --provider mock --repeats 3` (`PASS`)
   - `hurl --test backend\tests\smoke.hurl` (`20/20`, при запущенном `uvicorn`) · `.\scripts\check-scope.ps1`
