# DreamForge Backend — структура, архитектура и план реализации

> [!NOTE]
> Техническая спецификация и пошаговый план реализации `backend` (ветка `dev/backend`, роль `@Gupkagrop`). Выровнена по принятому стеку [ADR 0002](../../docs/decisions/0002-backend-stack.md), проекту [ADR 0005](../../docs/decisions/0005-llm-json-contract-and-providers.md), макету Figma (14 фреймов `1280×732` + 4 hi-fi фрейма `1440×1024`), скорректированному пакету AI-инженера ([ai-engineer-package-v2.md](ai-engineer-package-v2.md)) и дедлайну предзащиты 05.12.2026 (16:00).

---

## 1. Технологический стек, провайдеры и инварианты

- **Архитектура:** модульный монолит (один сервис FastAPI с однонаправленной зависимостью слоёв: `api/v1 → services → llm / storage → schemas / models`).
- **Стек (ADR 0002 + Deep Research):** `Python 3.12` (закрепляем в VPS/CI; локально Windows 3.12 или 3.14 с `fastapi>=0.165.0`, `pydantic>=2.14.0`, `httpx==0.29.0` без `gigachat` SDK и `pydantic.v1`), `SQLAlchemy 2.x (async)` + `aiosqlite` (`PostgreSQL + asyncpg + pgvector` на Финал).
- **Интеграция с React + TypeScript + Vite (SPA):** `pwdlib[argon2]`, `PyJWT` (`exp = 24 ч`, `Authorization: Bearer`), `CORSMiddleware` с `CORS_ORIGINS` (`http://localhost:5173`, `http://127.0.0.1:5173`) и `expose_headers=["Retry-After"]`; `/openapi.json` со стабильными `operationId` и Pydantic discriminated unions (`AgentStreamEvent`). Статика `dist/` раздаётся через Caddy с одного origin.
- **Надёжность SQLite:** на каждом соединении применяются `PRAGMA journal_mode=WAL;`, `PRAGMA busy_timeout=5000;`, `PRAGMA foreign_keys=ON;`; короткие транзакции закрываются **до** ожидания очереди/LLM, а короткий `apply` начинается с `BEGIN IMMEDIATE` (защита от `SQLITE_BUSY_SNAPSHOT`); Uvicorn запускается строго в **1 воркер** (`--workers 1`). Таблицы создаются через `create_all` на старте.
- **Агентный runtime, протокол и провайдеры (ADR 0005):**
  - **На показе Экватора 05.12** основной акцент на мокапе, поэтому ядро агента строим без костылей: **тонкий `AgentRunner` (~350 строк) поверх `httpx==0.29.0`** (без `LangChain` / `gigachat` SDK на этапе PERS, согласовано с `@salkaroo`), бюджет **`max_model_requests = 3`** (`401` refresh логируется отдельно, но входит в дедлайн), единый дедлайн **`60 с`** (подтверждён `PERS-spike`), ленивый каталог `available_materials` + `get_materials` / `search_materials` / `get_artifact` с nonce-обёрткой, нативный гибридный протокол Sber `functions` + `json_schema` под флагом, локальный `validate_draft` с diff-гардом списков, `agent_steps` с Redaction и плавный переход к гибридному SSE на Финале.
  - За единым шлюзом `LLMProvider` работают **`gigachat` (прямой REST `https://api.giga.chat/v1`, PERS, `Semaphore(1)`, CA Минцифры, `GIGACHAT_CANCEL_COOLDOWN_SEC=2.0`)**, **`mock`** и (на Финал) **`openai_compat` (Cloud.ru `https://foundation-models.api.cloud.ru/v1`, `ai-sage/GigaChat3.5-432B-A28B` / `deepseek-ai/DeepSeek-V4-Flash`, `Semaphore(16)`)**.
- **Проектные проверки:** `pytest` и `ruff` (настраиваются в `backend/pyproject.toml`).

---

## 2. Матрица соответствия макету Figma (1280×732 + 1440×1024 → Backend → Релиз)

В файле Figma изучены **14 актуальных экранов `1280×732`** и **4 ранних hi-fi экрана `1440×1024`** (именно в фреймах `1440` показаны `Эпик`, оценка в `SP` и рекомендации в `Спринте`). Все экраны наполнены единым примером **«Сканер подписок»**.

| № | Экран в Figma | Ключевые требования UI | Реализация на backend | Этап |
|---|---|---|---|---|
| 1 | **Регистрация** (`1:1356`, экрана входа нет) | `Имя`, `Почта` (домен не ограничивать), `Пароль (мин. 8 симв.)`, переключение на вход | `users`; `POST /auth/register`, `POST /auth/login`, `GET /auth/me` | **Экватор 05.12** |
| 2 | **Создание проекта** (`1:2684`) | `Название` + `Описание (<= 500)`; список в сайдбаре (`Мой проект ▾`) | `projects`; `GET/POST/PATCH /projects` + автосоздание диалога и «Спринт 1» | **Экватор 05.12** |
| 3 | **Онбординг** (`1:1803`, отрисован шаг 1) | Шаги `Идея` (+ чекбокс «пока нет идеи`), `Команда`, `Опыт`; флаг завершения | `projects.onboarding_json` (строки) + `onboarding_completed`; `PUT /projects/{id}/onboarding` | **Экватор 05.12** |
| 4 | **Обзор проекта** (`78:2`) | Блок «Рекомендованный шаг», прогресс 3 фаз (`0 из 2`, `0 из 3`, `0 из 2`) | `GET /projects/{id}/overview` (расчёт прогресса по артефактам, бэклогу и спринту) | **Экватор 05.12** |
| 5 | **ИИ-тренер** (`78:212`) + **История** (`109:2`) | 4 стартовые карточки, список диалогов, чат в режиме `general` (свободные диалоги) | `dialogs`, `messages`; `GET/POST /projects/{id}/dialogs`, `POST /dialogs/{id}/messages` | **Экватор 05.12** |
| 6 | **ИКР** (`1:708`) | 3 уровня ИКР + воронка + правая панель чата (вкладка «Теория» статична на frontend) | `artifacts (ikr)`, `GET /modules/ikr/dialog`, `GET/PUT /artifacts/ikr` | **Экватор 05.12 (`[`)** |
| 7 | **План исследования** (`92:212`) | 6 разделов: `Цели`, `Вопросы`, `Гипотезы` (`№ / Гипотеза / Способ проверки / Критерий`), `ЦА` (1 строка), `План проведения` (`Действие / Срок / Ответственный`), `Ожидаемые результаты`; в чате точечный патч элемента («Гипотеза 2» → «✓ Применить»), `Вопрос для размышления` (`questions`) и чип (`quick_replies`) | `artifacts (research_plan)`, `ai_drafts (scope="field" \| "full")` | **Экватор 05.12 (`[`)** |
| 8 | **SMARTER** (`124:2`) + **История** (`130:2`) | Прогресс **`1 из 7`**, 7 критериев с галочками (итог убран, `final_statement` опционален), точечная карточка **«✓ Применить»** на 1 критерий и история диалогов в правой панели | `artifacts (smarter)`, `dialogs`, `ai_drafts (scope="field")`, `POST /drafts/{id}/apply` | **Экватор 05.12 (`[`)** |
| 9 | **Бэклог продукта** (`92:842`, `1:3203`) | Таблица задач (`Эпик`, `Тип`, `Приоритет`, `Статус`, `SP/часы`), клиентские фильтры | `backlog_items`; `GET/POST/PATCH/DELETE /projects/{id}/backlog` | **Экватор 05.12 (`?` №1 — рек.)** |
| 10 | **Lean Canvas** (`92:422`, `1:2238`) | 9 блоков Lean Canvas (кнопка «Заполнить с ИИ» = промпт в чат; `open_questions` нет) | `artifacts (canvas)`, поддерживается общим движком артефактов | **Экватор (`?` №2)** / Финал |
| 11 | **User Story Map** (`92:632`, `1:2763`) | Расхождение `1280` (`Роль→Цель→Задача`) и `1440` (`Активности→Задачи→Релизы`) | Согласовать единую схему с дизайнером до кодирования USM | **Финал** *(если не в `?`)* |
| 12 | **Планирование спринта** (`92:1052`, `1:1447`) | Цель, сроки, доступность (`SP`/`часы`), привязка задач из бэклога, план с ИИ, DoD, «Начать спринт» | `sprints` («Спринт 1» создаётся сразу), `/tasks`, `/start`, расчёт ёмкости | **Экватор 05.12 (при подтверждении п.8; последний шаг демо)** |
| — | **Материалы** *(пункт в меню)* | Текстовые заметки для проверки ссылок ИИ (кейсы 10/11); файлы — позже | `materials`; минимальный `GET/POST /projects/{id}/materials` + сид на старте | API на Экватор; UI на Финал |
| — | **Анализ (п.5)** и **Daily/Demo/Retro (п.9)** | На слайде **зачёркнуты** (включая п.10 «Команды 5–7 чел») | Отложено; на Финал только если команда подтвердит возврат | **Вне Экватора** |

---

## 3. Выбор из развилки `?` (1 из 3 к 05.12)

На слайде знак `?` с тремя линиями указывает на `Lean Canvas`, `User Story Map` и `Бэклог продукта` (исходим из выбора **1 из 3**; трактовку уточняем у тимлида до 10:00):
- **Рекомендация backend — `Бэклог продукта` (`backlog`):** при включении `Спринта` (п.8) в завтрашний показ бэклог напрямую закрывает кнопку «+ Добавить из бэклога» и вкладку «Бэклог» в экране спринта. Таблица `backlog_items` на backend всё равно нужна для спринта, поэтому затрат минимум.
- **Альтернатива — `Lean Canvas` (`canvas`):** если команда выберет `Canvas`, движок артефактов отдаёт его почти «бесплатно» (9 текстовых списков), а для спринта достаточно минимального CRUD `backlog_items`.
- **`User Story Map` (`story_map`)** лучше перенести на этап после экватора из-за сложного 2D-UI на фронтенде и расхождения макетов `1280` vs `1440`.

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
│   │   ├── concurrency.py       # Per-user asyncio.Lock (409) + глобальный Semaphore (1 для GigaChat PERS)
│   │   └── logging.py           # Логирование без секретов/PII
│   ├── storage/
│   │   ├── database.py          # Async SQLAlchemy, WAL / busy_timeout=5000 / foreign_keys=ON
│   │   ├── models.py            # ORM-модели таблиц БД
│   │   └── repositories.py      # Запросы к БД со строгой проверкой owner_id
│   ├── schemas/                 # Pydantic v2 схемы (auth, project, artifact, backlog, sprint, material, dialog, AgentStreamEvent)
│   ├── services/                # auth, project (+overview), artifact, backlog, sprint (ёмкость), material (FTS5), trainer
│   ├── agent/                   # Полноценный ИИ-агент (отвязан от LLM-транспорта)
│   │   ├── runner.py            # AgentRunner (~350 строк): max_model_requests=3, state machine (tool -> final -> repair)
│   │   ├── tools.py             # get_materials, search_materials, get_artifact, validate_draft (+diff-гард), propose_draft
│   │   ├── memory.py            # Ленивый каталог available_materials, nonce-обёртка и project_memory (Финал)
│   │   └── events.py            # Трассировка agent_runs/agent_steps и Redaction для UI (AgentStreamEvent)
│   ├── llm/                     # Адаптеры провайдеров + транспорт (возвращают только LLMResult)
│   │   ├── base.py              # LLMResult{text|function_call, functions_state_id, finish_reason, usage}; Protocol LLMProvider
│   │   ├── gigachat.py          # Прямой httpx (`api.giga.chat/v1`), OAuth :9443 (`expires_at`), CA Минцифры, Semaphore(1), cooldown
│   │   ├── openai_compat.py     # Cloud.ru (`foundation-models.api.cloud.ru/v1`), Semaphore(16) (Финал)
│   │   ├── mock.py              # Сценарный агентный провайдер («Сканер подписок») + триггеры #timeout/#badjson/#foreign_id/#refuse
│   │   ├── gateway.py           # Единый дедлайн 60с (вкл. 401 refresh), retries=0 в транспорте, ai_call_logs
│   │   ├── parser.py            # JSONDecoder.raw_decode + проверка хвоста + validate_envelope
│   │   └── prompts.py           # Загрузка data/prompts/ (`messages[0]` строго неизменный system для X-Session-ID кэша)
│   └── api/
│       └── v1/                  # health, auth, projects, artifacts, backlog, sprints, materials, dialogs, drafts
├── data/
│   └── prompts/                 # Промпты v2 (system-v2.txt, 6 режимов) и тесты T01–T09 (перенесены)
├── tests/
│   ├── conftest.py              # Принудительно mock + блок сокетов + временная SQLite WAL + AsyncClient
│   ├── test_gigachat_oauth.py   # Тест TokenManager (refresh на 30-й мин, expires_at мс, 401 retry) на httpx.MockTransport
│   ├── test_auth_projects.py    # Регистрация/логин, JWT, чужой проект, онбординг, overview
│   ├── test_artifacts_sprints.py# Артефакты, версии, бэклог, ёмкость спринта, «Начать спринт»
│   └── test_trainer_contract.py # Кейсы 01–03/07/08/10–12 (таймаут, битый JSON, чужой source_id, двойной клик apply, STALE)
├── .env.example                 # Только шаблон переменных (без реальных ключей и сертификатов)
├── pyproject.toml               # ruff, pytest, mypy
└── requirements.txt
```

**Правило границ `app/llm/`:** провайдер (`gigachat`, `openai_compat`, `mock`) отвечает **только** за транспорт и возвращает сырой `LLMResult`. Извлечение JSON, Pydantic-валидация, 1 repair-запрос и запись в `ai_call_logs` живут в `parser.py` и `gateway.py` единым образом для всех провайдеров.

---

## 5. Схема базы данных (SQLite WAL)

| Таблица | Колонки и ограничения | Ключевые детали |
|---|---|---|
| `users` | `id (UUID PK)`, `name`, `email (UNIQUE)`, `password_hash`, `created_at` | Поля экрана «Регистрация» (пароль >= 8) |
| `projects` | `id`, `owner_id (FK)`, `title`, `description`, `onboarding_json`, `onboarding_completed (BOOL)`, `backlog_version (INT)`, `created_at`, `updated_at` | При создании сразу создаёт «Спринт 1» и диалог `general`; `backlog_version` защищает от гонок при изменении задач |
| `artifacts` | `id`, `project_id`, `module_type`, `status (not_started\|in_progress\|done)`, `current_version`, `data_json`, `updated_at`, `UNIQUE(project_id, module_type)` | `ikr`, `research_plan`, `smarter` (+ `canvas` / `story_map`) |
| `artifact_versions` | `id`, `artifact_id`, `version_number`, `data_json`, `source (manual\|ai_draft)`, `draft_id (FK nullable)`, `created_by`, `created_at`, `UNIQUE(artifact_id, version_number)` | История сохранений для `artifacts` (откат перенесён на Финал) |
| `backlog_items` | `id`, `project_id`, `sprint_id (FK nullable)`, `title`, `item_type`, `priority`, `status`, `epic`, `assignee`, `estimate_hours`, `story_points`, `acceptance_criteria_json`, `position`, `created_at`, `updated_at` | Оба поля оценки (`estimate_hours`, `story_points`) опциональны; `epic` и статусы из Figma 1440 |
| `sprints` | `id`, `project_id`, `number`, `title`, `status (draft\|active\|completed)`, `goal`, `start_date`, `end_date`, `team_availability`, `capacity_unit (hours\|sp)`, `capacity_limit`, `implementation_plan_json`, `definition_of_done`, `version (INT)`, `updated_at` | Ёмкость рассчитывает `sprint_service` детерминированно; `version` используется для проверки `DRAFT_STALE` |
| `materials` | `id`, `project_id`, `code`, `title`, `kind (note\|interview)`, `content`, `created_at`, `UNIQUE(project_id, code)` | Коды `M01`/`R01` выдаёт сервер монотонно (номера после удаления не переиспользуются) |
| `dialogs` | `id`, `project_id`, `module_type (nullable)`, `title`, `created_at`, `updated_at` | Поддерживает несколько диалогов на модуль (экран `SMARTER 130:2`); `null` — свободный чат «ИИ-тренера» |
| `messages` | `id`, `dialog_id`, `role`, `mode`, `content`, `meta_json` (вкл. `turn_id` и `agent_steps`), `client_message_id`, `reply_to_id (FK messages nullable)`, `created_at`, `UNIQUE(dialog_id, client_message_id)`, `UNIQUE(reply_to_id)` | `reply_to_id` связывает вопрос и ответ для безопасного повтора после F5 |
| `ai_drafts` | `id`, `project_id`, `dialog_id`, `message_id`, `mode`, `artifact_type`, `draft_scope (full\|field)`, `target_field`, `target_label`, `summary`, `base_revisions_json`, `patch_json`, `cited_source_ids_json`, `status (pending\|applying\|applied\|dismissed)`, `applied_ref_json`, `created_at` | `base_revisions_json` (например `{"artifact": 2}` или `{"sprint": 1, "backlog": 4}`) защищает от `409 DRAFT_STALE`; `applying` внутри транзакции |
| `agent_runs` | `turn_id (PK)`, `project_id`, `dialog_id`, `owner_id`, `client_message_id`, `active_stage`, `provider`, `model_id`, `prompt_version`, `status`, `model_requests_cnt`, `repair_triggered`, `injection_flagged`, `queue_wait_ms`, `total_duration_ms`, `error_code`, `created_at`, `finished_at`, `UNIQUE(dialog_id, client_message_id)` | OTel `invoke_agent` спан хода + статус для polling / SSE |
| `agent_steps` | `step_id (PK)`, `turn_id (FK)`, `seq`, `kind`, `tool_name`, `status`, `public_payload_json`, `internal_meta_json`, `duration_ms`, `created_at`, `UNIQUE(turn_id, seq)` | Наблюдаемые шаги и реплей событий (`AgentStreamEvent`) после F5 с Redaction |
| `ai_call_logs` | `call_id (PK)`, `turn_id (FK)`, `attempt_no`, `is_auth_call`, `http_status`, `finish_reason`, `functions_state_id`, `prompt_tokens`, `precached_prompt_tokens`, `completion_tokens`, `total_tokens`, `ttft_ms`, `latency_ms`, `raw_response_redacted`, `created_at` | OTel `chat` лог (вкл. кэш `precached_prompt_tokens`) |
| `project_memory` | `id`, `project_id`, `kind (decision\|dismissed_draft\|summary)`, `content`, `created_at` | Проектная память решений и отклонённых `dismissed`-черновиков (Финал) |

---

## 6. Спецификация REST API (`/api/v1`) — оптимизирована под Экватор (<20 ч)

Все защищённые маршруты требуют `Authorization: Bearer <jwt>` и проверяют владение проектом. Swagger UI доступен на `/docs`.

### Что входит в Экватор (05.12):
- **Служебные и Auth:**
  - `GET /api/v1/health` → `{"status": "ok", "llm_provider": "...", "db": "ok"}`
  - `POST /api/v1/auth/register` (`{name, email, password}` >= 8 симв.), `POST /api/v1/auth/login`, `GET /api/v1/auth/me`
- **Проекты, Онбординг и Обзор:**
  - `GET /api/v1/projects`, `POST /api/v1/projects`, `GET /api/v1/projects/{id}`, `PATCH /api/v1/projects/{id}`
  - `PUT /api/v1/projects/{id}/onboarding` (устанавливает `onboarding_completed = true`)
  - `GET /api/v1/projects/{id}/overview` — вычисляемый маршрут: статус артефактов из `artifacts`, `backlog` (`>= 1` задача → `in_progress`), `sprint` (`status == active` → `done`), при `needs_idea_help == true` рекомендованный шаг → «Разобрать идею»
- **Артефакты (`ikr`, `research_plan`, `smarter`, опционально `canvas`):**
  - `GET /api/v1/projects/{id}/artifacts/{module}`
  - `PUT /api/v1/projects/{id}/artifacts/{module}` (создаёт очередную запись в `artifact_versions`, `source="manual"`)
- **Бэклог, Спринт и Материалы:**
  - `GET /api/v1/projects/{id}/backlog`, `POST /api/v1/projects/{id}/backlog`, `PATCH /api/v1/projects/{id}/backlog/{item_id}`, `DELETE /api/v1/projects/{id}/backlog/{item_id}` *(фильтрация и поиск на клиенте)*
  - `GET /api/v1/projects/{id}/sprints/{sprint_id}` *(по умолчанию 1 спринт с проекта)*, `PATCH /api/v1/projects/{id}/sprints/{sprint_id}`
  - `POST /api/v1/projects/{id}/sprints/{sprint_id}/tasks` (привязать/обновить `backlog_item_ids`, возвращает `planned_load` vs `capacity_limit`)
  - `POST /api/v1/projects/{id}/sprints/{sprint_id}/start`
  - `GET /api/v1/projects/{id}/materials`, `POST /api/v1/projects/{id}/materials` (сервер выдаёт `M01`/`R01`)
- **Диалоги ИИ-тренера и Черновики:**
  - `GET /api/v1/projects/{id}/dialogs`, `POST /api/v1/projects/{id}/dialogs`, `GET /api/v1/projects/{id}/dialogs/{dialog_id}`
  - `GET /api/v1/projects/{id}/modules/{module}/dialog` — **get-or-create** привязанного диалога для правой панели модуля
  - `POST /api/v1/projects/{id}/dialogs/{dialog_id}/messages` — ход тренера `{content, mode, active_field?, material_ids?, client_message_id}`:
    - **Правило retry по `client_message_id`:** ответа ещё нет → регенерировать и привязать через `reply_to_id`; ответ уже есть → вернуть готовый ответ без повторного вызова LLM; генерация сейчас идёт → `409 GENERATION_IN_PROGRESS`. Осиротевшие user-сообщения без ответа не дублируются в `history`.
  - `POST /api/v1/projects/{id}/drafts/{draft_id}/apply` — применить черновик (`target`: `artifact | backlog | sprint`):
    - Ответ: `{"draft_status": "applied", "target": {"kind": "artifact|backlog|sprint", "id": "..."}, "artifact_version": 2, "updated_data": {...}}` (`artifact_version` = `null` для `backlog`/`sprint`)
  - `POST /api/v1/projects/{id}/drafts/{draft_id}/dismiss`

**Отложено на Финал (вырезано из Экватора для экономии времени):**
`GET .../versions`, `POST .../restore`, `PATCH /artifacts/{module}`, `DELETE /projects/{id}`, `DELETE /dialogs/{id}`, `GET /theory/{module}` (статика на frontend), серверные фильтры `q/type/priority/status` в `GET /backlog`, создание нескольких спринтов, заголовок `Idempotency-Key`.

### Замороженные HTTP-примеры для React + TypeScript + Vite frontend

Все пути ниже имеют префикс `/api/v1/projects/{project_id}`. `mock` и живой агент возвращают строго одинаковые DTO; таймаут HTTP-клиента в Vite ставится `>= 75 с`.

1. **`POST /dialogs/{dialog_id}/messages`** (включая успешный повтор по `client_message_id`):
   - Запрос: `{"client_message_id": "uuid", "content": "Уточни вторую гипотезу по интервью M01", "mode": "research_plan", "active_field": "hypotheses"}` *(материалы подгружает сам агент через `get_materials` / `search_materials` из каталога `available_materials`)*.
   - Ответ `200`:
     ```json
     {
       "user_message": {
         "id": "msg_1", "client_message_id": "uuid",
         "content": "Уточни вторую гипотезу по интервью M01",
         "mode": "research_plan", "active_field": "hypotheses"
       },
       "assistant_message": {
         "id": "msg_2", "turn_id": "turn_1", "reply_to_id": "msg_1", "reply": "...",
         "questions": ["..."], "quick_replies": [], "cited_source_ids": ["M01"],
         "agent_steps": [
           {"type": "step_started", "seq": 1, "kind": "tool_call", "label_ru": "Читаю интервью M01"},
           {"type": "tool_result", "seq": 2, "status": "ok", "source_codes": ["M01"], "duration_ms": 12},
           {"type": "draft_ready", "seq": 3, "draft_id": "draft_1", "cited_source_ids": ["M01"]}
         ],
         "draft": {
           "id": "draft_1", "status": "pending", "artifact_type": "research_plan",
           "scope": "field", "target_field": "hypotheses", "target_label": "Гипотезы",
           "summary": "Уточнение 2-й гипотезы с опорой на M01", "patch": {"hypotheses": ["..."]}
         }
       }
     }
     ```
     *(Тот же `client_message_id` с другим payload → `409 CLIENT_MESSAGE_ID_CONFLICT`; генерация ещё идёт (например, после F5) → `409 GENERATION_IN_PROGRESS`, после чего React делает polling `GET /dialogs/{dialog_id}` каждые `2 с` до появления `assistant_message`; после обрыва повтор продолжает сохранённый ход. На Финале поверх тех же `AgentStreamEvent` подключается потоковый SSE с `Last-Event-ID`.)*
2. **`GET /dialogs/{dialog_id}`:** возвращает `{"id", "title", "module_type", "turns": [...]}` — каждый элемент `turns` имеет **ровно ту же структуру** `{user_message, assistant_message}` (для незавершённого хода `assistant_message: null`, что позволяет клиенту повторить запрос или поллить после F5).
3. **`POST /drafts/{draft_id}/apply`** (без тела): возвращает `{"draft_status": "applied", "target": {"kind": "artifact|backlog|sprint", "id": "..."}, "artifact_version": 2, "updated_data": {...}}`. Ошибки: `409 DRAFT_STALE` (`details: {"base_revisions": {"artifact": 1}, "current_revisions": {"artifact": 2}}`), `409 DRAFT_DISMISSED`. После `apply` React перечитывает текущий артефакт.
4. **`PUT /artifacts/{module}`** (`GET` и `PUT` возвращают единый DTO `{id, module_type, status, version, data}`; для пустого артефакта `version: 0`):
   - Запрос: `{"expected_version": 2, "data": {...}}` (`expected_version` обязателен, конфликт версий → `409 ARTIFACT_VERSION_CONFLICT`).

**Единые коды ошибок (`{"error": {"code", "message", "details"}}`):**
`AUTH_INVALID_CREDENTIALS`, `AUTH_TOKEN_EXPIRED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_ERROR` (`422`), `GENERATION_IN_PROGRESS` (`409`), `CLIENT_MESSAGE_ID_CONFLICT` (`409`), `DRAFT_STALE` (`409`), `DRAFT_DISMISSED` (`409`), `ARTIFACT_VERSION_CONFLICT` (`409`), `LLM_BUSY` (`429` + `Retry-After`), `LLM_BUDGET_EXCEEDED`, `LLM_REFUSED`, `SOURCE_NOT_IN_PROJECT`, `LLM_TIMEOUT` (`504`), `LLM_PROVIDER_ERROR`, `LLM_INVALID_JSON`, `SPRINT_CAPACITY_EXCEEDED`.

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
   - На Экваторе: `--workers 1` + SQLite WAL (`PRAGMA` + FTS5); к Финалу: подмена `LLMProvider` на Cloud.ru (`Semaphore(16)`) + PostgreSQL (`asyncpg` + `pgvector`) + гибридный SSE.
   - **План Б на защиту:** локальный стенд + мокап Vite + резервное видео. *(Секретные детали сервера в публичный Git не помещаются.)*

---

## 8. Пошаговый план реализации (Вертикальный срез под Экватор)

Приоритет — отдать живой `/docs` + сквозной `mock`-срез React-фронтенду первым, затем подключить обязательные экраны, живого агента на `GigaChat PERS` и в последнюю очередь опциональные модули.

**Порядок отсечения при нехватке времени:** 1) первым выносится `Спринт` (п.8), 2) вторым — AI-upsert `Бэклога` (железное ядро: Auth → Проект → Онбординг → Обзор → `general` → `ikr` → `research_plan` → `smarter` с `apply` и F5).

### Этап 1 — Релиз к экватору (04.12 — 05.12 до 16:00)

| Шаг | Ориентир | Состав работ | Критерий готовности |
|---|---|---|---|
| **Шаг 0. `PERS-spike` (выполнен 05.12)** | **Готово** | Автономный 6-пробный спайк на Python 3.14.7 + `httpx 0.29.0` с CA Минцифры | Подтверждены `api.giga.chat/v1` (вкл. `GigaChat-3-*`), `expires_at` мс, нативный `functions` (`dict`) + `json_schema` (`200 OK`), 94.5% кэш `X-Session-ID`, `cooldown=2.0s` и дедлайн **`60 с`** |
| **Шаг 1. Вертикальный проход на `mock` + стенд** | ~2 ч | `config.py`, SQLite WAL (`PRAGMA` + `BEGIN IMMEDIATE`), `Auth` + `Projects`, `AgentRunner` + `mock` + `apply` → `GET`, OpenAPI + CORS для Vite | Сквозной прогон «сообщение → карточка → Применить → F5» работает на `mock` |
| **Шаг 2. Обязательные экраны ядра** | ~2 ч | Онбординг, Обзор, `general`, `ikr`, `research_plan`, `smarter` (`PUT /artifacts/{module}` с `expected_version`), `materials` (FTS5), `GET /dialogs/{id}` (поддержка `130:2`) | `test_auth_projects.py` + `test_trainer_contract.py` (`DRAFT_STALE`, `409` без дублей) зелёные |
| **Шаг 3. Живой `GigaChat PERS` + ИИ-агент** | ~2 ч | `llm/gigachat.py` (`httpx`, CA, `Semaphore(1)`, `cooldown=2.0`), `app/agent/` (`available_materials` каталог, `get_materials`/`search_materials`, nonce, `validate_draft` с diff-гардом, `max_model_requests=3`, **`60 с`**) | Пройдены `T01–T07` и агентные `E01–E05`, `E09–E10` (`100%` security/infra, `3/3` траектории); `agent_steps` сохраняется после F5 |
| **Шаг 4. Опциональные модули (`?` и п.8)** | ~1.5 ч | При подтверждении команды: `backlog` (с `backlog_version`) и `sprint` (`sprints.version` + `base_revisions_json`, ёмкость, `/start`) | Прогнаны `T08–T09`, `E06` и `test_artifacts_sprints.py` |
| **Шаг 5. Интеграция, Деплой (Caddy) и переход к Финалу** | ~1.5 ч | Стыковка с Vite SPA, Caddy single-origin (timeout >= 120s, `--workers 1`, Python 3.12 в Docker), `ruff`/`pytest`/`check-scope`; к Финалу — Cloud.ru (`Semaphore(16)`), `PostgreSQL + pgvector`, SSE | Стенды и Evals зелёные; при сбое PERS на репетиции явное переключение на `mock` |

### Этап 2 — Доработка к финалу (после 05.12)

1. **Закрыть все 7 модулей из Figma:** согласовать схему `story_map` (`1280` vs `1440`) с дизайнером и довести оба оставшихся модуля из `?` до полного продакшн-качества.
2. **Расширенные функции (отложенные с Экватора):** история и откат версий (`versions`, `restore`), загрузка файлов в `Материалы`, множественные спринты, серверные фильтры бэклога, экспорт проекта в Markdown/PDF, Alembic для миграций.
3. **Опциональный SSE-стриминг:** потоковая выдача ответа тренера для длинных диалогов.
4. **Пункты со слайда вне Экватора (включаются, только если команда подтвердит возврат):** `research_analysis` (анализ интервью со ссылками `R01`/`R02`, проверка 05), `team_review` (Daily/Demo/Retro, проверка 09) и многопользовательский доступ (`project_members`).
5. **Финальный замер качества на целевой модели Cloud.ru:** прогон всех 11 LLM-кейсов × 3 = `33` прогона (порог ≥ `32/33` валидных JSON).
