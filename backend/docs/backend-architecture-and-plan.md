# DreamForge Backend — структура, архитектура и план реализации

> [!NOTE]
> Техническая спецификация и дорожная карта `backend` (**Backend API Freeze `2b01d02` в `main`** → **Шаг `2.3` подготовка до объединения** → **Шаг `2.4` объединение с `frontend` и фиксы до `14.12`** → **полировка, VPS и пилот `14–18.12`** → **защита MVP `19.12.2026`** → `Post-MVP`). Включены **все 10 требований слайда УрФУ**, **все 17 экранов Figma `0:1` (`1280×732`)** и **все 6 разделов `320:3`**. Решения: [ADR 0002](../../docs/decisions/0002-backend-stack.md), [ADR 0005](../../docs/decisions/0005-llm-json-contract-and-providers.md), [contracts/backend-ai.md](../../contracts/backend-ai.md), [ai-engineer-package-v2.md](ai-engineer-package-v2.md).

---

## 1. Технологический стек, провайдеры и инварианты

- **Модульный монолит (`api/v1 → services → agent → llm / storage → schemas / models`):** `Python 3.12+` (Docker/CI `3.12`, локально `3.14.7`, `ruff target-version="py312"`), `FastAPI >= 0.165` (`lifespan`, `telemetry={"logs": False}`, `max_body_size=None` + `BodySizeLimitMiddleware 1 МБ`), `Pydantic v2`, `httpx==0.29.0` (без `gigachat` SDK/`LangChain`), **`sqlalchemy[asyncio]>=2.0.40,<2.2`** (pinned `2.1.9`) + `aiosqlite`, `alembic==1.20.1`, `pytest-asyncio` (`lifespan_context` + `ASGITransport`).
- **Auth & CORS:** `pwdlib[argon2]` в `run_in_threadpool` под `AUTH_ARGON2_MAX_CONCURRENCY` (`429 AUTH_BUSY`, `track_shielded`), `PyJWT` (`HS256`, `24 ч`, `JWT_SECRET >= 32` байт), `CORSMiddleware` (`expose_headers=["Retry-After"]`, без `*`), JSON `/auth/login`, 4 `ErrorResponse`-обработчика (`404` для чужих ID), `RateLimiter` (`OrderedDict(max_keys=10_000)` → `429 RATE_LIMITED`) + per-email backoff (`429 AUTH_RATE_LIMITED`), опц. инвайт-код/домены (`403`), `hide_input_in_errors=True`, JSON-логи с `SecretRedactingFilter`.
- **SQLite WAL & Миграции:** `isolation_level=None` + connect-листенер (`busy_timeout=5000` → `foreign_keys=ON` → `synchronous=NORMAL`), `hide_parameters=True`, `UTCDateTime`, короткие `begin_immediate(...)` (всегда закрываются до Argon2 и до LLM), `--workers 1`, `asyncio.Lock` в `apply_draft`. В `LLM_ENV=prod` отключены `create_all()`, `seed.py`, `/docs`, `/redoc`, `/openapi.json` и `verify=False`.
- **LLM и агент:** детали `AgentRunner`, `ToolRegistry` (`5` read-tools `0 PII`), `S1–S4`, дедлайна `60 с` и выбора **`GigaChat-2-Pro`** (`PERS` План A vs условный План B `Cloud.ru`) — в [ai-engineer-package-v2.md](ai-engineer-package-v2.md) и [contracts/backend-ai.md](../../contracts/backend-ai.md).
- **Сенсоры:** `ruff format --check`, `ruff check`, `mypy --strict`, `pytest`, `alembic upgrade head && alembic check`, `run_evals.py`, `hurl --test backend\tests\smoke.hurl`, `.\scripts\check-scope.ps1` и CI [ci.yml](../../.github/workflows/ci.yml).

---

## 2. Матрица соответствия Figma (`0:1` 17 экранов + `320:3` 6 разделов) и 10 требованиям кейса → Backend → Этапы

Страницы Figma: **«К разработке»** (`0:1`, `17` экранов `1280×732`), **«Логика интерфейса»** (`320:3`, `6` разделов) и **«Черновик»** (`294:2` — исключён при расхождениях).

### 2.1. Покрытие 17 экранов `0:1` и 10 требований к 19 декабря

| № / Треб. | Экран в Figma (`0:1`) / UX-поток | Реализация на backend (`main 2b01d02`) | Статус (`Back → UI`) |
|---|---|---|---|
| **—** | Регистрация (`1:1356`), Вход (`288:2`), Создание проекта (`1:2684`), Онбординг (`1:1803`), Обзор (`78:2`) | `users`, `projects`, `project_members`, `onboarding_json` (`<= 1000`), `GET /overview` (7 модулей + `needs_review` + `current_stage`) | **Backend ✅ → UI 🔜 2.4** |
| **—** | ИИ-тренер (`78:212`), История (`109:2`), Выбор (`303:2`), Теория (`316:26`) | `dialogs (last_activity_at)`, `messages (author_user_id)`, `POST /dialogs/first-message`, `user_preferences.theory_seen_tools_json` | **Backend ✅ → UI 🔜 2.4** |
| **1–3** | **ИКР (`1:708`)**, **План исследования (`92:212`)**, **SMARTER (`124:2`, `130:2`)** | `artifacts` (`ikr`, `research_plan` 6 секций / гипотезы опц., `smarter` 7 критериев), `artifact_versions` (+ `rationale`) | **Backend ✅ → UI 🔜 2.4** |
| **4** | **Lean Canvas (`92:422`)** | `artifacts (canvas)`: 9 списочных блоков `[{id, text}]` без `open_questions`, ID-diff-гард, режим `canvas` | **Backend ✅ → UI 🔜 2.4** |
| **5** | **Исследования (проведение + синтез)** *(вкладка «Материалы и анализ»)* | `materials` (`M01/R02`, `survey`, `planned\|conducted`, `PATCH /materials/{id}`) + `artifacts (research_analysis)` + режим `research_analysis` | **Backend ✅ → UI 🔜 2.4** |
| **6** | **User Story Map (`92:632`; `294:684` исключён)** | `artifacts (story_map)`: `roles → goals → tasks` со стабильными ID (`<= 500` узлов, 3-уровневый diff-гард), режим `story_map` | **Backend ✅ → UI 🔜 2.4** |
| **7** | **Бэклог продукта (`92:842`)** *(обучение агентной разработке)* | `backlog_items` (`story\|task\|bug\|improvement`), фильтры, `/reorder`, `executor: human\|agent`, `/agent-brief`, AI `upsert_items` + `duplicate_warnings` | **Backend ✅ → UI 🔜 2.4** |
| **8** | **Планирование спринта (`92:1052`)** | `sprints` + `sprint_items` (`<= 1 active`), `team_availability` (часы + резерв + `notes`), детерм. ёмкость `hours\|sp`, план с ИИ-агентами, `/start\|complete` | **Backend ✅ → UI 🔜 2.4** |
| **9** | **Daily / Demo / Retro** *(вкладка «Встречи команды»)* | `team_reviews` (`daily\|demo\|retro`, `sprint_id`), `GET/POST/PATCH /team-reviews`, режим `team_review` | **Backend ✅ → UI 🔜 2.4** |
| **10** | **Команды `5–7` человек** *(панель участников)* | `project_members (owner\|member, <= 7)`, `GET/POST/DELETE .../members` (чистит `workspace` и `assignee_user_id`), общие чаты | **Backend ✅ → UI 🔜 2.4** |

### 2.2. Покрытие функциональной спецификации Figma `320:2` → `320:3` (все 6 разделов)

| Раздел `320:3` | Реализация (`backend` ✅ `main 2b01d02` → `frontend` 🔜 `2.4`) |
|---|---|
| **01–02 Вкладки и Панели** | До 10 вкладок, до 2 панелей, DnD/resize/maximize/sidebar в `project_workspace` (`GET/PUT .../workspace` + `revision`) |
| **03–04 Теория и Тренер** | Монотонные флаги `user_preferences` (на аккаунт) и `project_workspace` (на `project+user`), смена `mode`/`active_field`/`target_id` на каждом ходе без потери чата |
| **05–06 Диалоги и Сохранение** | Ленивое создание на 1-м сообщении (`POST /dialogs/first-message`), сортировка `last_activity_at DESC`, восстановление между F5/сессиями без `localStorage` |

---

## 3. Архитектурные приоритеты к защите 19 декабря и границы Post-MVP

- **В контуре `19.12`:** все **10 требований кейса**, **17 фреймов `0:1`** и **6 разделов `320:3`** (`AgentBrief` и задачи ИИ-агентов в спринте — продуктовые инструменты обучения агентной разработке).
- **Осознанный Post-MVP (строго после `19.12`):** `PostgreSQL + asyncpg + pgvector`, `--workers > 1` с DB-locks, потоковый `SSE` (`AgentStreamEvent`), загрузка бинарных файлов, `FTS5` / `search_materials`, отдельные таблицы трасс `agent_steps`/`ai_call_logs`, `project_memory`, UI отката версий (`GET .../versions`, `POST .../restore`), внечатовый SMARTER-критик и автозапуск внешних кодинг-агентов.

---

## 4. Структура кода `backend/` и архитектура LLM-шлюза

```text
backend/
├── app/
│   ├── main.py                  # FastAPI + lifespan (create_all только в dev; prod скрывает /docs и чистит running)
│   ├── config.py                # Settings (.env): БД, JWT, CORS, инвайт/домены, rate-limits, квоты, провайдеры
│   ├── core/                    # security, errors, concurrency, rate_limit, logging
│   ├── storage/                 # database.py (WAL, begin_immediate, begin_read_snapshot) + models.py (16 таблиц)
│   ├── schemas/                 # Pydantic v2 схемы (auth, project, membership, workspace, material, artifact, backlog, sprint, team_review, dialog)
│   ├── services/                # auth, membership, project, workspace, material, artifact, backlog, sprint, team_review, dialog, draft, trainer
│   ├── agent/                   # runner.py (loop max=3/60с), tools.py (5 read-tools + validate_draft), events.py (Redaction)
│   ├── llm/                     # base.py, gigachat.py (httpx/PERS), openai_compat.py (Cloud.ru), mock.py, gateway.py, parser.py, prompts.py
│   ├── api/                     # deps.py + v1/ (health, auth, projects, members, workspace, artifacts, materials, backlog, sprints, team_reviews, dialogs, drafts)
│   ├── seed.py                  # Демо-сид («Сканер подписок» + M01 + owner)
│   └── export_openapi.py        # Выгрузка contracts/openapi.json со стабильными operationId
├── alembic/                     # env.py + versions/ (0001_stage1_baseline .. 0004_wave2_backlog_sprints_reviews)
├── data/prompts/                # Единый SSOT промптов v2.1 (10 режимов + json-first-v2.json; правят backend и ai)
├── scripts/                     # load_test_3_accounts.py, run_evals.py (E01–E12)
└── tests/                       # conftest.py + 21 test-модуль (172 pytest) + smoke.hurl (20/20)
```

Конфигурация CI и VPS-деплоя: [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml), `.dockerignore` и `deploy/` ([deploy/README.md](../../deploy/README.md)).
**Границы `app/llm/`:** транспорт (`gigachat`, `openai_compat`, `mock`) отдаёт только `ChatCompletionResponse`; цикл — в `agent/runner.py`, парсинг/валидация — в `llm/parser.py`, дедлайн `60 с` и `Semaphore` — в `llm/gateway.py`.

---

## 5. Схема базы данных (`16` таблиц SQLite WAL + Alembic `0001`–`0004`)

| Таблица | Ключевые колонки и ограничения | Назначение |
|---|---|---|
| `users`, `projects`, `project_members` | `users` (Argon2); `projects` (`backlog_version`, `next_material_no`); `project_members` (`owner\|member`, `<= 7`, `UNIQUE(project_id, user_id)`) | Учётные записи, проекты и доступ команд `5–7` чел. (включая `get_accessible_project`) |
| `project_workspace`, `user_preferences` | `project_workspace` (`project_id, user_id`, `revision`, `state_json`); `user_preferences` (`theory_seen_tools_json`) | Состояние `320:3` (вкладки `<= 10`, панели, скролл, монотонные флаги показа) |
| `artifacts`, `artifact_versions` | `artifacts` (`6` модулей, `status`, `current_version`, `data_json`); `artifact_versions` (`source`, `draft_id`, `rationale`) | Версионированные артефакты (`ikr`, `research_plan`, `research_analysis`, `smarter`, `canvas`, `story_map`) |
| `materials` | `code (M01/R02)`, `kind (note\|interview\|survey)`, `status (planned\|conducted)`, `conducted_at`, `plan_action_ref`, `created_by (SET NULL)` | Проведение и материалы исследований без бинарных загрузок |
| `backlog_items` | `item_type (story\|task\|bug\|improvement)`, `priority`, `status`, `assignee_user_id`, `executor (human\|agent)`, `executor_reason`, `position`, `version` | Бэклог `92:842`, перестановка, `AgentBrief` и AI `upsert_items` по `id`+ревизии |
| `sprints`, `sprint_items` | `sprints` (`status`, `team_availability_json`, `capacity_unit/limit`, `implementation_plan_json`, `version`, `uq_sprints_project_active`); `sprint_items` | Макс. 1 `active` спринт на проект, детерминированный контроль ёмкости |
| `team_reviews` | `sprint_id (SET NULL)`, `kind (daily\|demo\|retro)`, `review_date`, `author_user_id`, `version`, `data_json` | Протоколы встреч Daily / Demo / Retro и шаги улучшения |
| `dialogs`, `messages` | `dialogs` (`last_activity_at`); `messages` (`author_user_id RESTRICT`, `CHECK`, `UNIQUE(dialog_id, author_user_id, client_message_id)`, `meta_json`) | Общие чаты проекта (`last_activity_at DESC`) и трассы `agent_steps` |
| `ai_drafts`, `agent_runs` | `ai_drafts` (`target_kind\|id`, `base_revisions_json`, `status`); `agent_runs` (`uq_agent_runs_running`, covering-индексы бюджета S1, reaper `> 75 с`) | Multi-target HITL, идемпотентность, макс. `1 running` на диалог, квоты LLM |

**Регламент Alembic:** обратимые ревизии `0001–0004` без `server_default` и с `PRAGMA foreign_key_check == []`, проверяются на пустой БД, апгрейде Stage 1 и рестарте SQLite (`create_app`). На VPS перед стартом выполняется `alembic upgrade head && alembic check`. При правке JSON присваивать новый `dict`/`list`, даты строго в **UTC**.

---

## 6. Спецификация REST API (`/api/v1` — Freeze `46` операций на `33` путях)

Канонический контракт — [`contracts/openapi.json`](../../contracts/openapi.json) (`Authorization: Bearer <jwt>`, чужой ID → `404 NOT_FOUND`, единый `ErrorResponse`, в `prod` скрыты `/docs`/`/redoc`/`/openapi.json`).

| Раздел | Маршруты (`/api/v1/...`) | Ключевое поведение и защиты |
|---|---|---|
| **Health & Auth** | `GET /health`, `POST /auth/register\|login`, `GET /auth/me` | JSON-логин (пароль `8..128`), JWT `24 ч`, опц. инвайт/домены, `AuthBusy`/`Backoff` |
| **Проекты, команда, обзор** | `GET/POST /projects`, `GET/PATCH /projects/{id}`, `GET/POST/DELETE .../members`, `PUT .../onboarding`, `GET .../overview` | `PATCH extra="forbid"`, макс. `7` чел. (удаление чистит `workspace` и `assignee_user_id`), расчёт 7 модулей + `needs_review` + `current_stage` |
| **Workspace (`320:3`)** | `GET/PUT /projects/{id}/workspace`, `GET/PUT /users/me/preferences` | Вкладки `<= 10`, панели, `revision` (`409 WORKSPACE_VERSION_CONFLICT`), монотонные флаги |
| **Артефакты и материалы** | `GET/PUT .../artifacts/{module}`, `GET/POST/PATCH .../materials` | `6` модулей, `PUT` с `expected_version` (пустой стартует с `0`), гипотезы `research_plan` опц. для `done`, `planned\|conducted` |
| **Бэклог (`92:842`)** | `GET/POST/PATCH/DELETE .../backlog`, `POST .../reorder`, `POST .../{item_id}/agent-brief` | Поиск `q`, фильтры `type/priority/status/assignee/executor`, перестановка по `backlog_version`, детерм. `AgentBrief` |
| **Спринты и встречи** | `GET/POST/GET{sid}/PATCH .../sprints`, `PUT .../items`, `POST .../start\|complete`, `GET/POST/PATCH .../team-reviews` | `draft → active → completed` (read-only), макс. 1 `active` (`409 ACTIVE_SPRINT_EXISTS`), ёмкость (`409 SPRINT_CAPACITY_EXCEEDED`), `daily\|demo\|retro` |
| **Диалоги ИИ** | `GET .../dialogs`, `GET .../dialogs/{id}`, `POST .../dialogs/first-message`, `POST .../dialogs/{id}/messages` | Ленивое создание `first-message`, per-turn `mode/active_field/target_id`, retry: свой активный → `409 GENERATION_IN_PROGRESS` (polling `2 с`), чужой → `429 LLM_BUSY` |
| **HITL Черновики** | `POST .../drafts/{draft_id}/apply`, `POST .../dismiss` | `requestBody.required=false` (`apply` без тела / `{}` / `{rationale}`), однократное `rationale`, захват `pending → applying`, `409 DRAFT_STALE` |

**Замороженные HTTP-примеры (клиентский таймаут `>= 75 с`):**
1. `POST /dialogs/{id}/messages` с `{"client_message_id": "...", "content": "...", "mode": "research_plan", "active_field": "hypotheses"}` → `{user_message, assistant_message {turn_id, reply, questions, quick_replies, cited_source_ids, evidence_quotes, agent_steps, draft}}` (таблица `Retry`: тот же ID + другой payload → `409 CLIENT_MESSAGE_ID_CONFLICT`, свой `running` → `409 GENERATION_IN_PROGRESS`, чужой ход → `429 LLM_BUSY`).
2. `GET /dialogs/{id}` → `{id, title, module_type, turns: [{user_message, assistant_message, run_status}]}`.
3. `POST /drafts/{draft_id}/apply` (опц. `{rationale?}`) → `{draft_status: "applied", target, artifact_version, updated_data}` (`409 DRAFT_STALE` / `DRAFT_DISMISSED`).
4. `PUT /artifacts/{module}` с `{"expected_version": 2, "data": {...}}` → `{id, module_type, status, version, data}` (`409 ARTIFACT_VERSION_CONFLICT`).

**Коды ошибок:** `AUTH_INVALID_CREDENTIALS`, `AUTH_TOKEN_EXPIRED`, `AUTH_BUSY`, `AUTH_RATE_LIMITED`, `RATE_LIMITED`, `REGISTRATION_INVITE_REQUIRED`, `REGISTRATION_DOMAIN_NOT_ALLOWED`, `EMAIL_ALREADY_EXISTS`, `FORBIDDEN`, `NOT_FOUND`, `METHOD_NOT_ALLOWED`, `PAYLOAD_TOO_LARGE`, `VALIDATION_ERROR`, `PROJECT_MEMBER_LIMIT_EXCEEDED`, `OWNER_CANNOT_LEAVE`, `QUOTA_EXCEEDED`, `WORKSPACE_VERSION_CONFLICT`, `DIALOG_ALREADY_EXISTS`, `GENERATION_IN_PROGRESS`, `CLIENT_MESSAGE_ID_CONFLICT`, `DRAFT_STALE`, `DRAFT_DISMISSED`, `ARTIFACT_VERSION_CONFLICT`, `SPRINT_CAPACITY_EXCEEDED`, `ACTIVE_SPRINT_EXISTS`, `LLM_BUSY`, `LLM_BUDGET_EXCEEDED`, `LLM_REFUSED`, `SOURCE_NOT_IN_PROJECT`, `LLM_TIMEOUT`, `LLM_PROVIDER_ERROR`, `LLM_INVALID_JSON`, `INTERNAL_ERROR`.

### 6.1. Стыковка Vite SPA (`dev/frontend` — Шаг `2.4` против локального `/api/v1`)

1. **Сеть и без тихого фолбэка:** Vite dev-proxy `/api → http://127.0.0.1:8000` (на сервере — Caddy), таймаут клиента `>= 75 с`. При ошибке HTTP показывать явную ошибку (тихий откат в `localStorage` **запрещён**).
2. **Auth и проект (`5–7` чел.):** JWT (`/auth/login`, `/auth/register`, `GET /auth/me` + `GET /projects`), `name ↔ title` в `PATCH /projects/{id}`, `PUT /onboarding`, управление участниками (`/members`).
3. **Workspace `320:3` и ревизии:** перенос `workspaceStorage.ts` на `GET/PUT /projects/{id}/workspace` + `/users/me/preferences`; сохранять ввод при `409`; в общих чатах показывать `author_name` и `run_status`.
4. **Модули и ИИ-тренер:** маппинг `research|stories|sprints ↔ research_plan|story_map|sprint`, `timeBound ↔ time_bound`, `Canvas` списками `{id,text}`, канон `USM 92:632`; новый чат через `POST /dialogs/first-message`, смена инструмента шлёт свежие `mode`/`active_field`/`target_id`; polling `GET /dialogs/{id}` каждые `2 с` при `409 GENERATION_IN_PROGRESS`; `POST /drafts/{id}/apply` без тела / `{}` / `{rationale}`.

---

## 7. Ключевые механизмы под капотом и регламент VPS

- **AgentRunner + GigaChat PERS:** `ToolRegistry` (`5` read-tools с `nonce` и санитайзером схем без `anyOf`/`default: null`), цикл `max_model_requests = 3` (`auto → none → repair` в `60 с`), `Semaphore(1)` на каждый модельный вызов, `cooldown = 2.0 с`, проверка цитат NFC-срезом, Redaction `agent_steps`. Подробности и промпты `backend/data/prompts/` — в [ai-engineer-package-v2.md](ai-engineer-package-v2.md).
- **Атомарный multi-target `apply_draft`:** `base_revisions_json` снимается при сборке контекста; в одной `BEGIN IMMEDIATE` перепроверяется членство, захватывается `pending → applying`, проверяются ревизии (`409 DRAFT_STALE`) и ёмкость (`409 SPRINT_CAPACITY_EXCEEDED`), пишется однократное `rationale`.
- **Инфраструктура VPS (`deploy/`, не удаляется):** Docker `Py 3.12` + Caddy single-origin (CSP, HSTS, таймаут `>= 90 с`), безопасный апгрейд SQLite с бэкапом и откатом описаны в [deploy/README.md](../../deploy/README.md).

---

## 8. Дорожная карта до защиты (`19.12.2026`)

### Выполнено (`PR #62–#63`, `PR #67–#72`, `main 2b01d02`)
- **Stage 0–1 + Инфраструктура (`PR #62–#63`):** `PERS-spike` `6/6` (`api.giga.chat/v1`, `X-Session-ID`, `60 с`), CI (`ci.yml`), VPS Docker+Caddy (`deploy/`) и `load_test_3_accounts.py`.
- **Волна 1 (`1.1–1.2`, `PR #67–#70`):** Alembic `0001–0002`, команды `5–7` чел., `320:3` API, общие чаты `first-message`, `S1–S4`, `AgentRunner`/`GigaChatProvider` и live **Доказательство №1** (`GigaChat-2-Pro E01,E02,E04,E08 → 4/4 PASS`, `0 repair` против `3/4` у `3-Ultra`).
- **Волна 2 (`2.1–2.2`, `PR #71–#72` — Backend API Freeze):** Alembic `0003–0004` (`16` таблиц), `46` операций `/api/v1` (все `10` режимов и `10/10` требований: `Canvas`, `USM`, `materials` + `research_analysis`, `needs_review`, `backlog`, `sprints`, `team_reviews`, multi-target HITL), `5` read-tools `0 PII`, **`172` pytest**, `smoke.hurl` (`20/20`), `mock evals` (`10/10`), live `GigaChat-2-Pro E01–E08 PASS` (`0 repair`).

### Шаг `2.3` (`9–11.12`) — что осталось до объединения с `frontend`
1. **AI (`@salkaroo`, `dev/ai`):** ревью/доработка `10` промптов напрямую в `backend/data/prompts/` (SSOT), оформление `docs/decisions/0004-llm-selection.md` и оценка рубрик `R1–R5`; после мержа `dev/ai → main` backend запускает контрольный прогон `pytest backend\tests\test_parser.py` + `run_evals.py` (`mock` и live `GigaChat-2-Pro`).
2. **Локальный стенд `backend`:** подготовка `.env` (`LLM_PROVIDER=mock` / локальный `gigachat`), прогон `alembic upgrade head` → `python -m app.seed` → `uvicorn --workers 1` для стыковки с Vite SPA.
3. **Решение по `IKR ↔ Research` (`@shtukaturka228` + `@adoroannegare`):** если оба дают ОК на опциональные `ikr.data.product_concept` (`null`), `research_plan.data.research_title` (`""`, `<= 200`) и `confirmed_ikr` в `mode=research_plan` (`0` миграций БД, `0` новых маршрутов; статус `done` не блокируется, `extra="forbid"` + field-guard, передача строго в `messages[-1]` с `nonce`/S4 без сброса `messages[0]`) — backend вносит микро-PR до `14.12`; иначе остаётся в бэклоге Post-MVP.

### Шаг `2.4` (до `14.12` — объединение `frontend ↔ backend`, реактивные фиксы и Feature Freeze)
- **Объединение `frontend ↔ backend` (`@adoroannegare`, `dev/frontend`):** привязать все `17` экранов `0:1`, `6` разделов `320:3` и 3 потока («Материалы и анализ», «Встречи», «Команда 5–7 чел.») к локальному `/api/v1` строго без тихого фолбэка в `localStorage`.
- **Реактивные фиксы `backend`:** точечные исправления расхождений DTO, статусов, краевой валидации и промптов, выявленных при стыковке `frontend`/`ai`/`design`.
  - **Обязательные инварианты:** (1) 100% обратная совместимость `/api/v1` (вкл. `POST /drafts/{id}/apply` без тела и `{}`); (2) при любом изменении схем — экспорт `contracts/openapi.json` и обновление `test_openapi_snapshot.py` **отдельным коммитом `docs(contracts): ...`**; (3) **регрессионный `pytest`** на каждый баг + полный прогон сенсоров (`ruff`, `mypy --strict`, `pytest`, `alembic check`, `smoke.hurl`).
- **Локальный 12-шаговый E2E (`frontend` + `backend`):** проход всего сценария от регистрации и ИКР до Спринтов и Retro в браузере (вкл. `F5`, смену проектов и 2 участников) + `E01–E12` (`run_evals.py`).

### Гейт заморозки фич `14.12` (Feature Freeze)
1. Пройдена матрица **10 требований × 17 фреймов × 6 разделов `320:3`** и локальный **12-шаговый E2E** без моков/подмен/`localStorage`-фолбэка.
2. Подтверждены миграции `0001–0004`, обратная совместимость `46` маршрутов `/api/v1`, негативные кейсы `404`/`409`/`429`/`DRAFT_STALE`.
3. Все `10` промптов в `backend/data/prompts/`, `ADR 0004` и рубрики `R1–R5` закрыты `@salkaroo`, пройдены `E01–E12` и `live GigaChat-2-Pro`.

### Полировка, VPS и пилот (`14–18.12`) → Защита (`19.12`)
*(С `14.12` новые фичи запрещены — только полировка UX, текстов промптов и точечных багфиксов с регрессионными тестами; конфиги `deploy/*` и `deploy/README.md` сохраняются.)*
- **Полировка и выкат на VPS:** чистка UI/текстов, выкат Docker+Caddy на VPS и закрытие VPS-доказательств №2–№3 гейта `9.12` (2-участниковая API-приёмка + 4 нагрузочных прогона `load_test_3_accounts.py` `3/7/15–21` акк. → вердикт PERS в разнесённых слотах vs условный Cloud.ru).
- **Волна 3 (`14–18.12`) → Защита (`19.12`):** 3 пилотные сессии команд `5–7` чел. с фиксацией числителя/знаменателя 3 метрик (`>= 80%`); **`18.12`** — репетиция защиты и проверка восстановления SQLite-бэкапа; **`19.12`** — финальная защита MVP (локальный `mock` — только явно обозначенный резерв).

### Post-MVP (после `19.12`)
1. `FTS5` / `pgvector` (`search_materials`) и загрузка бинарных файлов.
2. Отдельные таблицы трассировки, `project_memory`, UI истории/отката версий и внечатовый SMARTER-критик.
3. Потоковый `SSE` (`AgentStreamEvent`), `PostgreSQL + asyncpg`, `--workers > 1` с DB-locks.
