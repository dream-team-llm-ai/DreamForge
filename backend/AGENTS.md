# Зона backend (`backend/`)

> [!NOTE]
> Правила для агента backend-разработчика. Дополняют корневой [AGENTS.md](../AGENTS.md). Ветка: `dev/backend`.

Можно менять: всё, кроме `frontend/` и `team/status/frontend.md` (см. [team/scopes.conf](../team/scopes.conf)).

## Актуальная спецификация и план

Единый актуальный план архитектуры и дорожной карты (**`Stage 1` + `PR #62–#63`, `PR #67` Волна `1.1` в `main`; Шаг `1.2` на `dev/backend`**: `12` таблиц SQLite WAL / Alembic `0001–0002`, `29` маршрутов `/api/v1`, `AgentRunner`/`LLMGateway`/`GigaChatProvider`/`S4` ч.2/`run_evals.py`, `129` тестов, live `GigaChat-2-Pro` `4/4 PASS` в `in-process` evals, `deploy/docker-compose.yml` под `GigaChat-2-Pro` → остались VPS-доказательства №2–№3 гейта `9.12` без UI → Волна 2 `10–11.12` все `10` требований и Backend API Freeze → `11–13.12` стыковка frontend и E2E до заморозки `13.12` → защита `19.12` → `Post-MVP`**) находится в `docs/backend-architecture-and-plan.md`, пакет AI-агента — в `docs/ai-engineer-package-v2.md`, инструкция VPS-деплоя (Docker + Caddy готовы в `PR #63`) — в [deploy/README.md](../deploy/README.md), CI — в [ci.yml](../.github/workflows/ci.yml) (`PR #62`). Миграции **Alembic** (`backend/alembic/`) обязательны при любом изменении схемы БД (`alembic upgrade head && alembic check`).

Ты **редактор** `contracts/backend-ai.md` (согласует `ai`).

## Правила и порядок источников истины

- **Приоритет источников истины:** для HTTP DTO и схем — [contracts/openapi.json](../contracts/openapi.json); для фактического поведения Stage 1 — реализованный код `backend/app/` и тесты `backend/tests/`; для календаря защиты `19.12` и Post-MVP — [docs/backend-architecture-and-plan.md](docs/backend-architecture-and-plan.md) и ADR.
- Код пишется в `backend/` только после принятия ADR о стеке.
- Контракт для frontend фиксируется в `contracts/` (через автогенерируемый `contracts/openapi.json` в Stage 1); изменения — отдельным коммитом и с записью в status.
- Промпты v2.1: редакционный канон (SSOT) ведётся в `ai/prompts/` (`dev/docs`), а в `backend/data/prompts/` поставляется runtime-копия для Docker/VPS.
- Изменения `/api/v1` сохраняют обратную совместимость; при добавлении/изменении эндпоинта первым вливается PR `dev/backend → main` с обновлённым [contracts/openapi.json](../contracts/openapi.json) (отдельный коммит `docs(contracts): ...`), чтобы при привязке UI в середине–конце Волны 2 (`11–13.12`) у `dev/frontend` уже был замороженный контракт (`7.12` — промежуточный, `11.12` — Backend API Freeze).
- Перед коммитом прогонять детерминированные сенсоры из [backend/README.md](README.md) (`ruff format --check`, `ruff check`, `mypy --config-file backend\pyproject.toml backend\app backend\scripts\load_test_3_accounts.py backend\scripts\run_evals.py`, `pytest backend\tests -q`, `python backend\scripts\run_evals.py --provider mock --cases E01,E02,E04,E08`, `alembic upgrade head && alembic check` при правках схемы, `hurl --test backend\tests\smoke.hurl` при правках HTTP/БД, `.\scripts\check-scope.ps1`).
- Секреты — только `.env.example`.
