# 0002. Выбор стека backend

- **Статус:** принято
- **Дата:** 2026-12-02
- **Затронутые роли:** backend, frontend, ai

## Контекст

Требуется модульный монолит backend для авторизации (JWT), хранения проектов/артефактов/диалогов и интеграции с LLM API с автогенерацией OpenAPI для `frontend`.

## Решение

Выбран стек **Python 3.12+ + FastAPI + Pydantic v2 + SQLAlchemy (async) + SQLite WAL (`--workers 1`)**:
- `fastapi`, `uvicorn[standard]`, `pydantic>=2`, `pydantic-settings`;
- `sqlalchemy>=2`, `aiosqlite` (`WAL`, `busy_timeout=5000`, `foreign_keys=ON`) и `Alembic`;
- `pwdlib[argon2]`, `PyJWT`, `httpx`, `pytest`, `mypy --strict`, `ruff`.

Транспортная часть и провайдеры ИИ уточнены в [ADR 0005](0005-llm-json-contract-and-providers.md).

## Последствия

- Единый язык с AI-контуром (`Python`), строгая типизация DTO и лёгкий переход на PostgreSQL в Post-MVP.
- SQLite требует одного воркера (`--workers 1`) и применения миграций через `alembic upgrade head`.
