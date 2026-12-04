# 0005. Контракт JSON-first для ИИ-агента и шлюз провайдеров (GigaChat PERS → Cloud.ru)

> [!NOTE]
> ADR о протоколе взаимодействия с ИИ-агентом, инструментах и провайдерах модели (Экватор 05.12.2026 → Финал). Частично заменяет транспортную часть (ранний SSE-поток) и выбор единственного провайдера в принятом [ADR 0002](0002-backend-stack.md). Обновлён 05.12.2026 по итогам архитектурного аудита и исследования первоисточников (Deep Research).

- **Статус:** предложено
- **Дата:** 2026-12-05
- **Затронутые роли:** backend, frontend, ai

## Контекст

Принятый [ADR 0002](0002-backend-stack.md) заложил потоковый SSE-чат через внешний OpenAI-compatible API. После анализа пакета AI-инженера, актуальных 14 экранов `1280×732` + 4 hi-fi фреймов `1440×1024` в Figma, утверждения стека frontend (**React + TypeScript + Vite SPA**), требования реализовать **полноценного ИИ-агента** (а не линейную LLM-цепочку) и исследования первоисточников выявлены ключевые ограничения:

1. **Полноценный агент + HITL («✓ Применить»):** интерфейс ожидает в одном ходе ответ, наводящие вопросы, наблюдаемые шаги `agent_steps` и валидный черновик `draft` (подтверждаемый пользователем с проверкой `base_revisions_json` / `409 DRAFT_STALE`). При этом для проверки реальной агентности тексты материалов нельзя заранее инжектить в контекст — модель должна сама выбирать чтение по лёгкому каталогу `available_materials`.
2. **Особенности прямого Sber GigaChat PERS (Этап 1):** рабочий хост `https://api.giga.chat/v1`, OAuth `:9443/api/v2/oauth` (`expires_at` нормализуется из мс/с), ровно `1` поток на аккаунт (`asyncio.Semaphore(1)`), сертификаты Минцифры (`Root` + `Sub CA`), `messages[0]` строго неизменный `system`, нативный `functions` + `functions_state_id`, отсутствие гарантии OpenAI `json_object`, а также несовместимость `gigachat 0.2.4` / `pydantic.v1` / `langchain-gigachat` с `Python 3.14` и `Semaphore(1)`.
3. **Масштабирование на Cloud.ru (Этап 2 — Финал):** миграция на OpenAI-compatible `https://foundation-models.api.cloud.ru/v1` (`ai-sage/GigaChat3-10B-A1.8B`, `ai-sage/GigaChat3.5-432B-A28B`, `deepseek-ai/DeepSeek-V4-Flash`, до 20 параллельных запросов на орг.) должна проходить без переписывания ядра агента и контракта UI.

## Варианты

1. **Тяжёлые фреймворки (`LangChain` + `langchain-gigachat` / `gigachat` SDK) с этапа PERS**
   - *Плюсы:* готовые абстракции цепочек.
   - *Минусы:* дефект `pydantic.v1` на Python 3.14 (`gigachat#89`), баги structured output (`#73`, `#39`), скрытые ретраи SDK, ломающие `Semaphore(1)` и аудит, несовместимый `httpx2` и смешение транспорта OAuth/CA.
2. **Тонкий `AgentRunner` поверх `httpx==0.29.0` + JSON-first (с переходом к `PydanticAI` / SSE на Финале) (выбран)**
   - *Плюсы:* чистый контроль `Semaphore(1)`, `retries=0` в транспорте (`401` refresh отдельно), `max_model_requests = 3` (1: `functions`, 2: ответ, 3: резервный repair после `validate_draft`), дедлайн `75–90 с`, `GIGACHAT_CANCEL_COOLDOWN_SEC`, защита через nonce-разделители и `agent_runs`/`agent_steps`/`ai_call_logs`. Подмена одного `LLMProvider` выводит на Cloud.ru, а поверх тех же `AgentStreamEvent` подключается SSE на Финале.
   - *Минусы:* до подключения SSE на Финале Vite-клиент ждёт завершённый JSON или поллит при `409 GENERATION_IN_PROGRESS` после F5 (клиентский таймаут `>= 105 с`).

## Решение

1. **Закрепить протокол JSON-first + агентный runtime `AgentRunner` (~350 строк на `httpx==0.29.0`) без `LangChain` и `gigachat` SDK на этапе PERS.** Переход на `PydanticAI` (`2.78.0`) / `LangGraph` и потоковый SSE (`AgentStreamEvent` с `Last-Event-ID`) выполняется на этапе Финала после миграции на Cloud.ru (подтверждается в `ADR 0004`).
2. **Разделить доменное ядро `app/agent/` и транспорт `app/llm/`:**
   - стартовый контекст содержит только лёгкий каталог `available_materials` (без текстов); read-tools (`get_materials`, `search_materials`, `get_artifact`) оборачивают выдачу в nonce-разделители; локальный `validate_draft` проверяет схему, `cited_source_ids` и diff-гард списков;
   - лимит **`max_model_requests = 3`** (отдельно от `401` refresh), дедлайн **`75–90 с`**, гибридный Sber `functions` + `functions_state_id` (`function_call="none"` + `X-Session-ID` на Шаге 2) с fallback на JSON-роутер по итогам `PERS-spike`;
   - провайдеры: `gigachat` (`https://api.giga.chat/v1`, `Semaphore(1)`), `mock` (сценарный агентный адаптер + `pytest`), `openai_compat` (Cloud.ru `Semaphore(16)` на Финал);
   - транзакционный HITL: композитный `base_revisions_json` снимается при сборке контекста; `apply` исполняется в одной транзакции `BEGIN IMMEDIATE` (`409 DRAFT_STALE`).
3. **Инфраструктурная база (совместно с ADR 0002):** `Python 3.12` в VPS/CI (локально 3.12 или 3.14 с `fastapi>=0.165.0`, `pydantic>=2.14.0`), `SQLAlchemy 2.x (async)`, `SQLite WAL + FTS5` (`--workers 1`) на Этапе 1 → `PostgreSQL + asyncpg + pgvector` на Финал, `pwdlib[argon2]`, `PyJWT`.

## Последствия

- **Для `backend`:** предсказуемый, тестируемый в `mock` контур `app/agent/` + `app/llm/`, совместимость с Windows 3.14 и Linux 3.12, единые таблицы `agent_runs`/`agent_steps`/`ai_call_logs` (OTel GenAI) и обязательный 6-пробный `PERS-spike` до кода.
- **Для `frontend` (React + TypeScript + Vite SPA):** стабильные DTO в `/openapi.json`, обязательный `expected_version` в `PUT`, `agent_steps` с Redaction, polling при `409 GENERATION_IN_PROGRESS` после F5 и плавный апгрейд до SSE на Финале.
- **Для `ai` (`@salkaroo`):** обновление промптов v2.1 под инструменты и каталог `available_materials`, `E01–E10` (вкл. `pass^3 >= 85%` и педагогические рубрики `R1–R5` при миграции на Cloud.ru), оформление `ADR 0004` и заливка канона в `ai/prompts/` на `dev/docs`.
