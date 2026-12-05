# DreamForge Backend — структура, архитектура и план реализации

> [!NOTE]
> Техническая спецификация и поэтапная дорожная карта `backend` (`Stage 1` готов → **Волны 1–3 до защиты MVP `19.12.2026`** → `Post-MVP`). Выровнена по [ADR 0002](../../docs/decisions/0002-backend-stack.md), проекту [ADR 0005](../../docs/decisions/0005-llm-json-contract-and-providers.md), макету Figma (`17` экранов «К разработке» `1280×732` + `4` фрейма «Черновик» `1440×1024`), пакету AI-инженера ([ai-engineer-package-v2.md](ai-engineer-package-v2.md)), фактическому коду Stage 1 в `main` и архитектурному ревью от `05.12.2026`.

---

## 1. Технологический стек, провайдеры и инварианты

- **Архитектура:** модульный монолит (один сервис FastAPI с однонаправленной зависимостью слоёв: `api/v1 → services → llm / storage → schemas / models`; в Волне 1 добавляется слой `agent/`).
- **Стек и совместимость (ADR 0002 + Deep Research + проверка `.venv` Python 3.14.7):** `Python >= 3.12` (закрепляем `3.12` в Docker/VPS/CI и `ruff target-version = "py312"`; локально `3.14.7`), `fastapi>=0.165.0`, `starlette>=1.10` (только `lifespan`, без `on_event`), `pydantic>=2.14.0`, `httpx==0.29.0` (без `gigachat` SDK и `pydantic.v1`), **точный пин `sqlalchemy[asyncio]==2.1.9`** в `backend/requirements.txt` (extra `[asyncio]` обязателен для установки `greenlet` на Python 3.14) + `aiosqlite` (`PostgreSQL + asyncpg + pgvector` — Post-MVP после `19.12`), `pytest-asyncio` (`asyncio_mode = "auto"`, фикстуры в `tests/conftest.py` явно инициализируют БД и входят в реальный `lifespan_context` при тестах через `httpx.ASGITransport`).
- **Интеграция с React + TypeScript + Vite (SPA):** `pwdlib[argon2]` (hash/verify строго через `run_in_threadpool`, т.к. Argon2 блокирует CPU на ~50–100 мс), `PyJWT` (`HS256`, `exp = 24 ч`, `JWT_SECRET >= 32` байт, `HTTPBearer`), `CORSMiddleware` с `CORS_ORIGINS` (`http://localhost:5173`, `http://127.0.0.1:5173`) и `expose_headers=["Retry-After"]`; dev-proxy Vite `/api → http://127.0.0.1:8000`; автогенерируемый `/openapi.json` → `contracts/openapi.json` со стабильными `operationId` (в Stage 1 и пилоте `19.12` отдаётся `AgentStepOut`, потоковый `AgentStreamEvent`/SSE вынесен в Post-MVP). Статика `dist/` в prod раздаётся через Caddy с одного origin.
- **Надёжность SQLite WAL и `BEGIN IMMEDIATE`:** для `SQLAlchemy + aiosqlite` задаётся `isolation_level=None` у драйвера + `connect` listener выставляет строго по порядку `PRAGMA busy_timeout=5000;` → `PRAGMA foreign_keys=ON;`, `PRAGMA journal_mode=WAL;` включается при инициализации БД (`init_db`), пишущие операции используют явный контекстный менеджер `begin_immediate(...)` (без глобального `begin`-listener на `SELECT`), а согласованное чтение ленты диалога — `begin_read_snapshot(...)` (`BEGIN`). Пока Uvicorn в **1 воркер** (`--workers 1`), `apply_draft` дополнительно защищён процессным `asyncio.Lock`; короткие транзакции закрываются **до** ожидания очереди/LLM. **Обязательное правило миграций:** `Alembic` (baseline + проверка на пустой БД и копии Stage 1) подключается строго **до** любых изменений схемы БД, т.к. `create_all()` существующие таблицы не обновляет.
- **Агентный runtime, безопасность и провайдеры (ADR 0005):**
  - **Stage 1 («База»)** в `main` реализован на `MockLLMProvider` с полной SQLite WAL-персистентностью и единым парсером; в **Волне 1 (`6–9.12`)** подключается тонкий **`AgentRunner` (~350 строк) поверх `httpx==0.29.0`** без `LangChain` / `gigachat` SDK: бюджет **`max_model_requests = 3`** (`401` refresh в `60 с` дедлайне), ленивый каталог `available_materials` + инструменты `get_materials` (по коду) и `get_artifact` с nonce-обёрткой, локальный `validate_draft` с diff-гардом + **нормализованная проверка цитат по точному текстовому снимку (slice), переданному модели в этом ходе**, `agent_runs` + редактированные `agent_steps` в `messages.meta_json`, один базовый педагогический стиль `teach` (1 шаг за ход, починка пробела, без мета-болтовни). Отдельные таблицы `agent_steps` / `ai_call_logs`, `FTS5` и `SSE` вынесены в **Post-MVP (после `19.12`)**.
  - Конфигурация окружения задаётся через `LLM_ENV` (`dev|prod`; при `LLM_ENV=prod` `verify=False` запрещён), сертификаты Минцифры (`*.crt`/`*.cer`) хранятся **строго вне репозитория**; для публичного VPS (`Semaphore(1)` на PERS) включаются `REGISTRATION_ENABLED` / allowlist и дневной лимит ходов на пользователя. По кабинету Freemium (до `06.09.2027`) доступно ~365 млн токенов (`Ultra` 50M, `Max` ~25M, `Pro` ~40M, `Lite` ~250M), но строго **1 поток**; `openai_compat` (Cloud.ru `Semaphore(16)`) оставлен в **Post-MVP** как условный резерв (подключается только после регрессионного прогона адаптера).
- **Проектные проверки:** `ruff check`, `ruff format --check`, `mypy`, `pytest`, `hurl` и `.\scripts\check-scope.ps1` (+ GitHub Actions CI в Волне 1).

---

## 2. Матрица соответствия макету Figma («К разработке» 1280×732 + «Черновик» 1440×1024 → Backend → Этапы)

В файле Figma разделены две страницы: на **«К разработке»** (`0:1`) находятся **17 актуальных экранов `1280×732`** (фрейм `92:212` имеет высоту `1083`), а на **«Черновик»** (`294:2`) перенесены **4 ранних hi-fi экрана `1440×1024`** (`294:3`, `294:359`, `294:684`, `294:906`). Все экраны наполнены единым примером **«Сканер подписок»**.

| № | Экран в Figma | Ключевые требования UI | Реализация на backend | Этап |
|---|---|---|---|---|
| 1 | **Регистрация** (`1:1356`) и **Вход** (`288:2`) | `Имя` *(для регистрации)*, `Почта`, `Пароль (мин. 8 симв.)`, вход по паре email/пароль | `users`; `POST /auth/register`, `POST /auth/login`, `GET /auth/me` | **Stage 1 (готово)** |
| 2 | **Создание проекта** (`1:2684`) | `Название` (`title`) + `Описание (<= 500)`; список в сайдбаре (`Мой проект ▾`) | `projects`; `GET/POST/GET{id}/PATCH /projects` + автосоздание общего диалога | **Stage 1 (готово)** |
| 3 | **Онбординг** (`1:1803`, отрисован шаг 1) | Шаги `Идея` (+ чекбокс «пока нет идеи`), `Команда`, `Опыт`; флаг завершения | `projects.onboarding_json` (`experience_level <= 1000`) + `onboarding_completed`; `PUT /projects/{id}/onboarding` | **Stage 1 (готово)** |
| 4 | **Обзор проекта** (`78:2`) | Блок «Рекомендованный шаг», прогресс 3 фаз (`Исследование`, `Проектирование`, `Разработка`) | `GET /projects/{id}/overview` (расчёт прогресса по `ikr`/`research_plan`/`smarter`; динамика по ручному бэклогу — условно Волна 2, остальное Post-MVP) | **Stage 1 (готово)** |
| 5 | **ИИ-тренер** (`78:212`), **История** (`109:2`) и **Выбор инструмента** (`303:2`) | 4 стартовые карточки, список диалогов, выпадающее меню новой вкладки (`+`) и сворачивание сайдбара *(клиентский UI)*, чат `general` | `dialogs`, `messages`; `GET/POST /projects/{id}/dialogs`, `POST /dialogs/{id}/messages` | **Stage 1 (готово → PERS в Волне 1)** |
| 6 | **ИКР** (`1:708`) | 3 уровня ИКР + воронка + правая панель чата (вкладка «Теория» статична на frontend) | `artifacts (ikr)`, `GET /modules/ikr/dialog`, `GET/PUT /artifacts/ikr` | **Stage 1 (готово → PERS в Волне 1)** |
| 7 | **План исследования** (`92:212`) | 6 разделов: `Цели`, `Вопросы`, `Гипотезы`, `ЦА`, `План проведения`, `Ожидаемые результаты`; патч («Гипотеза 2» → «✓ Применить»), `questions`, `quick_replies` | `artifacts (research_plan)`, `ai_drafts (scope="field" \| "full")` | **Stage 1 (готово → PERS в Волне 1)** |
| 8 | **SMARTER** (`124:2`) + **История** (`130:2`) | Прогресс **`1 из 7`**, 7 критериев с галочками (`final_statement` опционален), карточка **«✓ Применить»** (+ опциональное объяснение решения в Волне 2; явный SMARTER-оценщик — условно в Волне 2 вне чата) | `artifacts (smarter)`, `dialogs`, `ai_drafts (scope="field")`, `POST /drafts/{id}/apply` | **Stage 1 (готово → PERS в Волне 1)** |
| 9 | **Бэклог продукта** (`92:842`; черновик `1440`: `294:359`) | Таблица задач (`Эпик`, `Тип`, `Приоритет`, `Статус`, `SP/часы`), клиентские фильтры; `executor: human\|agent` + кнопка `AgentBrief` | Ручной CRUD `backlog_items` + детерминированный `POST /backlog/{id}/agent-brief` *(строго после репетиции основного пути)*; агентный `upsert_items` — **Post-MVP** | **Волна 2 (условно) / Post-MVP** |
| 10 | **Lean Canvas** (`92:422`; черновик `1440`: `294:906`) | 9 блоков Lean Canvas | `artifacts (canvas)` | **Post-MVP (после 19.12)** |
| 11 | **User Story Map** (`92:632`; черновик `1440`: `294:684`) | Расхождение `1280` (`Роль→Цель→Задача`) и `1440` (`Активности→Задачи→Релизы`) | После выбора единой схемы с дизайнером | **Post-MVP (после 19.12)** |
| 12 | **Планирование спринта** (`92:1052`; черновик `1440`: `294:3`) | Цель, сроки, доступность, привязка `backlog_item_ids`, план с ИИ, DoD | `sprints`, `/tasks`, `/start`, расчёт ёмкости | **Post-MVP (после 19.12)** |
| 13 | **Теория — ИКР** (`316:26`) | Статический справочник методологий по этапам PDLC *(пункт меню «Теория»)* | Клиентский статический справочник на frontend, CRUD на backend не нужен | **Stage 1 (клиентский UI)** |
| — | **Материалы** *(проектный контекст ИИ)* | Текстовые заметки для проверки ссылок и цитат ИИ (`M01`/`R02`); загрузка файлов — позже | `materials`; `GET/POST /projects/{id}/materials` + сид `M01` на старте; загрузка файлов — **Post-MVP** | **Stage 1 (API готов; UI нужен к Волне 1–2)** |
| — | **Анализ (п.5)** и **Daily/Demo/Retro (п.9)** | На исходном слайде Экватора **зачёркнуты** (включая п.10 «Команды 5–7 чел») | Отложено за пределы защиты 19.12 | **Post-MVP** |

---

## 3. Выбор приоритетов до защиты 19 декабря

При подтверждённой дате финала **19.12.2026** (и критериях апробации `>= 3` команд / `>= 80%` по валидности артефактов, полезности подсказок и объяснению решений) критически важно не распыляться:
- **Ядро защиты (Волна 1 → репетиция 13.12):** довести **один железобетонный сквозной сценарий** на VPS через Caddy (`Вход → Проект → Онбординг → Материал M01 → ИКР / План исследования / SMARTER → Ход живого PERS → Проверенная цитата → ✓ Применить / F5 → Объяснение решения`), где уже работают все 21 API-операции Stage 1.
- **Отобранные дополнения (Волна 2, строго после зелёной репетиции основного пути и при наличии Alembic):**
  1. Опциональное поле `rationale` («Почему это решение?» / `Think out loud`) в `apply_draft` *(тело запроса остаётся опциональным, чтобы не сломать Stage 1)*;
  2. Ручной CRUD `backlog_items` (`executor: human | agent`, `executor_reason`) + детерминированный `POST /projects/{id}/backlog/{item_id}/agent-brief` **без** агентного `upsert_items`;
  3. При запасе времени — отдельный on-demand SMARTER-оценщик (`pass | missing | unknown`) строго **вне** 3-шагового хода чата по сохранённой `artifact_version`.
- **Вынесено в Post-MVP (после 19.12):** `Lean Canvas`, `User Story Map`, `Спринты`, `FTS5` / `search_materials`, отдельные таблицы `agent_steps`/`ai_call_logs`, загрузка файлов, история версий/откат, потоковый `SSE`, `PostgreSQL` + multi-worker и `Cloud.ru` (оставлен лишь как условный резерв после полной регрессии адаптера).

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
│   │   ├── database.py          # Async SQLAlchemy, WAL / busy_timeout=5000 / foreign_keys=ON, get_owned_project (+ Alembic до 1-й миграции схемы)
│   │   └── models.py            # ORM-модели 9 таблиц Stage 1 (UTCDateTime + partial unique)
│   ├── schemas/                 # Pydantic v2 схемы (auth, project, material, artifact, dialog; + backlog/rationale в Волне 2, sprint/SSE в Post-MVP)
│   ├── services/                # auth, project (+overview), material, artifact, trainer (+ backlog/brief условно в Волне 2)
│   ├── agent/                   # (Волна 1) ИИ-агент (отвязан от LLM-транспорта)
│   │   ├── runner.py            # (Волна 1) AgentRunner (~350 строк): max_model_requests=3, state machine (tool -> final -> repair)
│   │   ├── tools.py             # (Волна 1) get_materials (по коду), get_artifact, validate_draft (+ diff-гард и slice-проверка цитат)
│   │   └── events.py            # Трассировка agent_runs / agent_steps в messages.meta_json + Redaction (SSE-события в Post-MVP)
│   ├── llm/                     # Адаптеры провайдеров + транспорт (возвращают только LLMResult)
│   │   ├── base.py              # LLMResult{text|function_call, functions_state_id, finish_reason, usage}; Protocol LLMProvider
│   │   ├── gigachat.py          # (Волна 1) Прямой httpx (`api.giga.chat/v1`), OAuth :9443 (`expires_at`), CA Минцифры, Semaphore(1), cooldown
│   │   ├── openai_compat.py     # (Post-MVP / условный резерв) Cloud.ru (`foundation-models.api.cloud.ru/v1`), Semaphore(16)
│   │   ├── mock.py              # Сценарный агентный провайдер (с учетом project_title) + триггеры #timeout/#badjson/#refuse/#uncited_m01
│   │   ├── gateway.py           # (Волна 1) Единый дедлайн 60с (вкл. 401 refresh), retries=0 в транспорте, структурированный лог задержек
│   │   ├── parser.py            # JSONDecoder.raw_decode + проверка хвоста + validate_envelope + diff-гард + нормализованная slice-проверка цитат
│   │   └── prompts.py           # (Волна 1) Загрузка runtime-копии data/prompts/ (из SSOT ai/prompts/; неизменный messages[0] для X-Session-ID)
│   ├── api/
│   │   └── v1/                  # health, auth, projects, artifacts, materials, dialogs, drafts (+ опционально backlog/brief/assess в Волне 2)
│   ├── seed.py                  # Идемпотентный демо-сид («Сканер подписок» + M01) для локального старта
│   └── export_openapi.py        # Выгрузка contracts/openapi.json со стабильными operationId
├── data/
│   └── prompts/                 # Runtime-копия промптов v2.1 (из ai/prompts/) для Docker/VPS
├── tests/
│   ├── conftest.py              # Принудительно mock + блок сокетов + временная SQLite WAL (lifespan_context) + AsyncClient
│   ├── test_health.py           # health, SQLite WAL, begin_read_snapshot, 422/413/500, SecretRedactingFilter, reaper
│   ├── test_parser.py           # JSONDecoder/validate_envelope/diff-гард списков/slice-проверка цитат
│   ├── test_openapi_snapshot.py # Сверка живого /openapi.json со снимком contracts/openapi.json (21 операция)
│   ├── test_auth_projects.py    # auth, PATCH (extra=forbid), онбординг, overview («Разработка»), материалы M01/R02
│   ├── test_artifacts_drafts.py # PUT version:0/409, сквозной ход message -> draft -> apply -> F5, дубли, STALE, отмена/#timeout/#badjson
│   ├── test_gigachat_oauth.py   # (Волна 1) TokenManager (expires_at мс, 401 refresh) на httpx.MockTransport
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
| `artifacts` *(Stage 1)* | `id`, `project_id`, `module_type`, `status (not_started\|in_progress\|done)`, `current_version`, `data_json`, `updated_at`, `UNIQUE(project_id, module_type)` | `ikr`, `research_plan`, `smarter` (+ `canvas` / `story_map` в Post-MVP) |
| `artifact_versions` *(Stage 1)* | `id`, `artifact_id`, `version_number`, `data_json`, `source (manual\|ai_draft)`, `draft_id (FK nullable)`, `created_by`, `created_at` *(+ опц. `rationale` в Волне 2 через Alembic)*, `UNIQUE(artifact_id, version_number)` | История сохранений; опциональное объяснение решения `rationale` пишется в одной транзакции при `apply` |
| `backlog_items` *(Волна 2 условно / Post-MVP)* | `id`, `project_id`, `sprint_id (FK nullable)`, `title`, `item_type`, `priority`, `status`, `epic`, `assignee`, `executor (human\|agent)`, `executor_reason`, `estimate_hours`, `story_points`, `acceptance_criteria_json`, `position`, `created_at`, `updated_at` | Ручной CRUD + `AgentBrief` (только после репетиции основного пути; агентный `upsert_items` — Post-MVP) |
| `sprints` *(Post-MVP)* | `id`, `project_id`, `number`, `title`, `status (draft\|active\|completed)`, `goal`, `start_date`, `end_date`, `team_availability`, `capacity_unit (hours\|sp)`, `capacity_limit`, `implementation_plan_json`, `definition_of_done`, `version (INT)`, `updated_at` | Детерминированный расчёт ёмкости и планирование спринта после защиты 19.12 |
| `materials` *(Stage 1)* | `id`, `project_id`, `code`, `title`, `kind (note\|interview)`, `content`, `created_at`, `UNIQUE(project_id, code)` | Коды `M01`/`R01` по `projects.next_material_no`; виртуальная **FTS5**-таблица вынесена в **Post-MVP** |
| `dialogs` *(Stage 1)* | `id`, `project_id`, `module_type (nullable)`, `title`, `created_at`, `updated_at` | Поддерживает несколько диалогов на модуль (экран `SMARTER 130:2`); `null` — свободный чат «ИИ-тренера» |
| `messages` *(Stage 1)* | `id`, `dialog_id`, `role`, `mode`, `content`, `meta_json` (вкл. `turn_id` и `agent_steps`), `client_message_id`, `reply_to_id (FK messages nullable)`, `created_at`, `UNIQUE(dialog_id, client_message_id)`, `UNIQUE(reply_to_id)` | `reply_to_id` связывает вопрос и ответ для безопасного повтора после F5 |
| `ai_drafts` *(Stage 1)* | `id`, `project_id`, `dialog_id`, `message_id`, `mode`, `artifact_type`, `draft_scope (full\|field)`, `target_field`, `target_label`, `summary`, `base_revisions_json`, `patch_json`, `cited_source_ids_json`, `status (pending\|applying\|applied\|dismissed)`, `applied_ref_json`, `created_at` | `base_revisions_json` (`{"artifact": 2}`) защищает от `409 DRAFT_STALE`; `applying` внутри `BEGIN IMMEDIATE` |
| `agent_runs` *(Stage 1)* | `turn_id (PK)`, `project_id`, `dialog_id`, `owner_id`, `client_message_id`, `attempt_no (INT DEFAULT 1)`, `active_stage`, `provider`, `model_id`, `prompt_version`, `status`, `model_requests_cnt`, `repair_triggered`, `injection_flagged`, `queue_wait_ms`, `total_duration_ms`, `error_code`, `created_at`, `finished_at`, `UNIQUE(dialog_id, client_message_id, attempt_no)` + partial unique по успешному статусу | Позволяет регенерировать при сбое прошлого хода; **reaper** переводит зависший `running` старше `75 с` в `failed` на старте и перед проверкой `409 GENERATION_IN_PROGRESS` |
| `agent_steps`, `ai_call_logs`, `project_memory` *(Post-MVP)* | Отдельные таблицы трасс шагов, OTel-вызовов модели и памяти решений | На пилоте `19.12` достаточны `agent_runs` + `messages.meta_json` + структурированный JSON-лог задержек/429 |

**Инварианты БД:** (1) в **Stage 1** и базовом контуре Волны 1 работают ровно **9 существующих таблиц** (`users`, `projects`, `artifacts`, `artifact_versions`, `materials`, `dialogs`, `messages`, `ai_drafts`, `agent_runs`); любые новые колонки (`rationale`) или таблицы (`backlog_items` в Волне 2) вносятся только после подключения **Alembic**; (2) при обновлении JSON-колонок в SQLAlchemy всегда присваивать **новый** объект `dict`/`list`; (3) все timestamp (`created_at`, `updated_at`, `finished_at`) хранить строго в **UTC**.

---

## 6. Спецификация REST API (`/api/v1`)

Все защищённые маршруты требуют `Authorization: Bearer <jwt>` (`HTTPBearer`, вход `POST /api/v1/auth/login` принимает JSON `{email, password}` без `python-multipart`; в Swagger `/docs` токен вставляется через Authorize) и проверяют владение проектом (**доступ к чужому проекту/сущности всегда возвращает `404 NOT_FOUND`**, не `403`, чтобы не раскрывать чужие ID). Канонический контракт для frontend — автогенерируемый **`contracts/openapi.json`** (со стабильными `operationId` через `generate_unique_id_function` и snapshot-тестом в `pytest`), Swagger UI доступен на `/docs`, Vite dev-proxy направляет `/api → http://127.0.0.1:8000`. Списки возвращаются с детерминированной сортировкой (`created_at`/`id`), пагинация явно отложена; 4 глобальных error-handler'а (`AppError`, `422 RequestValidationError`, `404/405 HTTPException`, `500 Exception`) гарантируют единый `ErrorResponse` вместо `{"detail": ...}`.

### Что реализовано в Stage 1 (`21` HTTP-операция на `16` путях) и планы до `19.12` / `Post-MVP`:
- **Служебные и Auth:**
  - `GET /api/v1/health` → `{"status": "ok", "llm_provider": "...", "db": "ok"}`
  - `POST /api/v1/auth/register` (`{name, email, password}` >= 8 симв.), `POST /api/v1/auth/login`, `GET /api/v1/auth/me`
- **Проекты, Онбординг и Обзор:**
  - `GET /api/v1/projects`, `POST /api/v1/projects`, `GET /api/v1/projects/{project_id}`, `PATCH /api/v1/projects/{project_id}` (`ConfigDict(extra="forbid")` — лишние поля вроде `name` отклоняются с `422 VALIDATION_ERROR`)
  - `PUT /api/v1/projects/{project_id}/onboarding` (устанавливает `onboarding_completed = true`; `experience_level <= 1000`)
  - `GET /api/v1/projects/{project_id}/overview` — вычисляемый маршрут: в **Stage 1** и пилотном релизе `19.12` расчёт прогресса идёт по артефактам `ikr`, `research_plan`, `smarter`; для `canvas`, `story_map`, `backlog` и `sprint` (фаза `implementation`, заголовок **«Разработка»**) возвращается `not_started`; при `needs_idea_help == true` рекомендованный шаг → «Разобрать идею»
- **Артефакты (`ikr`, `research_plan`, `smarter`; `canvas`/`story_map` — Post-MVP):**
  - `GET /api/v1/projects/{project_id}/artifacts/{module}`
  - `PUT /api/v1/projects/{project_id}/artifacts/{module}` (создаёт очередную запись в `artifact_versions`, `source="manual"`)
  - *(Волна 2, опционально после репетиции)* `POST /api/v1/projects/{project_id}/artifacts/smarter/assess` — явный on-demand критик (`pass | missing | unknown`) по сохранённой `artifact_version` строго **вне** 3-шагового хода чата
- **Материалы *(Stage 1)*, Бэклог и `AgentBrief` *(условно Волна 2 / Post-MVP)*:**
  - `GET /api/v1/projects/{project_id}/materials`, `POST /api/v1/projects/{project_id}/materials` (`M01`/`R02` — готово в Stage 1)
  - *(Волна 2 только после репетиции основного пути, иначе Post-MVP)* ручной `GET/POST/PATCH/DELETE /api/v1/projects/{project_id}/backlog` (поля `executor: "human" | "agent"`, `executor_reason`; без агентного `upsert_items`) и идемпотентный `POST /api/v1/projects/{project_id}/backlog/{item_id}/agent-brief` (детерминированный пересчёт без записей в БД и без LLM)
- **Диалоги ИИ-тренера и Черновики:**
  - `GET /api/v1/projects/{project_id}/dialogs`, `POST /api/v1/projects/{project_id}/dialogs`, `GET /api/v1/projects/{project_id}/dialogs/{dialog_id}`
  - `GET /api/v1/projects/{project_id}/modules/{module}/dialog` — **операция открытия модуля** (`get-or-create` первого диалога под `BEGIN IMMEDIATE`; не вызывать из фонового prefetch)
  - `POST /api/v1/projects/{project_id}/dialogs/{dialog_id}/messages` — ход тренера `{content, mode, active_field?, material_ids?, client_message_id}` *(будущие опциональные поля стиля/подсказки должны сохранять совместимость и входить в проверку повтора `client_message_id`)*:
    - **Правило retry по `client_message_id`:** ответа ещё нет → регенерировать и привязать через `reply_to_id`; ответ уже есть → вернуть готовый ответ без повторного вызова LLM; генерация сейчас идёт → `409 GENERATION_IN_PROGRESS`. Осиротевшие user-сообщения без ответа не дублируются в `history`.
  - `POST /api/v1/projects/{project_id}/drafts/{draft_id}/apply` — применить черновик к `artifacts`: в **Stage 1** и **Волне 1** вызывается **без тела запроса**; при добавлении в **Волне 2** опционального `rationale` («Почему это решение?»), **само тело запроса остаётся опциональным** (вызов без тела и `{}` сохраняют прежнее поведение; повтор `apply` не перезаписывает `rationale` на первой созданной версии `artifact_versions`):
    - Ответ: `{"draft_status": "applied", "target": {"kind": "artifact", "id": "..."}, "artifact_version": 2, "updated_data": {...}}`
  - `POST /api/v1/projects/{project_id}/drafts/{draft_id}/dismiss`

**Перенесено в Post-MVP (после 19 декабря):**
`sprints` (`/sprints/*`, `/tasks`, `/start`), `canvas`, `story_map`, агентный `backlog upsert_items`, `GET .../versions`, `POST .../restore`, `PATCH /artifacts/{module}`, `DELETE /projects/{id}`, `DELETE /dialogs/{id}`, `GET /theory/{module}` (статика на frontend), загрузка бинарных файлов, серверные фильтры `q/type/priority/status` в `GET /backlog`, потоковый `SSE` и заголовок `Idempotency-Key`.

### Замороженные HTTP-примеры для React + TypeScript + Vite frontend

Все пути ниже имеют префикс `/api/v1/projects/{project_id}`. `mock` и живой `PERS`-агент возвращают строго одинаковые DTO; таймаут HTTP-клиента в Vite ставится `>= 75 с`.

1. **`POST /api/v1/projects/{project_id}/dialogs/{dialog_id}/messages`** (включая успешный повтор по `client_message_id`):
   - Запрос: `{"client_message_id": "uuid", "content": "Уточни вторую гипотезу по интервью M01", "mode": "research_plan", "active_field": "hypotheses"}` *(материалы подгружает сам агент через `get_materials` из каталога `available_materials`)*.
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
     *(Тот же `client_message_id` с другим payload → `409 CLIENT_MESSAGE_ID_CONFLICT`; повтор уже записанного `client_message_id` в активном статусе `running` (после F5) → `409 GENERATION_IN_PROGRESS`, после чего React поллит `GET /dialogs/{dialog_id}` каждые `2 с` до появления `assistant_message`; новый конкурирующий запрос с другим `client_message_id` во время активного хода → `429 LLM_BUSY` с `Retry-After`. Потоковый SSE перенесён в **Post-MVP**.)*
2. **`GET /api/v1/projects/{project_id}/dialogs/{dialog_id}`:** возвращает `{"id", "title", "module_type", "turns": [...]}` — каждый элемент `turns` имеет структуру `{user_message, assistant_message, run_status}` (`run_status`: `running | succeeded | failed | null`; для незавершённого хода `assistant_message: null`, что позволяет клиенту по `run_status` отличить polling от повтора POST с тем же `client_message_id` после F5).
3. **`POST /api/v1/projects/{project_id}/drafts/{draft_id}/apply`** (в Stage 1 и Волне 1 **без тела**; в Волне 2 опционально `{rationale?}`, пустое тело и `{}` сохраняют прежнее поведение): возвращает `{"draft_status": "applied", "target": {"kind": "artifact", "id": "..."}, "artifact_version": 2, "updated_data": {...}}`. Ошибки: `409 DRAFT_STALE`, `409 DRAFT_DISMISSED`. После `apply` React обновляет локальное состояние артефакта и `version`.
4. **`PUT /api/v1/projects/{project_id}/artifacts/{module}`** (`GET` и `PUT` возвращают единый DTO `{id, module_type, status, version, data}`; для пустого артефакта `version: 0`):
   - Запрос: `{"expected_version": 2, "data": {...}}` (`expected_version` обязателен, конфликт версий → `409 ARTIFACT_VERSION_CONFLICT`).

**Единые коды ошибок (`{"error": {"code", "message", "details"}}`):**
`AUTH_INVALID_CREDENTIALS` (`401`), `AUTH_TOKEN_EXPIRED` (`401`), `EMAIL_ALREADY_EXISTS` (`409`), `FORBIDDEN` (`403`), `NOT_FOUND` (`404`), `METHOD_NOT_ALLOWED` (`405`), `PAYLOAD_TOO_LARGE` (`413`), `VALIDATION_ERROR` (`422`), `GENERATION_IN_PROGRESS` (`409`), `CLIENT_MESSAGE_ID_CONFLICT` (`409`), `DRAFT_STALE` (`409`), `DRAFT_DISMISSED` (`409`), `ARTIFACT_VERSION_CONFLICT` (`409`), `LLM_BUSY` (`429` + `Retry-After`), `LLM_BUDGET_EXCEEDED` *(Волна 1)*, `LLM_REFUSED` (`422`), `SOURCE_NOT_IN_PROJECT` (`400`), `LLM_TIMEOUT` (`504`), `LLM_PROVIDER_ERROR` (`502`), `LLM_INVALID_JSON` (`502`), `SPRINT_CAPACITY_EXCEEDED` *(Post-MVP)*, `INTERNAL_ERROR` (`500`); внутренний `agent_runs.error_code` при отмене запроса — `LLM_CANCELLED`. *(Общий OpenAPI-декларатор `COMMON_ERROR_RESPONSES` привязан ко всем маршрутам; точные схемы DTO заморожены в `contracts/openapi.json` — `21` HTTP-операция на `16` путях.)*

### 6.1. Стыковка с текущим прототипом Vite (`dev/frontend` → Волна 1 `6–9.12`)

В `main` (`7f56ff5`) и `dev/frontend` уже реализованы экраны регистрации, входа, создания проекта, 3-шагового онбординга, рабочей области со split-панелями, обзора проекта, ИИ-тренера с историей, теории, ИКР, плана исследования и SMARTER (пока на `localStorage`-моках). При переключении на REST API на **Волне 1** `contracts/openapi.json` остаётся каноном, а TS-адаптер фронта закрывает различия на клиенте (сперва проверяя сценарий на `mock`-бэкенде, затем на живом `PERS` без смены DTO; тихий фолбэк в `localStorage` **запрещён**):
- **Auth и проект:** экран «Вход» (`288:2`) → `POST /auth/login`; передача `password` в `/auth/register`, сохранение JWT и асинхронный бутстрап `GET /auth/me` + `GET /projects`, выход на вход при `401`; маппинг `name ↔ title` (при возврате «Назад» из онбординга вызывать `PATCH /projects/{id}`, не повторный `POST`; лишние поля в `PATCH` отклоняются с `422`); онбординг `PUT /onboarding` вызывается на шаге 2 «Завершить» (`experience_level <= 1000`).
- **Обзор проекта и артефакты:** маппинг ключей UI `research | stories | sprints` ↔ API `research_plan | story_map | sprint` (фаза 3 имеет заголовок `Разработка`); маппинг ИКР (`levels[0..2]` / `funnel[{id,text}]` ↔ `level_1_self_service..3` / `funnel_levels[{order,text}]`) и SMARTER (`criteria.timeBound` ↔ плоский `time_bound`, включая `SendMessageRequest.active_field`); инициализация пустой формы по `version: 0` без авто-`PUT`, сохранение ввода пользователя при `409 ARTIFACT_VERSION_CONFLICT`, обновление `version` после `apply`.
- **ИИ-тренер, материалы и сеть:** фильтрация диалогов клиента по `module_type` из `GET /dialogs` (отказ от синтетического `demo-smarter` в пользу `POST /dialogs` / `GET /modules/{module}/dialog`), текстовые материалы через `GET/POST /materials` (загрузка файлов — Post-MVP), применение черновика через `POST /drafts/{id}/apply` (**без тела запроса** на Волне 1), `vite.config.ts` dev-proxy `/api → http://127.0.0.1:8000`, таймаут клиента `>= 75 с`, сохранение `client_message_id` для повторов и чёткое разделение `409 GENERATION_IN_PROGRESS` (polling `GET /dialogs/{id}` каждые `2 с`) vs `429 LLM_BUSY` (`Retry-After`).

---

## 7. Ключевые механизмы под капотом и деплой на VPS

1. **Пайплайн ИИ-хода и `AgentRunner` (`app/agent/` + `app/llm/gigachat.py`):**
   - **Без `LangChain` и `gigachat` SDK на этапе PERS:** прямой `httpx.AsyncClient(0.29.0)` на `https://api.giga.chat/v1`; `TokenManager` на `:9443/api/v2/oauth` с защитной нормализацией `expires_at` (`13` цифр в мс подтверждены), обновлением за 90 с под `asyncio.Lock` и штатным `401` refresh (`is_auth_call=1`, не тратит 3 логических шага, но входит в `60 с` дедлайн).
   - `ssl.create_default_context(cafile=...)` с цепочкой Минцифры (`Root` + `Sub CA`, подтверждено без `verify=False` на Python 3.14.7); `verify=False` запрещён в `prod`.
   - Блокировки, конкурентность и отмена: проверка готового ответа по `client_message_id` **до** очереди в LLM; транзакция сохранения user-сообщения и сборки контекста закрывается **до** ожидания `Semaphore(1)` (`min(10 с, остаток)` → `429 LLM_BUSY`; каждый вызов модели внутри 1 хода при захвате слота заново учитывает остаток `60 с`); после `asyncio.CancelledError` выдерживается **`GIGACHAT_CANCEL_COOLDOWN_SEC = 2.0`**.
   - Единый дедлайн **`LLM_TURN_DEADLINE_S=60`**, `max_model_requests = 3`, `retries=0` в транспорте; Шаг 1 (`function_call="auto"` + `functions`, `arguments` как `dict`), Шаг 2 (`functions_state_id` + `role="function"` + `function_call="none"` + `X-Session-ID` + флаг `json_schema`), Шаг 3 резервный repair (при остатке `>= 20 с`). Выход `get_materials` / `get_artifact` оборачивается в nonce-разделитель; `validate_draft` сверяет `cited_source_ids` и нормализованную цитату `quote` (Unicode NFC + переносы/пробелы, **без** `ё`/`е` и нечёткого матчинга) строго по **снимку материала, переданному модели в этом ходе**.
2. **Атомарный и безопасный `apply_draft`:**
   - `base_revisions_json` снимается строго **при сборке контекста**, а не при сохранении ответа модели.
   - Захват `pending → applying`, проверка `base_revisions_json`, запись версии в `artifacts`/`artifact_versions` (вкл. опциональный `rationale` в Волне 2; идемпотентный повтор не перезаписывает первую запись) и сохранение `applied` выполняются в **одной транзакции (`BEGIN IMMEDIATE`)**. При `DRAFT_STALE` откат полный.
   - Списки в `scope="field"`: модель возвращает **полный обновлённый список**, а `validate_draft` применяет **diff-гард** сохранения нетронутых элементов.
3. **Архитектура деплоя на VPS к пилоту `14–18.12`:**
   - Реверс-прокси **Caddy** отдаёт статический билд **React + TS + Vite** (`dist/`) и проксирует `/api/*` на backend с **одного origin** (`sslip.io` HTTPS). Таймаут прокси `>= 90s` (выше дедлайна `60 с`, клиент Vite `>= 75 с`).
   - Конфигурация к защите **19 декабря**: Docker `Python 3.12`, `--workers 1` + `SQLite WAL` (`BEGIN IMMEDIATE`) + `GigaChat PERS` (`Semaphore(1)`) + `REGISTRATION_ENABLED`/allowlist + дневной лимит ходов + структурированные JSON-логи задержек/`429`. Из-за ограничения Freemium в `1 поток` сессии `>= 3` команд проводятся в разнесённых слотах (после нагрузочного теста 3 одновременных аккаунтов до `9.12`). `PostgreSQL`, multi-worker, `SSE` и `Cloud.ru` (условный резерв) вынесены в **Post-MVP**.
   - **Резервный режим защиты:** локальный стенд с тем же API и `LLM_PROVIDER=mock`. *(Секретные детали сервера в публичный Git не помещаются.)*

---

## 8. Детальный поэтапный план реализации (Этап 0 → Stage 1 «База» → Спринты 1–3)

**Итоги Stage 0–1 (05.12.2026):** к показу Экватора выдана **чистая, полностью проверенная «База» (Stage 1)** на `mock`-провайдере с реальной SQLite WAL, сквозным сценарием (учитывающим имя проекта из `request.project_title`), `seed`-данными и замороженным `contracts/openapi.json` (`21` HTTP-операция на `16` путях). Далее план развивается по Спринтам 1–3.

### Что реализовано в Stage 1 (`21` HTTP-операция на `16` путях) и расширения Волны 1–2 / Post-MVP:
- **Служебные и Auth:**
  - `GET /api/v1/health` → `{"status": "ok", "llm_provider": "...", "db": "ok"}`
  - `POST /api/v1/auth/register` (`{name, email, password}` >= 8 симв.), `POST /api/v1/auth/login`, `GET /api/v1/auth/me`
- **Проекты, Онбординг и Обзор:**
  - `GET /api/v1/projects`, `POST /api/v1/projects`, `GET /api/v1/projects/{project_id}`, `PATCH /api/v1/projects/{project_id}` (`ConfigDict(extra="forbid")` — лишние поля вроде `name` отклоняются с `422 VALIDATION_ERROR`)
  - `PUT /api/v1/projects/{project_id}/onboarding` (устанавливает `onboarding_completed = true`; `experience_level <= 1000`)
  - `GET /api/v1/projects/{project_id}/overview` — вычисляемый маршрут: в **Stage 1** и базовом пилоте расчёт идёт по артефактам `ikr`, `research_plan`, `smarter`; для `canvas`, `story_map`, `backlog` и `sprint` (фаза `implementation`, заголовок **«Разработка»**) возвращается `not_started`; при `needs_idea_help == true` рекомендованный шаг → «Разобрать идею»
- **Артефакты (`ikr`, `research_plan`, `smarter`; `canvas`/`story_map` — Post-MVP):**
  - `GET /api/v1/projects/{project_id}/artifacts/{module}`
  - `PUT /api/v1/projects/{project_id}/artifacts/{module}` (создаёт очередную запись в `artifact_versions`, `source="manual"`)
  - *(Волна 2, опционально после репетиции)* `POST /api/v1/projects/{project_id}/artifacts/smarter/assess` — явный on-demand критик (`pass | missing | unknown`) по сохранённой `artifact_version` строго **вне** 3-шагового хода чата
- **Материалы *(Stage 1)*, Бэклог и `AgentBrief` *(условно Волна 2 / Post-MVP)*:**
  - `GET /api/v1/projects/{project_id}/materials`, `POST /api/v1/projects/{project_id}/materials` (`M01`/`R02` — готово в Stage 1)
  - *(Волна 2 только после репетиции основного пути, иначе Post-MVP)* ручной `GET/POST/PATCH/DELETE /api/v1/projects/{project_id}/backlog` (поля `executor: "human" | "agent"`, `executor_reason`; без агентного `upsert_items`) и идемпотентный `POST /api/v1/projects/{project_id}/backlog/{item_id}/agent-brief` (детерминированный пересчёт без записей в БД и без вызова LLM)
- **Диалоги ИИ-тренера и Черновики:**
  - `GET /api/v1/projects/{project_id}/dialogs`, `POST /api/v1/projects/{project_id}/dialogs`, `GET /api/v1/projects/{project_id}/dialogs/{dialog_id}`
  - `GET /api/v1/projects/{project_id}/modules/{module}/dialog` — **операция открытия модуля** (`get-or-create` первого диалога под `BEGIN IMMEDIATE`; не вызывать из фонового prefetch)
  - `POST /api/v1/projects/{project_id}/dialogs/{dialog_id}/messages` — ход тренера `{content, mode, active_field?, material_ids?, client_message_id}` (с опциональными полями стиля/подсказки в будущем только при обратной совместимости и включении в проверку повтора `client_message_id`)
  - `POST /api/v1/projects/{project_id}/drafts/{draft_id}/apply` — в **Stage 1** без тела запроса; если в **Волне 2** добавляется опциональный `rationale` («Почему это решение?»), **само тело запроса остаётся опциональным** (вызов без тела и `{}` сохраняют старое поведение, повтор `apply` не перезаписывает первую запись в `artifact_versions`)
  - `POST /api/v1/projects/{project_id}/drafts/{draft_id}/dismiss`

**Перенесено в Post-MVP (после 19 декабря):**
`sprints` (`/sprints/*`, `/tasks`, `/start`), `canvas`, `story_map`, агентный `backlog upsert_items`, `GET .../versions`, `POST .../restore`, `PATCH /artifacts/{module}`, `DELETE /projects/{id}`, `DELETE /dialogs/{id}`, `GET /theory/{module}` (статика на frontend), загрузка бинарных файлов, серверные фильтры бэклога, потоковый `SSE` и заголовок `Idempotency-Key`.

### Замороженные HTTP-примеры для React + TypeScript + Vite frontend

Все пути ниже имеют префикс `/api/v1/projects/{project_id}`. `mock` и живой `PERS`-агент возвращают строго одинаковые DTO; таймаут HTTP-клиента в Vite ставится `>= 75 с`.

1. **`POST /api/v1/projects/{project_id}/dialogs/{dialog_id}/messages`** (включая успешный повтор по `client_message_id`):
   - Запрос: `{"client_message_id": "uuid", "content": "Уточни вторую гипотезу по интервью M01", "mode": "research_plan", "active_field": "hypotheses"}` *(материалы подгружает сам агент через `get_materials` из каталога `available_materials`)*.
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
     *(Тот же `client_message_id` с другим payload → `409 CLIENT_MESSAGE_ID_CONFLICT`; повтор уже записанного `client_message_id` в активном статусе `running` (после F5) → `409 GENERATION_IN_PROGRESS`, после чего React поллит `GET /dialogs/{dialog_id}` каждые `2 с` до появления `assistant_message`; новый конкурирующий запрос с другим `client_message_id` во время активного хода → `429 LLM_BUSY` с `Retry-After`. Потоковый SSE вынесен в Post-MVP.)*
2. **`GET /api/v1/projects/{project_id}/dialogs/{dialog_id}`:** возвращает `{"id", "title", "module_type", "turns": [...]}` — каждый элемент `turns` имеет структуру `{user_message, assistant_message, run_status}` (`run_status`: `running | succeeded | failed | null`).
3. **`POST /api/v1/projects/{project_id}/drafts/{draft_id}/apply`** (в Stage 1 **без тела**; в Волне 2 опционально может принимать `{rationale?}`, при этом пустое тело и `{}` полностью сохраняют совместимость): возвращает `{"draft_status": "applied", "target": {"kind": "artifact", "id": "..."}, "artifact_version": 2, "updated_data": {...}}`. Ошибки: `409 DRAFT_STALE`, `409 DRAFT_DISMISSED`. После `apply` React обновляет локальное состояние артефакта и `version`.
4. **`PUT /api/v1/projects/{project_id}/artifacts/{module}`** (`GET` и `PUT` возвращают `{id, module_type, status, version, data}`; для пустого артефакта `version: 0`): запрос `{"expected_version": 2, "data": {...}}` (конфликт → `409 ARTIFACT_VERSION_CONFLICT`).

**Единые коды ошибок (`{"error": {"code", "message", "details"}}`):**
`AUTH_INVALID_CREDENTIALS` (`401`), `AUTH_TOKEN_EXPIRED` (`401`), `EMAIL_ALREADY_EXISTS` (`409`), `FORBIDDEN` (`403`), `NOT_FOUND` (`404`), `METHOD_NOT_ALLOWED` (`405`), `PAYLOAD_TOO_LARGE` (`413`), `VALIDATION_ERROR` (`422`), `GENERATION_IN_PROGRESS` (`409`), `CLIENT_MESSAGE_ID_CONFLICT` (`409`), `DRAFT_STALE` (`409`), `DRAFT_DISMISSED` (`409`), `ARTIFACT_VERSION_CONFLICT` (`409`), `LLM_BUSY` (`429` + `Retry-After`), `LLM_BUDGET_EXCEEDED` *(Волна 1)*, `LLM_REFUSED` (`422`), `SOURCE_NOT_IN_PROJECT` (`400`), `LLM_TIMEOUT` (`504`), `LLM_PROVIDER_ERROR` (`502`), `LLM_INVALID_JSON` (`502`), `SPRINT_CAPACITY_EXCEEDED` *(Post-MVP)*, `INTERNAL_ERROR` (`500`); внутренний `agent_runs.error_code` при отмене запроса — `LLM_CANCELLED`. *(Точные схемы заморожены в `contracts/openapi.json` — `21` HTTP-операция на `16` путях.)*

### 6.1. Стыковка с текущим прототипом Vite (`dev/frontend` → Волна 1 `6–9.12`)

В `main` и `dev/frontend` уже реализованы экраны регистрации, входа, создания проекта, 3-шагового онбординга, рабочего пространства со split-панелями, обзора проекта, ИИ-тренера с историей, теории, ИКР, плана исследования и SMARTER (пока на `localStorage`-моках). При переключении на REST API на **Волне 1** `contracts/openapi.json` остаётся каноном, а TS-адаптер фронта закрывает отличия на клиенте:
- **Порядок интеграции:** сначала на локальном/VPS backend в режиме `mock` проходится базовый сценарий (`вход → проект → онбординг → материал M01 → ИКР/План/SMARTER → ИИ-тренер → apply → F5`), затем включается живой `GigaChat PERS` без смены HTTP DTO. При ошибке API **запрещён** тихий откат в `localStorage`.
- **Auth и проект:** экран «Вход» (`288:2`) → `POST /auth/login`; передача `password` в `/auth/register`, сохранение JWT и асинхронный бутстрап `GET /auth/me` + `GET /projects`, выход на вход при `401`; маппинг `name ↔ title` (при возврате «Назад» из онбординга вызывать `PATCH /projects/{id}`, не повторный `POST`; лишние поля в `PATCH` дают `422`); онбординг `PUT /onboarding` вызывается на шаге 2 «Завершить» (`experience_level <= 1000`).
- **Обзор проекта и артефакты:** маппинг ключей UI `research | stories | sprints` ↔ API `research_plan | story_map | sprint` (фаза 3 имеет заголовок `Разработка`); маппинг ИКР (`levels[0..2]` / `funnel[{id,text}]` ↔ `level_1_self_service..3` / `funnel_levels[{order,text}]`) и SMARTER (`criteria.timeBound` ↔ плоский `time_bound`, вкл. `active_field`); инициализация пустой формы по `version: 0` без авто-`PUT`, сохранение пользовательского ввода при `409 ARTIFACT_VERSION_CONFLICT`, обновление `version` после `apply`.
- **ИИ-тренер, материалы и сеть:** фильтрация диалогов клиента по `module_type` из `GET /dialogs` (без `demo-smarter`), текстовые материалы через `GET/POST /materials` (загрузка файлов — в Post-MVP), применение черновика `POST /drafts/{id}/apply` (без тела на Волне 1), `vite.config.ts` dev-proxy `/api → http://127.0.0.1:8000`, таймаут клиента `>= 75 с`, сохранение `client_message_id` для повторов и чёткое разделение `409 GENERATION_IN_PROGRESS` (polling `GET /dialogs/{id}` каждые `2 с`) vs `429 LLM_BUSY` (`Retry-After`).

---

## 7. Ключевые механизмы под капотом и деплой на VPS

1. **Пайплайн ИИ-хода и `AgentRunner` (`app/agent/` + `app/llm/gigachat.py`):**
   - **Без `LangChain` и `gigachat` SDK на этапе PERS:** прямой `httpx.AsyncClient(0.29.0)` на `https://api.giga.chat/v1`; `TokenManager` на `:9443/api/v2/oauth` с нормализацией `expires_at`, обновлением за 90 с под `asyncio.Lock` и штатным `401` refresh (`is_auth_call=1`, не тратит 3 логических шага, но входит в `60 с` дедлайн).
   - `ssl.create_default_context(cafile=...)` с цепочкой Минцифры (`Root` + `Sub CA`); `verify=False` запрещён в `prod`.
   - Блокировки, конкурентность и отмена: проверка готового ответа по `client_message_id` **до** очереди в LLM; транзакция сохранения user-сообщения и сборки контекста закрывается **до** ожидания `Semaphore(1)` (`min(10 с, остаток)` → `429 LLM_BUSY`; каждый модельный вызов внутри 1 хода заново учитывает остаток `60 с` при захвате слота); после `asyncio.CancelledError` выдерживается **`GIGACHAT_CANCEL_COOLDOWN_SEC = 2.0`**.
   - Единый дедлайн **`LLM_TURN_DEADLINE_S=60`**, `max_model_requests = 3`, `retries=0` в транспорте; Шаг 1 (`function_call="auto"` + `functions`), Шаг 2 (`functions_state_id` + `role="function"` + `function_call="none"` + `X-Session-ID` + флаг `json_schema`), Шаг 3 резервный repair (при остатке `>= 20 с`). Выход `get_materials` / `get_artifact` оборачивается в nonce-разделитель; `validate_draft` сверяет `cited_source_ids` и нормализованный текст `quote` (NFC + переносы/пробелы, без `ё`/`е` и без fuzzy-матчинга) строго по снимку материала, переданному модели в этом ходе.
2. **Атомарный и безопасный `apply_draft`:**
   - `base_revisions_json` снимается строго **при сборке контекста**.
   - Захват `pending → applying`, проверка ревизий, запись в `artifacts`/`artifact_versions` (вкл. опциональный `rationale` при его передаче в Волне 2, без перезаписи при повторе) и перевод в `applied` выполняются в **одной транзакции (`BEGIN IMMEDIATE`)**. При `DRAFT_STALE` откат полный.
   - Списки в `scope="field"`: модель возвращает **полный обновлённый список**, а `validate_draft` применяет **diff-гард** сохранения нетронутых элементов.
3. **Архитектура деплоя на VPS к пилоту 14–18 декабря:**
   - Реверс-прокси **Caddy** отдаёт статический билд **React + TS + Vite** (`dist/`) и проксирует `/api/*` на backend с **одного origin** (`sslip.io` HTTPS). Таймаут прокси `>= 90s` (выше дедлайна `60 с`, клиент Vite `>= 75 с`).
   - Конфигурация для 19.12: Docker `Python 3.12`, `--workers 1` + `SQLite WAL` (`BEGIN IMMEDIATE`) + `GigaChat PERS` (`Semaphore(1)`) + `REGISTRATION_ENABLED`/allowlist + дневной лимит ходов + структурированные JSON-логи задержек/`429`. Из-за ограничения Freemium в `1 поток` пилотные сессии `>= 3` команд проводятся в разнесённых временных слотах (после обязательного нагрузочного теста 3 одновременных аккаунтов до `9.12`).
   - **Резервный режим защиты:** локальный стенд с тем же API и `LLM_PROVIDER=mock`. *(Секретные детали сервера в публичный Git не помещаются.)*

---

## 8. Сжатая дорожная карта до финальной защиты (`19.12.2026`) → Post-MVP

**Выполнено (05.12.2026 — Экватор):**
- **Этап 0 (`PERS-spike`):** подтверждены на `Python 3.14.7 + httpx 0.29.0` + CA Минцифры OAuth `:9443`, `api.giga.chat/v1`, нативный `functions` + `json_schema`, кэш `X-Session-ID` (~94.5%), `GIGACHAT_CANCEL_COOLDOWN_SEC = 2.0` и дедлайн `60 с`. В кабинете Freemium доступно ~365M токенов (`Ultra` 50M, `Max` ~25M, `Pro` ~40M, `Lite` ~250M), строго `1 поток`.
- **Этап 1 (`Stage 1` «База»):** реализованы `21` HTTP-операция на `16` путях (`contracts/openapi.json`), `9` таблиц SQLite WAL, `seed.py`, `MockLLMProvider`, `43` теста `pytest`, `2x Hurl smoke`, а также UI-прототип в `frontend/` и синхронизация правил агентов.

### Волна 1 (`6–9 декабря`) — Сквозная связка на VPS, живой PERS, цитаты и CI
1. **Стыковка Vite SPA + VPS + CI:** подключить `frontend/src/` к `/api/v1` (по чеклисту §6.1: сперва на локальном `mock`), настроить `.github/workflows/ci.yml` (`ruff`, `mypy`, `pytest` на `mock`, `frontend npm run build`), развернуть Docker (`Python 3.12`) + **Caddy** single-origin (`>= 90s`, `--workers 1`, лимиты `/auth/*`, `REGISTRATION_ENABLED`/allowlist, дневной бюджет ходов).
2. **Живой `AgentRunner` (`app/agent/` + `gigachat.py` + `gateway.py` + `prompts.py`):** цикл `max_model_requests = 3`, дедлайн `60 с`, `Semaphore(1)`, cooldown `2.0s`, read-tools `get_materials` (по коду) и `get_artifact` с nonce-обёртками, нормализованная **slice-проверка цитат** по фактически переданному снимку, `agent_runs` + редактированные `agent_steps` в `messages.meta_json`, структурированные JSON-логи задержек/`429`, `test_gigachat_oauth.py` (`MockTransport`) и slice-тесты парсера.
3. **Промпты v2.1 + замеры PERS до 9 декабря:** перенести канон из `ai/prompts/` в `backend/data/prompts/` с одним базовым стилем `teach` (1 шаг за ход, починка пробела, без мета-болтовни про методику). Провести сравнительный замер **`GigaChat-2-Pro` vs 1 кандидат (`GigaChat-3-Ultra` или `GigaChat-2-Max`)** и **стресс-тест 3 одновременных ходов с разных аккаунтов на VPS** (плюс длинный материал, отмена и повтор после F5).

### Волна 2 (`10–13 декабря`, заморозка 13.12) — Стабилизация, сухой пилот и отобранные дополнения
1. **Alembic до изменения схемы:** подключить `Alembic` (baseline-миграция, проверка и на чистой БД, и на копии базы Stage 1).
2. **Приоритетные дополнения (после стабильной работы Волны 1):**
   - опциональное поле `rationale` («Почему это решение?») при `apply_draft` *(тело запроса остаётся опциональным, запись на `artifact_versions`, повтор не перезаписывает)*;
   - только после зелёной репетиции основного пути: ручной CRUD `backlog_items` (`executor: human | agent`, `executor_reason`, без агентного `upsert_items`) + идемпотентный детерминированный `POST /projects/{id}/backlog/{item_id}/agent-brief` и, при запасе времени, on-demand SMARTER-критик (`POST .../smarter/assess`) вне чата.
3. **Живой прогон поддерживаемых evals (`evals/run.py`) и подготовка пилота:** прогнать на живом PERS поддерживаемые сценарии (`E01`, `E02`, `E04`, `E05`, адаптированный анти-спойлер на ИКР/SMARTER), детерминированные `E09`/`E10` в `pytest` (`E03`/`E06`/`E07`/`E08` — вне объёма 19.12); подготовить **протокол замера** с тремя явными числителями/знаменателями и учётом ошибок/таймаутов.
- **Go/No-Go Гейт на 13 декабря (заморозка релиза перед пилотом):**
  1. Весь клиентский сценарий Stage 1 (вход → проект → онбординг → `M01` → ИКР/План/SMARTER → ход → `apply` → F5) проходит в браузере через VPS.
  2. Живой `GigaChat PERS` выдаёт применимый черновик с проверенной цитатой по снимку.
  3. Повторы `client_message_id`, `409 GENERATION_IN_PROGRESS` (F5), `429 LLM_BUSY` и `409 DRAFT_STALE` не портят данные.
  4. Минимум `3` команды записаны на апробацию и утверждён протокол оценки всех 3 метрик кейса.

### Волна 3 (`14–18 декабря`) → Защита (`19 декабря`)
- Провести **апробацию минимум на 3 командах** (в разнесённых временных слотах на одном зафиксированном релизе; для каждой сессии фиксировать версию сборки, промпта и модели; правки только критичных блокеров с отметкой в отчёте замера).
- Собрать числитель и знаменатель по всем 3 метрикам кейса (цель `>= 80%`: валидность артефактов, полезность подсказок, объяснение решений участниками; при `n = 3` — `3/3`), отрепетировать защиту на VPS и подготовить резервный локальный стенд на `mock`.
- **19 декабря:** Финальная защита MVP.

### Post-MVP (развитие после 19 декабря)
1. Оставшиеся модули: `sprints` (`/tasks`, `/start`, ёмкость), `canvas`, `story_map` (после решения дизайнера `1280` vs `1440`), агентный `backlog upsert_items`, загрузка файлов, версии/restore, `project_memory`.
2. Поиск, стриминг и трассировка: SQLite **FTS5** (`search_materials`), отдельные таблицы `agent_steps` и `ai_call_logs`, гибридный потоковый **SSE** (`AgentStreamEvent` с `Last-Event-ID`).
3. Масштабирование: `Cloud.ru` (`openai_compat` + `Semaphore(16)` после полной регрессии адаптера и `E01–E10`/`R1–R5`, оценка `PydanticAI`/`LangGraph`), миграция SQLite → **PostgreSQL + `asyncpg` + `pgvector`**, DB-level locks и `--workers > 1`.
