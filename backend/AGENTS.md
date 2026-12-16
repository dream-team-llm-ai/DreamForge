# Зона backend (`backend/`)

> [!NOTE]
> Правила для агента backend-разработчика. Дополняют корневой [AGENTS.md](../AGENTS.md). Ветка: `dev/backend`.

Можно менять: всё, кроме `frontend/` и `team/status/frontend.md` (см. [team/scopes.conf](../team/scopes.conf)).

## Актуальный статус и источники истины

- **Контур:** `21` таблица SQLite WAL / Alembic `0001–0010` (`0010_backlog_result_and_cycle_time`), `73` операции `/api/v1` на `55` путях ([contracts/openapi.json](../contracts/openapi.json)), `AgentRunner` (`MAX_MODEL_REQUESTS=4`, `MAX_JSON_REPAIR_ATTEMPTS=2`, `LLM_MAX_TOKENS=2200`, `GigaChat-2-Pro` с 1 транзиентным retry, 3 стиля `TrainerStyle`), строгие slice-цитаты, `0 PII`, Output Guard, `recap`, RU-поиск `search_normalize` и [Caddyfile](../deploy/Caddyfile).
- **ИИ и деплой:** [contracts/backend-ai.md](../contracts/backend-ai.md), [ADR 0002](../docs/decisions/0002-backend-stack.md), [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md), [deploy/README.md](../deploy/README.md), [trainer-quality-passport.md](../docs/product/trainer-quality-passport.md).
- **Промпты v2.1 (единый SSOT):** [data/prompts/](data/prompts/) — правят `backend` и `ai` (`.txt/.json/.md`).
- **Инварианты:** обратно совместимый `/api/v1`, при правке схем/DTO обновлять `contracts/openapi.json` (`python -m app.export_openapi`), `alembic upgrade head && alembic check`, сенсоры из [backend/README.md](README.md) и `.\scripts\check-scope.ps1`. Секреты — только `.env.example`.
