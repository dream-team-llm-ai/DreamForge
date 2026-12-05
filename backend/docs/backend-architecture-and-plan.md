# DreamForge Backend — структура, архитектура и план реализации

> [!NOTE]
> Техническая спецификация и пошаговый план реализации `backend` (ветка `dev/backend`, роль `@Gupkagrop`). Выровнена по принятому стеку [ADR 0002](../../docs/decisions/0002-backend-stack.md), проекту [ADR 0005](../../docs/decisions/0005-llm-json-contract-and-providers.md), макету Figma (17 экранов на странице «К разработке» `1280×732` + 4 ранних hi-fi фрейма `1440×1024` на странице «Черновик» `294:2`), скорректированному пакету AI-инженера ([ai-engineer-package-v2.md](ai-engineer-package-v2.md)) и фактическому коду Stage 1 в `main`.

---

## 1. Технологический стек, провайдеры и инварианты

- **Архитектура:** модульный монолит (один сервис FastAPI с однонаправленной зависимостью слоёв: `api/v1 → services → llm / storage → schemas / models`; в Sprint 1 добавляется слой `agent/`).
- **Стек и совместимость (ADR 0002 + Deep Research + проверка `.venv` Python 3.14.7):** `Python >= 3.12` (закрепляем `3.12` в Docker/VPS/CI и `ruff target-version = "py312"`; локально `3.14.7`), `fastapi>=0.165.0`, `starlette>=1.10` (только `lifespan`, без `on_event`), `pydantic>=2.14.0`, `httpx==0.29.0` (без `gigachat` SDK и `pydantic.v1`), **точный пин `sqlalchemy[asyncio]==2.1.9`** в `backend/requirements.txt` (extra `[asyncio]` обязателен для установки `greenlet` на Python 3.14) + `aiosqlite` (`PostgreSQL + asyncpg + pgvector` в Sprint 3), `pytest-asyncio` (`asyncio_mode = "auto"`, фикстуры в `tests/conftest.py` явно инициализируют БД и входят в реальный `lifespan_context` при тестах через `httpx.ASGITransport`).
- **Интеграция с React + TypeScript + Vite (SPA):** `pwdlib[argon2]` (hash/verify строго через `run_in_threadpool`, т.к. Argon2 блокирует CPU на ~50–100 мс), `PyJWT` (`HS256`, `exp = 24 ч`, `JWT_SECRET >= 32` байт, `HTTPBearer`), `CORSMiddleware` с `CORS_ORIGINS` (`http://localhost:5173`, `http://127.0.0.1:5173`) и `expose_headers=["Retry-After"]`; dev-proxy Vite `/api → http://127.0.0.1:8000`; автогенерируемый `/openapi.json` → `contracts/openapi.json` со стабильными `operationId` (в Stage 1 отдаётся `AgentStepOut`, потоковый `AgentStreamEvent` подключается в Sprint 2). Статика `dist/` в prod раздаётся через Caddy с одного origin.
- **Надёжность SQLite WAL и `BEGIN IMMEDIATE`:** для `SQLAlchemy + aiosqlite` задаётся `isolation_level=None` у драйвера + `connect` listener выставляет строго по порядку `PRAGMA busy_timeout=5000;` → `PRAGMA foreign_keys=ON;`, `PRAGMA journal_mode=WAL;` включается при инициализации БД (`init_db`), пишущие операции используют явный контекстный менеджер `begin_immediate(...)` (без глобального `begin`-listener на `SELECT`), а согласованное чтение ленты диалога — `begin_read_snapshot(...)` (`BEGIN`). Пока Uvicorn в **1 воркер** (`--workers 1`), `apply_draft` дополнительно защищён процессным `asyncio.Lock`; короткие транзакции закрываются **до** ожидания очереди/LLM. На Stage 1 таблицы создаются через `create_all`, с Sprint 1 подключается Alembic.
- **Агентный runtime, безопасность и провайдеры (ADR 0005):**
  - **Stage 1 («База»)** в `main` реализован на `MockLLMProvider` с полной SQLite WAL-персистентностью, единым парсером и проверкой `cited_source_ids`; в **Sprint 1** подключается тонкий **`AgentRunner` (~350 строк) поверх `httpx==0.29.0`** без `LangChain` / `gigachat` SDK, бюджет **`max_model_requests = 3`** (`401` refresh в `60 с` дедлайне), ленивый каталог `available_materials` + `get_materials` / `search_materials` / `get_artifact` с nonce-обёрткой, локальный `validate_draft` с diff-гардом (черновик возвращается полем `draft` финального JSON без отдельного tool `propose_draft`), `agent_steps` с Redaction и плавный переход к гибридному SSE в **Sprint 2**.
  - Конфигурация окружения задаётся через `LLM_ENV` (`dev|prod`, без конфликта с `APP_ENV`; при `LLM_ENV=prod` `verify=False` запрещён), сертификаты Минцифры (`*.crt`/`*.cer`) хранятся **строго вне репозитория**; для публичного VPS (`Semaphore(1)` на PERS) включаются `REGISTRATION_ENABLED` / allowlist и дневной лимит ходов на пользователя. За единым шлюзом `LLMProvider` работают `mock`, `gigachat` (`https://api.giga.chat/v1`, `Semaphore(1)`, `GIGACHAT_CANCEL_COOLDOWN_SEC=2.0`) и (Sprint 3) `openai_compat` (Cloud.ru `Semaphore(16)`).
- **Проектные проверки:** `ruff check`, `ruff format --check`, `mypy`, `pytest`, `hurl` и `.\scripts\check-scope.ps1` (настраиваются в `backend/pyproject.toml`).

---

## 2. Матрица соответствия макету Figma («К разработке» 1280×732 + «Черновик» 1440×1024 → Backend → Этапы)

В файле Figma разделены две страницы: на **«К разработке»** (`0:1`) находятся **17 актуальных экранов `1280×732`** (фрейм `92:212` имеет высоту `1083`), а на **«Черновик»** (`294:2`) перенесены **4 ранних hi-fi экрана `1440×1024`** (именно в фреймах `1440` показаны `Эпик`, оценка в `SP` и рекомендации в `Спринте`). Все экраны наполнены единым примером **«Сканер подписок»**.

| № | Экран в Figma | Ключевые требования UI | Реализация на backend | Этап |
|---|---|---|---|---|
| 1 | **Регистрация** (`1:1356`) и **Вход** (`288:2`) | `Имя` *(для регистрации)*, `Почта` (домен не ограничивать), `Пароль (мин. 8 симв.)`, вход по паре email/пароль | `users`; `POST /auth/register`, `POST /auth/login`, `GET /auth/me` | **Stage 1 (готово)** |
| 2 | **Создание проекта** (`1:2684`) | `Название` (`title`) + `Описание (<= 500)`; список в сайдбаре (`Мой проект ▾`) | `projects`; `GET/POST/GET{id}/PATCH /projects` + автосоздание общего диалога *(автосоздание «Спринт 1» перенесено в Sprint 2)* | **Stage 1 (готово)** |
| 3 | **Онбординг** (`1:1803`, отрисован шаг 1) | Шаги `Идея` (+ чекбокс «пока нет идеи`), `Команда`, `Опыт`; флаг завершения | `projects.onboarding_json` (строки; `experience_level <= 1000`) + `onboarding_completed`; `PUT /projects/{id}/onboarding` | **Stage 1 (готово)** |
| 4 | **Обзор проекта** (`78:2`) | Блок «Рекомендованный шаг», прогресс 3 фаз (`Исследование`, `Проектирование`, `Разработка`) | `GET /projects/{id}/overview` (расчёт прогресса по `ikr`/`research_plan`/`smarter` в Stage 1; `canvas`/`story_map`/`backlog`/`sprint` динамически в Sprint 1–2) | **Stage 1 (готово)** |
| 5 | **ИИ-тренер** (`78:212`), **История** (`109:2`) и **Выбор инструмента** (`303:2`) | 4 стартовые карточки, список диалогов, выпадающее меню новой вкладки (`+`) и сворачивание сайдбара *(клиентский UI)*, чат в режиме `general` | `dialogs`, `messages`; `GET/POST /projects/{id}/dialogs`, `POST /dialogs/{id}/messages` | **Stage 1 (готово)** |
| 6 | **ИКР** (`1:708`) | 3 уровня ИКР + воронка + правая панель чата (вкладка «Теория» статична на frontend) | `artifacts (ikr)`, `GET /modules/ikr/dialog`, `GET/PUT /artifacts/ikr` | **Stage 1 (готово)** |
| 7 | **План исследования** (`92:212`) | 6 разделов: `Цели`, `Вопросы`, `Гипотезы` (`№ / Гипотеза / Способ проверки / Критерий`), `ЦА` (1 строка), `План проведения` (`Действие / Срок / Ответственный`), `Ожидаемые результаты`; в чате точечный патч элемента («Гипотеза 2» → «✓ Применить»), `Вопрос для размышления` (`questions`) и чип (`quick_replies`) | `artifacts (research_plan)`, `ai_drafts (scope="field" \| "full")` | **Stage 1 (готово)** |
| 8 | **SMARTER** (`124:2`) + **История** (`130:2`) | Прогресс **`1 из 7`**, 7 критериев с галочками (итог убран, `final_statement` опционален), точечная карточка **«✓ Применить»** на 1 критерий и история диалогов в правой панели | `artifacts (smarter)`, `dialogs`, `ai_drafts (scope="field")`, `POST /drafts/{id}/apply` | **Stage 1 (готово)** |
| 9 | **Бэклог продукта** (`92:842`; черновик `1440`: `294:359`) | Таблица задач (`Эпик`, `Тип`, `Приоритет`, `Статус`, `SP/часы`), клиентские фильтры | `backlog_items`; `GET/POST/PATCH/DELETE /projects/{id}/backlog` | **Sprint 1** |
| 10 | **Lean Canvas** (`92:422`; черновик `1440`: `294:906`) | 9 блоков Lean Canvas (кнопка «Заполнить с ИИ» = промпт в чат; `open_questions` нет) | `artifacts (canvas)`, поддерживается общим движком артефактов | **Sprint 2** |
| 11 | **User Story Map** (`92:632`; черновик `1440`: `294:684`) | Расхождение `1280` (`Роль→Цель→Задача`) и `1440` (`Активности→Задачи→Релизы`) | Согласовать единую схему с дизайнером до кодирования USM | **Sprint 2** |
| 12 | **Планирование спринта** (`92:1052`; черновик `1440`: `294:3`) | Цель, сроки, доступность (`SP`/`часы`), привязка задач из бэклога, план с ИИ, DoD, «Начать спринт» | `sprints` («Спринт 1» создаётся по умолчанию), `/tasks`, `/start`, расчёт ёмкости | **Sprint 2** |
| 13 | **Теория — ИКР** (`316:26`) | Статический справочник методологий по этапам PDLC *(пункт меню «Теория»)* | Клиентский статический справочник на frontend, CRUD на backend не нужен | **Stage 1 (клиентский UI)** |
| — | **Материалы** *(проектный контекст ИИ; в сайдбаре Figma пункт переименован в «Теория»)* | Текстовые заметки для проверки ссылок ИИ (`M01`/`R02`, кейсы 10/11); файлы — позже | `materials`; `GET/POST /projects/{id}/materials` + сид `M01` на старте | **Stage 1 (API готов; UI в Sprint 2)** |
| — | **Анализ (п.5)** и **Daily/Demo/Retro (п.9)** | На исходном слайде Экватора **зачёркнуты** (включая п.10 «Команды 5–7 чел») | Отложено; в Sprint 2–3 только если команда подтвердит возврат | **Отложено / Sprint 3** |

---

## 3. Выбор приоритетов после Stage 1 (Бэклог vs Canvas vs USM)

По итогам скоупа Экватора три модуля из развилки `?` (`Lean Canvas`, `User Story Map`, `Бэклог продукта`) были сознательно вынесены за предел Stage 1 и распределены на Sprint 1–2:
- **Приоритет Sprint 1 — `Бэклог продукта` (`backlog`):** при подготовке `Спринта` в Sprint 2 бэклог напрямую закрывает кнопку «+ Добавить из бэклога» и таблицу задач (`backlog_items` с версией `projects.backlog_version`).
- **Приоритет Sprint 2 — `Lean Canvas` (`canvas`):** движок `artifacts` + `persist_artifact_version` добавляет 9 текстовых списков минимальным расширением схемы.
- **`User Story Map` (`story_map`):** переносится на Sprint 2 после согласования единой структуры с дизайнером (`1280` `Роль→Цель→Задача` vs `1440` `Активности→Задачи→Релизы`).

---

## 4. Структура кода `backend/` и архитектура LLM-шлюза

```text
backend/
├── app/
│   ├── main.py                  # FastAPI, lifespan (SQLite PRAGMA + create_all), CORS, обработчики ошибок
│   ├── config.py                # Pydantic Settings (.env): БД, JWT, CORS, провайдеры LLM, лимиты и бюджет
│   ├── core/
│   │   ├── security.py          # pwdlib[argon2], PyJWT (24h, Bearer)
│   │   ├── errors.py            # Единые доменные ошибки {"error": {"code", "message", "details"}}
│   │   ├── concurrency.py       # Per-user asyncio.Lock (429 LLM_BUSY) + глобальный Semaphore (1 для GigaChat PERS)
│   │   └── logging.py           # Логирование без секретов/PII
│   ├── storage/
│   │   ├── database.py          # Async SQLAlchemy, WAL / busy_timeout=5000 / foreign_keys=ON, get_owned_project
│   │   └── models.py            # ORM-модели таблиц БД (UTCDateTime + partial unique)
│   ├── schemas/                 # Pydantic v2 схемы (auth, project, material, artifact, dialog; + backlog, sprint, AgentStreamEvent в Sprint 1–2)
│   ├── services/                # auth, project (+overview), material (+FTS5 в Sprint 1), artifact, trainer (+ backlog, sprint в Sprint 1–2)
│   ├── agent/                   # (Sprint 1) ИИ-агент (отвязан от LLM-транспорта)
│   │   ├── runner.py            # (Sprint 1) AgentRunner (~350 строк): max_model_requests=3, state machine (tool -> final -> repair)
│   │   ├── tools.py             # (Sprint 1) get_materials, search_materials, get_artifact, validate_draft (+diff-гард)
│   │   ├── memory.py            # (Sprint 2) Ленивый каталог available_materials, nonce-обёртка и project_memory
│   │   └── events.py            # (Sprint 1–2) Трассировка agent_runs/agent_steps и Redaction для UI (AgentStreamEvent)
│   ├── llm/                     # Адаптеры провайдеров + транспорт (возвращают только LLMResult)
│   │   ├── base.py              # LLMResult{text|function_call, functions_state_id, finish_reason, usage}; Protocol LLMProvider
│   │   ├── gigachat.py          # (Sprint 1) Прямой httpx (`api.giga.chat/v1`), OAuth :9443 (`expires_at`), CA Минцифры, Semaphore(1), cooldown
│   │   ├── openai_compat.py     # (Sprint 3) Cloud.ru (`foundation-models.api.cloud.ru/v1`), Semaphore(16)
│   │   ├── mock.py              # Сценарный агентный провайдер (с учетом project_title) + триггеры #timeout/#badjson/#refuse/#uncited_m01
│   │   ├── gateway.py           # (Sprint 1) Единый дедлайн 60с (вкл. 401 refresh), retries=0 в транспорте, ai_call_logs
│   │   ├── parser.py            # JSONDecoder.raw_decode + проверка хвоста + validate_envelope + diff-гард
│   │   └── prompts.py           # (Sprint 1) Загрузка data/prompts/ (`messages[0]` строго неизменный system для X-Session-ID кэша)
│   ├── api/
│   │   └── v1/                  # health, auth, projects, artifacts, materials, dialogs, drafts (+ backlog, sprints в Sprint 1–2)
│   ├── seed.py                  # Идемпотентный демо-сид («Сканер подписок» + M01) для локального старта
│   └── export_openapi.py        # Выгрузка contracts/openapi.json со стабильными operationId
├── data/
│   └── prompts/                 # Промпты v2 (system-v2.txt, 6 режимов) и тесты T01–T09 (v2.1 + E01–E10 в Sprint 1)
├── tests/
│   ├── conftest.py              # Принудительно mock + блок сокетов + временная SQLite WAL (lifespan_context) + AsyncClient
│   ├── test_health.py           # Wave 0: health, SQLite WAL, begin_read_snapshot, 422/413/500, SecretRedactingFilter, reaper
│   ├── test_parser.py           # JSONDecoder/validate_envelope/diff-гард списков
│   ├── test_openapi_snapshot.py # Сверка живого /openapi.json со снимком contracts/openapi.json (21 операция)
│   ├── test_auth_projects.py    # auth, PATCH (extra=forbid), онбординг, overview («Разработка»), материалы M01/R02
│   ├── test_artifacts_drafts.py # PUT version:0/409, сквозной ход message -> draft -> apply -> F5, дубли, STALE, отмена/#timeout/#badjson
│   ├── test_gigachat_oauth.py   # (Sprint 1) TokenManager (expires_at мс, 401 refresh) на httpx.MockTransport
│   └── smoke.hurl               # HTTP smoke-прогон против живого uvicorn --workers 1 --port 8000
├── .env.example                 # Только шаблон переменных (без реальных ключей и сертификатов)
├── pyproject.toml               # ruff, pytest, mypy
└── requirements.txt
```

**Правило границ `app/llm/`:** провайдер (`gigachat`, `openai_compat`, `mock`) отвечает **только** за транспорт и возвращает сырой `LLMResult`. Извлечение JSON, Pydantic-валидация, 1 repair-запрос и запись в `ai_call_logs` живут в `parser.py` и `gateway.py` единым образом для всех провайдеров.

---

## 5. Схема базы данных (SQLite WAL)

| Таблица | Колонки и ограничения | Ключевые детали |
|---|---|---|
| `users` *(Stage 1)* | `id (UUID PK)`, `name`, `email (UNIQUE)`, `password_hash`, `created_at` | Поля экрана «Регистрация» (пароль >= 8) |
| `projects` *(Stage 1)* | `id`, `owner_id (FK)`, `title`, `description`, `onboarding_json`, `onboarding_completed (BOOL)`, `backlog_version (INT)`, `next_material_no (INT DEFAULT 1)`, `created_at`, `updated_at` | При создании сразу создаёт диалог `general`; `next_material_no` даёт монотонные `M01`/`R01` (без сброса при удалении) |
| `artifacts` *(Stage 1)* | `id`, `project_id`, `module_type`, `status (not_started\|in_progress\|done)`, `current_version`, `data_json`, `updated_at`, `UNIQUE(project_id, module_type)` | `ikr`, `research_plan`, `smarter` (+ `canvas` / `story_map` в Sprint 2) |
| `artifact_versions` *(Stage 1)* | `id`, `artifact_id`, `version_number`, `data_json`, `source (manual\|ai_draft)`, `draft_id (FK nullable)`, `created_by`, `created_at`, `UNIQUE(artifact_id, version_number)` | История сохранений для `artifacts` (откат в Sprint 2) |
| `backlog_items` *(Sprint 1)* | `id`, `project_id`, `sprint_id (FK nullable)`, `title`, `item_type`, `priority`, `status`, `epic`, `assignee`, `estimate_hours`, `story_points`, `acceptance_criteria_json`, `position`, `created_at`, `updated_at` | Оба поля оценки (`estimate_hours`, `story_points`) опциональны; `epic` и статусы из Figma 1440 |
| `sprints` *(Sprint 2)* | `id`, `project_id`, `number`, `title`, `status (draft\|active\|completed)`, `goal`, `start_date`, `end_date`, `team_availability`, `capacity_unit (hours\|sp)`, `capacity_limit`, `implementation_plan_json`, `definition_of_done`, `version (INT)`, `updated_at` | Ёмкость рассчитывает `sprint_service` детерминированно; `version` используется для проверки `DRAFT_STALE` |
| `materials` *(Stage 1)* | `id`, `project_id`, `code`, `title`, `kind (note\|interview)`, `content`, `created_at`, `UNIQUE(project_id, code)` | Коды `M01`/`R01` по `projects.next_material_no`; виртуальная **FTS5**-таблица подключается в Sprint 1 |
| `dialogs` *(Stage 1)* | `id`, `project_id`, `module_type (nullable)`, `title`, `created_at`, `updated_at` | Поддерживает несколько диалогов на модуль (экран `SMARTER 130:2`); `null` — свободный чат «ИИ-тренера» |
| `messages` *(Stage 1)* | `id`, `dialog_id`, `role`, `mode`, `content`, `meta_json` (вкл. `turn_id` и `agent_steps` в Stage 1), `client_message_id`, `reply_to_id (FK messages nullable)`, `created_at`, `UNIQUE(dialog_id, client_message_id)`, `UNIQUE(reply_to_id)` | `reply_to_id` связывает вопрос и ответ для безопасного повтора после F5 |
| `ai_drafts` *(Stage 1)* | `id`, `project_id`, `dialog_id`, `message_id`, `mode`, `artifact_type`, `draft_scope (full\|field)`, `target_field`, `target_label`, `summary`, `base_revisions_json`, `patch_json`, `cited_source_ids_json`, `status (pending\|applying\|applied\|dismissed)`, `applied_ref_json`, `created_at` | `base_revisions_json` (например `{"artifact": 2}`) защищает от `409 DRAFT_STALE`; `applying` внутри `BEGIN IMMEDIATE` |
| `agent_runs` *(Stage 1)* | `turn_id (PK)`, `project_id`, `dialog_id`, `owner_id`, `client_message_id`, `attempt_no (INT DEFAULT 1)`, `active_stage`, `provider`, `model_id`, `prompt_version`, `status`, `model_requests_cnt`, `repair_triggered`, `injection_flagged`, `queue_wait_ms`, `total_duration_ms`, `error_code`, `created_at`, `finished_at`, `UNIQUE(dialog_id, client_message_id, attempt_no)` + partial unique по успешному статусу | Позволяет регенерировать при сбое прошлого хода; **reaper** переводит зависший `running` старше `75 с` в `failed` на старте и перед проверкой `409 GENERATION_IN_PROGRESS` |
| `agent_steps` *(Sprint 1)* | `step_id (PK)`, `turn_id (FK)`, `seq`, `kind`, `tool_name`, `status`, `public_payload_json`, `internal_meta_json`, `duration_ms`, `created_at`, `UNIQUE(turn_id, seq)` | Отдельная таблица трасс с Redaction и реплеем `AgentStreamEvent` *(в Stage 1 хранятся в `messages.meta_json`)* |
| `ai_call_logs` *(Sprint 1)* | `call_id (PK)`, `turn_id (FK)`, `attempt_no`, `is_auth_call`, `http_status`, `finish_reason`, `functions_state_id`, `prompt_tokens`, `precached_prompt_tokens`, `completion_tokens`, `total_tokens`, `ttft_ms`, `latency_ms`, `raw_response_redacted`, `created_at` | OTel `chat` лог (вкл. `401` refresh и кэш `precached_prompt_tokens`) |
| `project_memory` *(Sprint 2)* | `id`, `project_id`, `kind (decision\|dismissed_draft\|summary)`, `content`, `created_at` | Проектная память решений и отклонённых `dismissed`-черновиков |

**Инварианты БД:** (1) в **Stage 1** входят ровно **9 таблиц**: `users`, `projects`, `artifacts`, `artifact_versions`, `materials`, `dialogs`, `messages`, `ai_drafts`, `agent_runs`; таблицы `backlog_items`, `sprints`, `agent_steps`, `ai_call_logs`, `project_memory` и **FTS5** добавляются в Sprint 1–2; (2) при обновлении JSON-колонок в SQLAlchemy всегда присваивать **новый** объект `dict`/`list` (мутация на месте не отслеживается); (3) все timestamp (`created_at`, `updated_at`, `finished_at`) хранить строго в **UTC**.

---

## 6. Спецификация REST API (`/api/v1`)

Все защищённые маршруты требуют `Authorization: Bearer <jwt>` (`HTTPBearer`, вход `POST /api/v1/auth/login` принимает JSON `{email, password}` без `python-multipart`; в Swagger `/docs` токен вставляется через Authorize) и проверяют владение проектом (**доступ к чужому проекту/сущности всегда возвращает `404 NOT_FOUND`**, не `403`, чтобы не раскрывать чужие ID). Канонический контракт для frontend — автогенерируемый **`contracts/openapi.json`** (со стабильными `operationId` через `generate_unique_id_function` и snapshot-тестом в `pytest`), Swagger UI доступен на `/docs`, Vite dev-proxy направляет `/api → http://127.0.0.1:8000`. Списки возвращаются с детерминированной сортировкой (`created_at`/`id`), пагинация явно отложена; 4 глобальных error-handler'а (`AppError`, `422 RequestValidationError`, `404/405 HTTPException`, `500 Exception`) гарантируют единый `ErrorResponse` вместо `{"detail": ...}`.

### Что реализовано в Stage 1 (`21` HTTP-операция на `16` путях) и планы на Sprint 1–2:
- **Служебные и Auth:**
  - `GET /api/v1/health` → `{"status": "ok", "llm_provider": "...", "db": "ok"}`
  - `POST /api/v1/auth/register` (`{name, email, password}` >= 8 симв.), `POST /api/v1/auth/login`, `GET /api/v1/auth/me`
- **Проекты, Онбординг и Обзор:**
  - `GET /api/v1/projects`, `POST /api/v1/projects`, `GET /api/v1/projects/{project_id}`, `PATCH /api/v1/projects/{project_id}` (`ConfigDict(extra="forbid")` — лишние поля вроде `name` отклоняются с `422 VALIDATION_ERROR`)
  - `PUT /api/v1/projects/{project_id}/onboarding` (устанавливает `onboarding_completed = true`; `experience_level <= 1000`)
  - `GET /api/v1/projects/{project_id}/overview` — вычисляемый маршрут: в **Stage 1** реальный прогресс рассчитывается по артефактам `ikr`, `research_plan`, `smarter` (фазы «Исследование» и «Проектирование»); для `canvas`, `story_map`, `backlog` и `sprint` (фаза `implementation`, заголовок **«Разработка»**) возвращается `not_started` (динамика подключается в **Sprint 1–2**); при `needs_idea_help == true` рекомендованный шаг → «Разобрать идею»
- **Артефакты (`ikr`, `research_plan`, `smarter`; в Sprint 2 добавляется `canvas`):**
  - `GET /api/v1/projects/{project_id}/artifacts/{module}`
  - `PUT /api/v1/projects/{project_id}/artifacts/{module}` (создаёт очередную запись в `artifact_versions`, `source="manual"`)
- **Бэклог, Спринт *(Sprint 1–2)* и Материалы *(Stage 1)*:**
  - `GET/POST/PATCH/DELETE /api/v1/projects/{project_id}/backlog` *(Sprint 1; фильтрация и поиск на клиенте)*
  - `GET/PATCH /api/v1/projects/{project_id}/sprints/{sprint_id}`, `/tasks`, `/start` *(Sprint 2)*
  - `GET /api/v1/projects/{project_id}/materials`, `POST /api/v1/projects/{project_id}/materials` (`M01`/`R02` — готово в Stage 1)
- **Диалоги ИИ-тренера и Черновики:**
  - `GET /api/v1/projects/{project_id}/dialogs`, `POST /api/v1/projects/{project_id}/dialogs`, `GET /api/v1/projects/{project_id}/dialogs/{dialog_id}`
  - `GET /api/v1/projects/{project_id}/modules/{module}/dialog` — **операция открытия модуля** (`get-or-create` первого диалога под `BEGIN IMMEDIATE`; не вызывать из фонового prefetch)
  - `POST /api/v1/projects/{project_id}/dialogs/{dialog_id}/messages` — ход тренера `{content, mode, active_field?, material_ids?, client_message_id}`:
    - **Правило retry по `client_message_id`:** ответа ещё нет → регенерировать и привязать через `reply_to_id`; ответ уже есть → вернуть готовый ответ без повторного вызова LLM; генерация сейчас идёт → `409 GENERATION_IN_PROGRESS`. Осиротевшие user-сообщения без ответа не дублируются в `history`.
  - `POST /api/v1/projects/{project_id}/drafts/{draft_id}/apply` — применить черновик (**Stage 1:** только к `artifacts`; `backlog` / `sprint` добавляются в **Sprint 1–2**):
    - Ответ: `{"draft_status": "applied", "target": {"kind": "artifact", "id": "..."}, "artifact_version": 2, "updated_data": {...}}` (`artifact_version` = `null` для `backlog`/`sprint` в Sprint 1–2)
  - `POST /api/v1/projects/{project_id}/drafts/{draft_id}/dismiss`

**Отложено на Sprint 2 / Финал:**
`GET .../versions`, `POST .../restore`, `PATCH /artifacts/{module}`, `DELETE /projects/{id}`, `DELETE /dialogs/{id}`, `GET /theory/{module}` (статика на frontend), серверные фильтры `q/type/priority/status` в `GET /backlog`, создание нескольких спринтов, заголовок `Idempotency-Key`.

### Замороженные HTTP-примеры для React + TypeScript + Vite frontend

Все пути ниже имеют префикс `/api/v1/projects/{project_id}`. `mock` и живой агент возвращают строго одинаковые DTO; таймаут HTTP-клиента в Vite ставится `>= 75 с`.

1. **`POST /api/v1/projects/{project_id}/dialogs/{dialog_id}/messages`** (включая успешный повтор по `client_message_id`):
   - Запрос: `{"client_message_id": "uuid", "content": "Уточни вторую гипотезу по интервью M01", "mode": "research_plan", "active_field": "hypotheses"}` *(материалы подгружает сам агент через `get_materials` / `search_materials` из каталога `available_materials`)*.
   - Ответ `200`:
     ```json
     {
       "user_message": {
         "id": "msg_1",
         "client_message_id": "uuid",
         "content": "Уточни вторую гипотезу по интервью M01",
         "mode": "research_plan",
         "active_field": "hypotheses",
         "material_ids": [],
         "created_at": "2026-12-05T12:00:00Z"
       },
       "assistant_message": {
         "id": "msg_2",
         "turn_id": "turn_1",
         "reply_to_id": "msg_1",
         "reply": "...",
         "questions": ["..."],
         "quick_replies": [],
         "cited_source_ids": ["M01"],
         "evidence_quotes": [{"source_id": "M01", "quote": "..."}],
         "agent_steps": [
           {"type": "step_started", "seq": 1, "kind": "tool_call", "label_ru": "Читаю интервью M01", "tool_name": "get_materials"},
           {"type": "tool_result", "seq": 2, "status": "ok", "source_codes": ["M01"], "duration_ms": 12},
           {"type": "draft_ready", "seq": 3, "draft_id": "draft_1", "source_codes": ["M01"]}
         ],
         "draft": {
           "id": "draft_1",
           "status": "pending",
           "artifact_type": "research_plan",
           "scope": "field",
           "target_field": "hypotheses",
           "target_label": "Гипотезы",
           "summary": "Уточнение 2-й гипотезы с опорой на M01",
           "patch": {"hypotheses": [{"statement": "...", "verification_method": "...", "success_criterion": "..."}]},
           "base_revisions": {"artifact": 0},
           "cited_source_ids": ["M01"]
         },
         "created_at": "2026-12-05T12:00:01Z"
       }
     }
     ```
     *(Тот же `client_message_id` с другим payload → `409 CLIENT_MESSAGE_ID_CONFLICT`; повтор уже записанного `client_message_id` в активном статусе `running` (например, после F5) → `409 GENERATION_IN_PROGRESS`, после чего React делает polling `GET /dialogs/{dialog_id}` каждые `2 с` до появления `assistant_message`; новый конкурирующий запрос с другим `client_message_id` из другой вкладки во время активного хода → `429 LLM_BUSY` с `Retry-After`, чтобы клиент не опрашивал непринятый ход. В **Sprint 2** поверх тех же `AgentStreamEvent` подключается потоковый SSE с `Last-Event-ID`.)*
2. **`GET /api/v1/projects/{project_id}/dialogs/{dialog_id}`:** возвращает `{"id", "title", "module_type", "turns": [...]}` — каждый элемент `turns` имеет структуру `{user_message, assistant_message, run_status}` (`run_status`: `running | succeeded | failed | null`; для незавершённого хода `assistant_message: null`, что позволяет клиенту по `run_status` отличить polling от повтора POST с тем же `client_message_id` после F5).
3. **`POST /api/v1/projects/{project_id}/drafts/{draft_id}/apply`** (без тела): возвращает `{"draft_status": "applied", "target": {"kind": "artifact", "id": "..."}, "artifact_version": 2, "updated_data": {...}}`. Ошибки: `409 DRAFT_STALE` (`details: {"base_revisions": {"artifact": 1}, "current_revisions": {"artifact": 2}}`), `409 DRAFT_DISMISSED`. После `apply` React обновляет локальное состояние артефакта из ответа (или перечитывает `GET /artifacts/{module}`).
4. **`PUT /api/v1/projects/{project_id}/artifacts/{module}`** (`GET` и `PUT` возвращают единый DTO `{id, module_type, status, version, data}`; для пустого артефакта `version: 0`):
   - Запрос: `{"expected_version": 2, "data": {...}}` (`expected_version` обязателен, конфликт версий → `409 ARTIFACT_VERSION_CONFLICT`).

**Единые коды ошибок (`{"error": {"code", "message", "details"}}`):**
`AUTH_INVALID_CREDENTIALS` (`401`), `AUTH_TOKEN_EXPIRED` (`401`), `EMAIL_ALREADY_EXISTS` (`409`), `FORBIDDEN` (`403`), `NOT_FOUND` (`404`), `METHOD_NOT_ALLOWED` (`405`), `PAYLOAD_TOO_LARGE` (`413`), `VALIDATION_ERROR` (`422`), `GENERATION_IN_PROGRESS` (`409`), `CLIENT_MESSAGE_ID_CONFLICT` (`409`), `DRAFT_STALE` (`409`), `DRAFT_DISMISSED` (`409`), `ARTIFACT_VERSION_CONFLICT` (`409`), `LLM_BUSY` (`429` + `Retry-After`), `LLM_BUDGET_EXCEEDED` *(Sprint 1)*, `LLM_REFUSED` (`422`), `SOURCE_NOT_IN_PROJECT` (`400`), `LLM_TIMEOUT` (`504`), `LLM_PROVIDER_ERROR` (`502`), `LLM_INVALID_JSON` (`502`), `SPRINT_CAPACITY_EXCEEDED` *(Sprint 2)*, `INTERNAL_ERROR` (`500`); внутренний `agent_runs.error_code` при отмене запроса — `LLM_CANCELLED`. *(Общий OpenAPI-декларатор `COMMON_ERROR_RESPONSES` привязан ко всем маршрутам; статус, коды `200`/`201` и точные схемы DTO заморожены в `contracts/openapi.json` — `21` HTTP-операция на `16` путях.)*

### 6.1. Стыковка с текущим прототипом Vite (`origin/dev/frontend` → Sprint 1)

На `origin/dev/frontend` (`5032d4e`) уже реализованы экраны регистрации, создания проекта, 3-шагового онбординга, рабочей области со split-панелями, обзора проекта, ИИ-тренера с историей, ИКР и SMARTER (пока на `localStorage`-моках). При переключении на REST API в Sprint 1 backend остаётся каноническим (DTO `contracts/openapi.json` не подстраиваются под временные моки), а тонкий TS-адаптер фронта закрывает различия на клиенте:
- **Auth и проект:** экран «Вход» (`288:2`) → `POST /auth/login`; передача `password` в `/auth/register`, сохранение JWT и бутстрап `GET /auth/me` + `GET /projects`; маппинг `name ↔ title` (при возврате «Назад» из онбординга вызывать `PATCH /projects/{id}`, не повторный `POST`; лишние поля в `PATCH` отклоняются с `422`); онбординг `PUT /onboarding` вызывается на шаге 2 «Завершить» (`experience_level` расширен на backend до `1000` симв.).
- **Обзор проекта и артефакты:** маппинг ключей UI `research | stories | sprints` ↔ API `research_plan | story_map | sprint` (фаза 3 имеет заголовок `Разработка`); маппинг ИКР (`levels[0..2]` / `funnel[{id,text}]` ↔ `level_1_self_service..3` / `funnel_levels[{order,text}]`) и SMARTER (`criteria.timeBound` ↔ плоский `time_bound`, включая `SendMessageRequest.active_field`); инициализация пустой формы по `version: 0` без авто-`PUT`, дебаунс и `expected_version`.
- **ИИ-тренер и сеть:** фильтрация диалогов клиента по `module_type` из `GET /dialogs` (отказ от синтетического `demo-smarter` в пользу `POST /dialogs` / `GET /modules/{module}/dialog`), применение черновика через `POST /drafts/{id}/apply`, `vite.config.ts` dev-proxy `/api → http://127.0.0.1:8000`, таймаут клиента `>= 75 с`, сохранение `client_message_id` для повторов и обработка `409 GENERATION_IN_PROGRESS` (polling `GET /dialogs/{id}` каждые `2 с`) vs `429 LLM_BUSY` (`Retry-After`).

---

## 7. Ключевые механизмы под капотом и деплой демо

1. **Пайплайн ИИ-хода и `AgentRunner` (`app/agent/` + `app/llm/gigachat.py`):**
   - **Без `LangChain` и `gigachat` SDK на этапе PERS:** прямой `httpx.AsyncClient(0.29.0)` на `https://api.giga.chat/v1` (только на нём в `PERS-spike` доступна линейка `GigaChat-3-*`, на legacy её нет); `TokenManager` на `:9443/api/v2/oauth` с защитной нормализацией `expires_at` (`13` цифр в мс подтверждены), обновлением за 90 с под `asyncio.Lock` и штатным `401` refresh (`is_auth_call=1`, не тратит 3 логических шага, но входит в `60 с` дедлайн).
   - `ssl.create_default_context(cafile=...)` с цепочкой Минцифры (`Root` + `Sub CA`, подтверждено без `verify=False` на Python 3.14.7); `verify=False` запрещён в prod.
   - Блокировки и отмена: проверка готового ответа по `client_message_id` **до** очереди в LLM; транзакция сохранения user-сообщения и сборки контекста закрывается **до** ожидания `Semaphore(1)` (`min(10 с, остаток)` → `429 LLM_BUSY`); после `asyncio.CancelledError` выдерживается **`GIGACHAT_CANCEL_COOLDOWN_SEC = 2.0`** (в спайке `429` на `0.51 с` → `200` на `2.02 с`).
   - Единый дедлайн **`LLM_TURN_DEADLINE_S=60`**, `max_model_requests = 3`, `retries=0` в транспорте; Шаг 1 (`function_call="auto"` + `functions`, `arguments` как `dict`), Шаг 2 (`functions_state_id` + `role="function"` + `function_call="none"` + `X-Session-ID`, `precached_prompt_tokens` до 94.5% кэша + флаг `json_schema`), Шаг 3 резервный repair (при остатке `>= 20 с`). Выход `get_materials` / `search_materials` оборачивается в nonce-разделитель, `cited_source_ids` сверяется только с прочитанными материалами.
2. **Атомарный и безопасный `apply_draft`:**
   - `base_revisions_json` (например, `{"artifact": 2}` или `{"sprint": 1, "backlog": 4}`) снимается строго **при сборке контекста**, а не при сохранении ответа модели.
   - Захват `pending → applying`, проверка всех ревизий из `base_revisions_json`, изменение цели, запись версии/инкремент ревизии и сохранение `applied` выполняются в **одной транзакции (`BEGIN IMMEDIATE`)**. При `DRAFT_STALE` транзакция откатывается полностью.
   - Списки в `scope="field"`: модель возвращает **полный обновлённый список** по `system-v2.txt`, а `validate_draft` применяет **diff-гард** сохранения нетронутых элементов; для `backlog` `scope="field"` запрещён.
3. **Архитектура деплоя на VPS (и переход к Финалу):**
   - Реверс-прокси **Caddy** отдаёт статический билд **React + TS + Vite** (`dist/`) и проксирует `/api/*` на backend с **одного origin** (`sslip.io` HTTPS). Таймаут прокси `>= 90s` (выше единого дедлайна `60 с`, клиент Vite `>= 75 с`).
   - На **Stage 1** (выполнено): `--workers 1` + SQLite WAL (`PRAGMA` + `BEGIN IMMEDIATE`) + `MockLLMProvider`. В **Sprint 1**: VPS + **Caddy** single-origin (таймаут прокси `>= 90s`, выше дедлайна `60 с`, клиент Vite `>= 75 с`, `--workers 1`, Python 3.12 в Docker) + `REGISTRATION_ENABLED` / allowlist + дневной лимит ходов; в **Sprint 2**: гибридный потоковый SSE (`AgentStreamEvent`); в **Sprint 3**: Cloud.ru (`Semaphore(16)`) + PostgreSQL (`asyncpg` + `pgvector`) + DB-level locks.
   - **Резервный режим защиты:** локальный стенд + мокап Vite. *(Секретные детали сервера в публичный Git не помещаются.)*

---

## 8. Детальный поэтапный план реализации (Этап 0 → Stage 1 «База» → Спринты 1–3)

**Итоги Stage 0–1 (05.12.2026):** к показу Экватора выдана **чистая, полностью проверенная «База» (Stage 1)** на `mock`-провайдере с реальной SQLite WAL, сквозным сценарием (учитывающим имя проекта из `request.project_title`), `seed`-данными и замороженным `contracts/openapi.json` (`21` HTTP-операция на `16` путях). Далее план развивается по Спринтам 1–3.

### Этап 0. `PERS-spike` — Выполнено (`05.12.2026`)
- Подтверждены на `Python 3.14.7` + `httpx 0.29.0` + CA Минцифры (`ssl.create_default_context`, без `verify=False`): OAuth `:9443` (`200 OK`, `355.9 мс`, `expires_at` 13 цифр в **мс**, TTL `1799.7 с`), хост `https://api.giga.chat/v1` с линейкой `GigaChat-3-*`, нативный гибридный `functions` (`arguments` = `dict`, `functions_state_id`) + `response_format: json_schema` (`strict=true`, `200 OK`), префиксный кэш `X-Session-ID` (`1901/2010` ~94.5%), окно отмены `GIGACHAT_CANCEL_COOLDOWN_SEC = 2.0` (`429` на `0.51 с` → `200` на `2.02 с`) и единый дедлайн **`LLM_TURN_DEADLINE_S = 60`**.

### Этап 1 (Stage 1) — «База к Экватору» — **Выполнено (`05.12.2026`, `mock`, 21 HTTP-операция на 16 путях)**

| Шаг | Ориентир | Точный состав работ (файлы, таблицы, эндпоинты) | Статус / критерий готовности |
|---|---|---|---|
| **1.0 Окружение и пины** | ~20 мин | `backend/pyproject.toml` (`requires-python >= 3.12`, `ruff target-version = "py312"`, `mypy`, `pytest asyncio_mode = "auto"`), `backend/requirements.txt` (с обязательным пином `sqlalchemy[asyncio]==2.1.9` + `greenlet`), `backend/.env.example`. | **Выполнено:** зависимости установлены в `backend/.venv`, импорты и `sqlite3` `3.50.4` проверены |
| **1.1 Ядро, БД и ошибки** | ~1.5 ч | `app/{main,config}.py`, `app/core/{errors,security,concurrency,logging}.py`, `app/storage/{database,models}.py`: `lifespan`, `CORSMiddleware` + `BodySizeLimitMiddleware` (`413` JSON + `X-Content-Type-Options: nosniff`), `generate_unique_id_function`, 4 обработчика под `ErrorResponse`, `pwdlib[argon2]` в `run_in_threadpool`, `PyJWT` (обязательный `JWT_SECRET >= 32B` без заглушек), **9 таблиц БД** (вкл. `UTCDateTime` и partial unique на `agent_runs`), `begin_immediate` для записей и `GET /api/v1/health`. | **Выполнено:** WAL активен, fail-fast для `gigachat` в Stage 1, 0 утечек секретов в 422/логах |
| **1.2 Health, Auth, Проекты, Онбординг, Обзор, Материалы** | ~1.5 ч | `app/schemas/{auth,project,material}.py`, `app/services/{auth,project,material}.py`, `app/api/v1/{health,auth,projects,materials}.py` (**12 HTTP-операций**, вкл. `health`): `auth/register` (`>=8`), `auth/login` (JSON, закрытие сессии до Argon2), `auth/me`; `projects` `GET/POST/GET{id}/PATCH` *(диалог `general`; чужой проект → `404`)*; `PUT onboarding`; `GET overview`; `materials GET/POST` (`M01`/`R02`). | **Выполнено:** `test_auth_projects.py` зелёный |
| **1.3 Артефакты, Диалоги, `mock`-тренер и `apply_draft`** | ~2 ч | `app/schemas/{artifact,dialog}.py`, `app/services/{artifact,trainer}.py`, `app/llm/{base,mock,parser}.py`, `app/api/v1/{artifacts,dialogs,drafts}.py` (**9 HTTP-операций**, активные режимы Stage 1: `general`, `ikr`, `research_plan`, `smarter`): `artifacts GET/PUT` (`version: 0`, `expected_version` → `409`); `dialogs GET/POST/GET{id}` (`turns` с `run_status`), `modules/{module}/dialog`; `POST messages` (`client_message_id`, 75s reaper, Finalizer `rowcount==1`); `drafts apply/dismiss` (`BEGIN IMMEDIATE`, `409 DRAFT_STALE`/`DRAFT_DISMISSED`). `MockLLMProvider` читает реальный текст `M01` + `#timeout`/`#badjson`/`#refuse`. | **Выполнено:** `test_parser.py` и `test_artifacts_drafts.py` зелёные |
| **1.4 Seed, OpenAPI, тесты и Gate** | ~1.5 ч | `app/seed.py` (детерминированный проект + запрет `LLM_ENV=prod`), `app/export_openapi.py` → `contracts/openapi.json` (`21` операция), `tests/test_openapi_snapshot.py`, `tests/smoke.hurl` и обновление `team/status/backend.md`. | **Выполнено:** `ruff`, `mypy`, `pytest`, 2× `hurl`, `check-scope.ps1` и двойное ревью зелёные |

- **Stretch Stage 1 (перенесено в Sprint 1 вместе с живым `AgentRunner`):** `app/llm/gigachat.py` + `tests/test_gigachat_oauth.py` на `MockTransport`.
- **Осознанно вынесено из Stage 1 (Defer):** `backlog`, `sprint`, `canvas`/`story_map`, `FTS5`, многошаговый tool-цикл `AgentRunner` с nonce-обёртками, отдельные таблицы `agent_steps` / `ai_call_logs`, `project_memory`, `Alembic`, VPS/Caddy (security-заголовки, rate limiting `/auth/*` и лимиты Argon2), `SSE`, `Cloud.ru`, `OTel`.

---

### Sprint 1 (~5–7 дней после Экватора) — Живой `AgentRunner` (`GigaChat PERS`), Бэклог, VPS и стыковка с Vite
1. **Документация и выравнивание ролей:** утвердить [ADR 0005](../../docs/decisions/0005-llm-json-contract-and-providers.md) (`принято`), синхронизировать с `@salkaroo` канон промптов **v2.1** (`ai/prompts/`) и набор **`E01–E10`**, зафиксировать выбор из развилки `?` (рекомендация: `backlog`).
2. **Полный `app/agent/` + `app/llm/gigachat.py` + `gateway.py`:** state machine `max_model_requests = 3` (1: `function_call="auto"`, 2: финал `function_call="none"` + `X-Session-ID` + флаг `json_schema`, 3: repair при остатке `>= 20 с`), `401` refresh в пределах `60 с` (`is_auth_call=1`); read-tools `get_materials`, `search_materials` (подключить SQLite **FTS5**), `get_artifact`; каталог `available_materials`; per-turn nonce-обёртка; проверка `cited_source_ids ⊆ прочитанных в ходе` (`SOURCE_NOT_IN_PROJECT`); `validate_draft` с diff-гардом; полноценные таблицы `agent_steps` (Redaction) и `ai_call_logs` + reaper.
3. **Бэклог и БД-миграции:** таблицы и CRUD `backlog_items` (`projects.backlog_version`), подключение **Alembic** (baseline-миграция до появления пользовательских данных).
4. **Инфраструктура, защита и фронт:** Dockerfile (`Python 3.12`), VPS + **Caddy** single-origin (таймаут `>= 90s`, `--workers 1`, security-заголовки `X-Frame-Options` / `Referrer-Policy` / `HSTS`), **общий HTTP rate limiting и лимит конкурентности Argon2 на `/auth/login` и `/auth/register`**, `REGISTRATION_ENABLED` / allowlist + дневной лимит ходов на пользователя, генерация TypeScript-клиента из `contracts/openapi.json` в Vite SPA.
- **Exit Gate Sprint 1:** `E01–E10` `3/3` (security/infra `E02/E04/E09/E10` = `100%`), `test_gigachat_oauth.py` зелёный, живой Vite SPA работает по реальному API через Caddy.

### Sprint 2 (~1 неделя) — Все модули Figma, версии, файлы и гибридный SSE
1. **Спринт и оставшиеся модули:** `sprints` (детерминированный расчёт ёмкости `hours`/`sp`, `/tasks`, `/start`, `base_revisions_json: {"sprint": X, "backlog": Y}`), `canvas`, `story_map` *(после согласования схемы `1280` vs `1440` с дизайнером)*.
2. **Продуктовый добор:** `GET .../versions` и `POST .../restore`, серверные фильтры `backlog`, загрузка файлов в `materials`, экспорт проекта в Markdown/PDF, `project_memory` (решения и отклонённые черновики). *(Опционально — возврат `research_analysis` / `team_review` только по подтверждению команды.)*
3. **Гибридный SSE:** потоковый стрим `AgentStreamEvent` с `Last-Event-ID` поверх уже замороженных схем и `EventSourceResponse` FastAPI (с сохранением JSON-first fallback).
- **Exit Gate Sprint 2:** `T01–T09 >= 20/21`, сквозной e2e по всем 7 модулям + визуальная проверка через `/browser` / `@playwright/cli`.

### Sprint 3 (~1 неделя перед Финалом) — Cloud.ru, PostgreSQL и масштабирование
1. **LLM Cloud.ru:** `app/llm/openai_compat.py` (`foundation-models.api.cloud.ru/v1`, `Semaphore(16)`), A/B-eval `k = 10` (порог `>= 9/10`) и финальный прогон всех 11 кейсов × 3 (`>= 32/33`); оценка миграции оркестрации на `PydanticAI` / `LangGraph` (ADR 0005).
2. **Масштабирование БД и процессов:** миграция SQLite → **PostgreSQL + `asyncpg`** (+ `pgvector`) через Alembic; замена процессных `asyncio.Lock` / `Semaphore` на **DB-level advisory/row locks**; `uvicorn --workers > 1`; нативный FastAPI OpenTelemetry.
- **Exit Gate Sprint 3:** нагрузочный smoke при 10 одновременных ходах без `5xx` и без дублей версий; все финальные гейты пройдены.
