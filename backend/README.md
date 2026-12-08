# Backend (`backend/`)

> [!NOTE]
> Рабочая папка роли `backend` (@Gupkagrop) в ветке `dev/backend`. Правила для ИИ-агента — в [AGENTS.md](AGENTS.md).

- **Задачи:** [Доска Miro (задачи команды)](https://miro.com/app/board/uXjVEHRi8WA=/)
- **Документация и решения:**
  - Единый план архитектуры и реализации по этапам/спринтам: [docs/backend-architecture-and-plan.md](docs/backend-architecture-and-plan.md)
  - Пакет для AI-инженера: [docs/ai-engineer-package-v2.md](docs/ai-engineer-package-v2.md)
  - Стек: [ADR 0002](../docs/decisions/0002-backend-stack.md) (принято) + проект [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md) (`JSON-first + AgentRunner + Sber GigaChat PERS → Cloud.ru`, предложено)
  - Согласованный контракт с AI (`backend` + `ai` 05.12): [contracts/backend-ai.md](../contracts/backend-ai.md)
  - OpenAPI-контракт для frontend (`29` операций `/api/v1` на Волне 1.1 с 100% обратной совместимостью прежних `21` операций Stage 1; расширяется дальше в Волне 2 до заморозки `11.12`): [contracts/openapi.json](../contracts/openapi.json)

## Быстрый старт (Волна 1.2 — `mock` / `gigachat`)

1. Подготовь окружение из [`.env.example`](.env.example) в `backend/.env`: задай уникальный `JWT_SECRET` (минимум 32 байта UTF-8, без префиксов `change-me*`/`placeholder*`) и оставь `LLM_PROVIDER=mock` для локальной разработки без ключа (или задай `LLM_PROVIDER=gigachat`, `GIGACHAT_AUTH_KEY`, `GIGACHAT_MODEL=GigaChat-2-Pro` и при необходимости `GIGACHAT_CA_BUNDLE`), `LLM_ENV=dev`.
2. Локально примени миграции Alembic, заполни демо-базу («Сканер подписок» + `M01`) и запусти сервер строго в 1 воркер **именно из папки `backend/`** (чтобы корректно импортировался пакет `app` и создавалась локальная относительная БД `./dreamforge.sqlite`):
   ```powershell
   Push-Location backend
   .\.venv\Scripts\alembic.exe upgrade head
   .\.venv\Scripts\python.exe -m app.seed
   .\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000 --workers 1
   ```
   *(Команда `python -m app.seed` идемпотентна — безопасна при повторном локальном запуске в `LLM_ENV=dev`.)*
3. Во втором терминале из корня репозитория (пока `uvicorn` из шага 2 запущен) проверь все 7 локальных сенсоров:
   - `.\backend\.venv\Scripts\ruff.exe format --check backend`
   - `.\backend\.venv\Scripts\ruff.exe check backend`
   - `.\backend\.venv\Scripts\mypy.exe --config-file backend\pyproject.toml backend\app backend\scripts\load_test_3_accounts.py backend\scripts\run_evals.py`
   - `.\backend\.venv\Scripts\pytest.exe backend\tests -q` (`129` тестов) + `.\backend\.venv\Scripts\python.exe backend\scripts\run_evals.py --provider mock --cases E01,E02,E04,E08` + `hurl --test backend\tests\smoke.hurl` + `alembic upgrade head` + `alembic check` + `.\scripts\check-scope.ps1`

> [!NOTE]
> Инфраструктура CI (`.github/workflows/ci.yml`, `PR #62`) и деплой на VPS (`Docker + Caddy`, `PR #63`) уже готовы: см. [deploy/README.md](../deploy/README.md) и нагрузочный скрипт [`load_test_3_accounts.py`](scripts/load_test_3_accounts.py). Волна 1 (`PR #62–#63`, `#67–#69`: Alembic, команды `5–7`, `320:3`, `AgentRunner`/PERS + Доказательство №1 `GigaChat-2-Pro` `4/4 PASS`) уже в `main`; далее в `10–11.12` (Волна 2 Шаги `2.1–2.2`) закрываются все `10` требований кейса и Backend API Freeze, а в `11–13.12` (конец Волны 2) выполняются VPS-доказательства №2–№3 гейта `9.12` и привязка `frontend`.
