# Зона backend (`backend/`)

> [!NOTE]
> Правила для агента backend-разработчика. Дополняют корневой [AGENTS.md](../AGENTS.md). Ветка: `dev/backend`.

Можно менять: всё, кроме `frontend/` и `team/status/frontend.md` (см. [team/scopes.conf](../team/scopes.conf)).

## Актуальный статус и источники истины

- **Текущий этап (`dev/fullstack`, Этапы 1–12 подготовлены к ручному коммиту → выкладка на VPS и пилоты `14–18.12`):** `21` таблица SQLite WAL / Alembic `0001–0009` (включая модерацию, почтовые коды, приглашения, объявления и ревизию материалов), `72` операции `/api/v1` на `54` путях ([contracts/openapi.json](../contracts/openapi.json)), все `10` режимов (включая 4-ступенчатую лестницу подсказок `SMARTER`), `AgentRunner` + `5` read-tools (`0 PII`), «Подтверждённый вклад» (`ArtifactVersionInfo`), серверный `review_trigger` (`OverviewModuleOut`), периметр безопасности Этапа 4, `242` `pytest` (`23` тест-модуля), `smoke.hurl 20/20`, `mock evals 10/10`, live `GigaChat-2-Pro` (закреплён для `LLM_PROVIDER=gigachat`). Далее: выкладка на VPS ([deploy/README.md](../deploy/README.md)) и пилоты `14–18.12` к защите `19.12` ([docs/backend-architecture-and-plan.md](docs/backend-architecture-and-plan.md)).
- **ИИ и деплой:** [docs/ai-engineer-package-v2.md](docs/ai-engineer-package-v2.md), [contracts/backend-ai.md](../contracts/backend-ai.md) (`backend` — редактор), [ADR 0002](../docs/decisions/0002-backend-stack.md), [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md), [deploy/README.md](../deploy/README.md).
- **HTTP-контракт:** [contracts/openapi.json](../contracts/openapi.json) (`72` операции на `54` путях). Изменения `/api/v1` сохраняют обратную совместимость и выгружаются отдельным коммитом `docs(contracts): ...` до мержа UI.
- **Промпты v2.1 (единый SSOT):** [data/prompts/](data/prompts/) — правят `backend` (`dev/backend`) и `ai` (`dev/ai`, `.txt/.json/.md`), без дублирования в `ai/prompts/`.
- **Перед коммитом:** все сенсоры из [backend/README.md](README.md), `alembic upgrade head && alembic check` при правках схемы и `.\scripts\check-scope.ps1`; секреты — только `.env.example`.
