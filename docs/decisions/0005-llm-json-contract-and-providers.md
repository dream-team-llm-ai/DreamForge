# 0005. Контракт JSON-first для ИИ-агента и шлюз провайдеров (GigaChat PERS → Cloud.ru)

> [!NOTE]
> ADR о протоколе взаимодействия с ИИ-агентом, инструментах и провайдерах модели (Экватор 05.12.2026 → Финал). Частично заменяет транспортную часть (ранний SSE-поток) и выбор единственного провайдера в принятом [ADR 0002](0002-backend-stack.md). Обновлён 05.12.2026 по итогам архитектурного аудита, исследования первоисточников (Deep Research), согласования 5 пунктов с `@salkaroo` и проведённого 6-пробного живого `PERS-spike` (на Python 3.14.7 + `httpx 0.29.0`).

- **Статус:** предложено
- **Дата:** 2026-12-05
- **Затронутые роли:** backend, frontend, ai

## Контекст

Принятый [ADR 0002](0002-backend-stack.md) заложил потоковый SSE-чат через внешний OpenAI-compatible API. После анализа пакета AI-инженера, актуальных 17 экранов на странице «К разработке» (`1280×732`, включая «Вход» `288:2`, клиентские «ИИ-тренер — выбор инструмента» `303:2` и «Теория — ИКР» `316:26`) + 4 ранних hi-fi фреймов `1440×1024` на странице «Черновик» (`294:2`) в Figma, утверждения стека frontend (**React + TypeScript + Vite SPA**), требования реализовать **полноценного ИИ-агента** (а не линейную LLM-цепочку) и исследования первоисточников выявлены ключевые ограничения:

1. **Полноценный агент + HITL («✓ Применить»):** интерфейс ожидает в одном ходе ответ, наводящие вопросы, наблюдаемые шаги `agent_steps` и валидный черновик `draft` (подтверждаемый пользователем с проверкой `base_revisions_json` / `409 DRAFT_STALE`). При этом для проверки реальной агентности тексты материалов нельзя заранее инжектить в контекст — модель должна сама выбирать чтение по лёгкому каталогу `available_materials`.
2. **Особенности прямого Sber GigaChat PERS (Этап 1):** рабочий хост `https://api.giga.chat/v1`, OAuth `:9443/api/v2/oauth` (`expires_at` нормализуется из мс/с), ровно `1` поток на аккаунт (`asyncio.Semaphore(1)`), сертификаты Минцифры (`Root` + `Sub CA`), `messages[0]` строго неизменный `system`, нативный `functions` + `functions_state_id`, отсутствие гарантии OpenAI `json_object`, а также несовместимость `gigachat 0.2.4` / `pydantic.v1` / `langchain-gigachat` с `Python 3.14` и `Semaphore(1)`.
3. **Масштабирование на Cloud.ru (Этап 2 — Финал):** миграция на OpenAI-compatible `https://foundation-models.api.cloud.ru/v1` (`ai-sage/GigaChat3-10B-A1.8B`, `ai-sage/GigaChat3.5-432B-A28B`, `deepseek-ai/DeepSeek-V4-Flash`, до 20 параллельных запросов на орг.) должна проходить без переписывания ядра агента и контракта UI.

## Варианты

1. **Тяжёлые фреймворки (`LangChain` + `langchain-gigachat` / `gigachat` SDK) с этапа PERS**
   - *Плюсы:* готовые абстракции цепочек.
   - *Минусы:* дефект `pydantic.v1` на Python 3.14 (`gigachat#89`), баги structured output (`#73`, `#39`), скрытые ретраи SDK, ломающие `Semaphore(1)` и аудит, несовместимый `httpx2` и смешение транспорта OAuth/CA.
2. **Тонкий `AgentRunner` поверх `httpx==0.29.0` + JSON-first (с переходом к SSE в Sprint 2 и оценкой `PydanticAI` к Финалу в Sprint 3) (выбран и согласован с `@salkaroo`)**
   - *Плюсы:* чистый контроль `Semaphore(1)`, `retries=0` в транспорте (`401` refresh логируется отдельно, но входит в дедлайн), `max_model_requests = 3` (1: нативный `functions` с `arguments` типа `dict`, 2: ответ с `function_call="none"` + кэш `X-Session-ID` до 94.5% и опциональный `json_schema` `200 OK`, 3: резервный repair после `validate_draft`), единый дедлайн **`60 с`**, **`GIGACHAT_CANCEL_COOLDOWN_SEC = 2.0`**, защита через nonce-разделители и `agent_runs`/`agent_steps`/`ai_call_logs`. Подмена одного `LLMProvider` выводит на Cloud.ru (в Sprint 3), а поверх тех же `AgentStreamEvent` подключается SSE в Sprint 2.
   - *Минусы:* до подключения SSE в Sprint 2 Vite-клиент ждёт завершённый JSON или поллит при `409 GENERATION_IN_PROGRESS` после F5 (клиентский таймаут `>= 75 с`).

## Решение

1. **Закрепить протокол JSON-first + агентный runtime `AgentRunner` (~350 строк на `httpx==0.29.0`) без `LangChain` и `gigachat` SDK на этапе PERS (согласовано с `@salkaroo`).** Переход на потоковый SSE (`AgentStreamEvent` с `Last-Event-ID`) выполняется в **Sprint 2**, а миграция на Cloud.ru (`ADR 0004`) с оценкой `PydanticAI` / `LangGraph` — в **Sprint 3** (к Финалу).
2. **Разделить доменное ядро `app/agent/` и транспорт `app/llm/`:**
   - стартовый контекст содержит только лёгкий каталог `available_materials` (без текстов); read-tools (`get_materials`, `search_materials`, `get_artifact`) оборачивают выдачу в nonce-разделители; локальный `validate_draft` проверяет схему, `cited_source_ids` и diff-гард списков *(полный цикл подключается в Sprint 1; на Stage 1 работает `MockLLMProvider` через `services/trainer.py` + `llm/parser.py`)*;
   - лимит **`max_model_requests = 3`** (`401` refresh не расходует логические шаги, но входит в общий дедлайн), единый дедлайн **`60 с`**, нативный гибридный Sber `functions` (`https://api.giga.chat/v1` — единственный хост с линейкой `GigaChat-3-*`) + `functions_state_id` (`function_call="none"` + `X-Session-ID` на Шаге 2) подтверждён в `PERS-spike` (запасной fallback: JSON-роутер);
   - провайдеры: `gigachat` (`https://api.giga.chat/v1`, `Semaphore(1)`, `cooldown=2.0s` — подключается в Sprint 1), `mock` (сценарный адаптер + `pytest` в Stage 1), `openai_compat` (Cloud.ru `Semaphore(16)` к Финалу в Sprint 3);
   - транзакционный HITL: композитный `base_revisions_json` снимается при сборке контекста; `apply` исполняется в одной транзакции `BEGIN IMMEDIATE` (`409 DRAFT_STALE`).
3. **Инфраструктурная база (совместно с ADR 0002):** `Python 3.12` в VPS/CI (локально 3.12 или 3.14 с `fastapi>=0.165.0`, `pydantic>=2.14.0` — проверено на `3.14.7`), `SQLAlchemy 2.x (async)`, `SQLite WAL` (`--workers 1`) на Stage 1 + **FTS5** и Alembic в Sprint 1 → `PostgreSQL + asyncpg + pgvector` в Sprint 3, `pwdlib[argon2]`, `PyJWT`.

## Последствия

- **Для `backend`:** 6-пробный `PERS-spike` пройден (TLS Минцифры, OAuth, `api.giga.chat/v1`, `functions` + `json_schema`, кэш 94.5%, `cooldown=2.0s`), база Stage 1 (`mock` + `21` HTTP-операция `/api/v1`) реализована в `main`; контур `app/agent/` + `gigachat.py` реализуется в **Sprint 1**.
- **Для `frontend` (React + TypeScript + Vite SPA):** стабильные DTO в `/openapi.json`, обязательный `expected_version` в `PUT`, `agent_steps` с Redaction, polling при `409 GENERATION_IN_PROGRESS` после F5 (таймаут `>= 75 с`) и плавный апгрейд до SSE в Sprint 2.
- **Для `ai` (`@salkaroo`):** все 5 пунктов согласованы; `@salkaroo` обновляет промпты v2.1 под инструменты и каталог `available_materials`, `E01–E10` (`100%` security/infra, **`3/3` в PR** и **`>= 9/10` перед миграцией на Cloud.ru** + рубрики `R1–R5`), оформляет `ADR 0004` и заливает канон в `ai/prompts/` на `dev/docs`.
