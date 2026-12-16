# 0005. Контракт JSON-first и шлюз ИИ-провайдеров

> [!NOTE]
> Уточняет транспортную часть и выбор LLM-шлюза относительно [ADR 0002](0002-backend-stack.md). Детальные схемы описаны в [contracts/backend-ai.md](../../contracts/backend-ai.md).

- **Статус:** принято
- **Дата:** 2026-12-05
- **Затронутые роли:** backend, frontend, ai

## Контекст

`AgentRunner` должен поддерживать 10 режимов PDLC, multi-target HITL («✓ Применить»), 5 read-tools без утечки PII, строгую slice-проверку цитат и работу команд 5–7 человек поверх однопоточного Sber GigaChat PERS (где тяжёлые `LangChain` / `gigachat` SDK конфликтуют с `Python 3.14` и `Semaphore(1)`).

## Решение

Выбран тонкий **`AgentRunner` поверх `httpx` + JSON-first** без `LangChain` и сторонних LLM SDK:
- разделены `app/agent/` (цикл шагов, 5 read-tools в `nonce`-обёртках, `validate_draft`, `agent_runs`) и `app/llm/` (`mock`, `gigachat` с OAuth/CA Минцифры/`Semaphore(1)`/`cooldown=2.0s`, усл. `openai_compat` Cloud.ru);
- `messages[0]` (`system-v2.1.txt`) неизменен ради кэша `X-Session-ID`, стили тренера и данные передаются вне префикса;
- `max_model_requests = 4` (включая до `2` попыток JSON-ремонта), дедлайн хода `60 с`, `LLM_MAX_TOKENS = 2200`;
- идемпотентность `(dialog_id, author_user_id, client_message_id)`, максимум 1 активный ход `running` на диалог и атомарный `apply` через `BEGIN IMMEDIATE` с `409 DRAFT_STALE`.

## Последствия

- Прозрачный контроль семафора, дедлайна, цитат и Output Guard во всех провайдерах.
- Потоковый SSE, `PostgreSQL + pgvector`, `FTS5`/`search_materials` и `project_memory` вынесены в Post-MVP.
