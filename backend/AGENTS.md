# Зона backend (`backend/`)

> [!NOTE]
> Правила для агента backend-разработчика. Дополняют корневой [AGENTS.md](../AGENTS.md). Ветка: `dev/backend`.

Можно менять: всё, кроме `frontend/` и `team/status/frontend.md` (см. [team/scopes.conf](../team/scopes.conf)).

## Актуальный статус и источники истины

- **Текущий этап (`main 2b01d02`, Backend API Freeze):** `16` таблиц SQLite WAL / Alembic `0001–0004`, `46` маршрутов `/api/v1`, все `10` режимов и `10/10` требований кейса, `AgentRunner` + `5` read-tools (`0 PII`), `172` pytest, `smoke.hurl 20/20`, `mock 10/10`, live `GigaChat-2-Pro E01–E08 PASS`. Далее: Шаг `2.3` (до объединения: промпты `dev/ai`, стенд, решение по `IKR/Research`) → Шаг `2.4` до `14.12` (стыковка с `frontend` + реактивные фиксы до Feature Freeze) → полировка/VPS/пилот `14–18.12` ([docs/backend-architecture-and-plan.md](docs/backend-architecture-and-plan.md)).
- **ИИ и деплой:** [docs/ai-engineer-package-v2.md](docs/ai-engineer-package-v2.md), [contracts/backend-ai.md](../contracts/backend-ai.md) (`backend` — редактор), [ADR 0002](../docs/decisions/0002-backend-stack.md), [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md), [deploy/README.md](../deploy/README.md).
- **HTTP-контракт:** [contracts/openapi.json](../contracts/openapi.json) (`46` операций). Изменения `/api/v1` сохраняют обратную совместимость и выгружаются отдельным коммитом `docs(contracts): ...` до мержа UI.
- **Промпты v2.1 (единый SSOT):** [data/prompts/](data/prompts/) — правят `backend` (`dev/backend`) и `ai` (`dev/ai`, `.txt/.json/.md`), без дублирования в `ai/prompts/`.
- **Перед коммитом:** все сенсоры из [backend/README.md](README.md), `alembic upgrade head && alembic check` при правках схемы и `.\scripts\check-scope.ps1`; секреты — только `.env.example`.
