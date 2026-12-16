# Журнал: Backend (`dev/backend`)

> [!NOTE]
> Архивная сводка роли `backend`. Текущая общая работа и свежий статус ведутся в [fullstack.md](fullstack.md); длинная история сохранена в Git.

## Итог по состоянию в `main` / `dev/fullstack`

- **Сделано:** реализованы HTTP-контракт `/api/v1` (`73` операции на `55` путях в [contracts/openapi.json](../../contracts/openapi.json)), схема SQLite WAL (`21` таблица, миграции `0001–0010`), `AgentRunner` + `5` read-tools (`0 PII`, `nonce`) + `validate_draft`, промпты `v2.1` ([backend/data/prompts/](../../backend/data/prompts/)), `GigaChat-2-Pro` с транзиентным retry, `TrainerStyle` (`autonomous`/`coach`/`consultant`), `recap`, `cycle_time`, RU-поиск и `run_quality_passport.py`.
- **Контракты/решения:** [ADR 0002](../../docs/decisions/0002-backend-stack.md), [ADR 0004](../../docs/decisions/0004-llm-selection.md), [ADR 0005](../../docs/decisions/0005-llm-json-contract-and-providers.md), [contracts/backend-ai.md](../../contracts/backend-ai.md).
- **Дальше:** релизная синхронизация и защита `19.12`.
