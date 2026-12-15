# Зона backend (`backend/`)

> [!NOTE]
> Правила для агента backend-разработчика. Дополняют корневой [AGENTS.md](../AGENTS.md). Ветка: `dev/backend`.

Можно менять: всё, кроме `frontend/` и `team/status/frontend.md` (см. [team/scopes.conf](../team/scopes.conf)).

## Актуальный статус и источники истины

- **Текущий этап (`dev/fullstack`, Этапы 1–4 пост-аудита поверх `5f80440` → выкладка и пилоты к защите `19.12`):** `21` таблица SQLite WAL / Alembic `0001–0010` (`0010_backlog_result_and_cycle_time`: `result_url`, `started_at`, `completed_at`), `73` операции `/api/v1` на `55` путях ([contracts/openapi.json](../contracts/openapi.json)), все `10` режимов (включая лестницу `SMARTER` и оговорку ограниченности выборки из одного интервью в `research_analysis-v2.txt`), `AgentRunner` + `5` read-tools (`0 PII`), «Подтверждённый вклад» (`ArtifactVersionInfo`), серверный `review_trigger` и честная медиана `cycle_time` (`todo → in_progress → done`), персональный recap `GET /api/v1/projects/{project_id}/recap`, проектный поиск `GET /api/v1/search?project_id=...`, `agent-brief`, проверка обещаний ретроспективы `ReviewImprovementItem`, унифицированные `409 DRAFT_STALE` (`base_revisions`/`current_revisions`), `build_sha`/`llm_model` в `/health` и `/admin/metrics`, `268` `pytest` (`25` тест-модулей), `smoke.hurl 20/20`, `mock evals 10/10`, «Паспорт качества тренера» ([`run_quality_passport.py`](scripts/run_quality_passport.py), отчёт [docs/product/trainer-quality-passport.md](../docs/product/trainer-quality-passport.md)), live `GigaChat-2-Pro` (закреплён для `LLM_PROVIDER=gigachat`). Далее: выкладка на VPS ([deploy/README.md](../deploy/README.md)) и пилоты к защите `19.12` ([docs/backend-architecture-and-plan.md](docs/backend-architecture-and-plan.md)).
- **ИИ и деплой:** [docs/ai-engineer-package-v2.md](docs/ai-engineer-package-v2.md), [contracts/backend-ai.md](../contracts/backend-ai.md) (`backend` — редактор), [ADR 0002](../docs/decisions/0002-backend-stack.md), [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md), [deploy/README.md](../deploy/README.md).
- **HTTP-контракт:** [contracts/openapi.json](../contracts/openapi.json) (`73` операции на `55` путях). Изменения `/api/v1` сохраняют обратную совместимость и выгружаются отдельным коммитом `docs(contracts): ...` до мержа UI.
- **Промпты v2.1 (единый SSOT):** [data/prompts/](data/prompts/) — правят `backend` (`dev/backend`) и `ai` (`dev/ai`, `.txt/.json/.md`), без дублирования в `ai/prompts/`.
- **Перед коммитом:** все сенсоры из [backend/README.md](README.md), `alembic upgrade head && alembic check` при правках схемы и `.\scripts\check-scope.ps1`; секреты — только `.env.example`.
