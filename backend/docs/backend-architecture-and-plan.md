# DreamForge Backend — структура, архитектура и план реализации

> [!NOTE]
> Техническая спецификация и пошаговый план реализации `backend` (ветка `dev/backend`, роль `@Gupkagrop`). Выровнена по принятому стеку [ADR 0002](../../docs/decisions/0002-backend-stack.md), проекту [ADR 0005](../../docs/decisions/0005-llm-json-contract-and-providers.md), макету Figma (14 фреймов `1280×732` + 4 hi-fi фрейма `1440×1024`), скорректированному пакету AI-инженера ([ai-engineer-package-v2.md](ai-engineer-package-v2.md)) и дедлайну предзащиты 05.12.2026 (16:00).

---

## 1. Технологический стек, провайдеры и инварианты

- **Архитектура:** модульный монолит (один сервис FastAPI с однонаправленной зависимостью слоёв: `api/v1 → services → llm / storage → schemas / models`).
- **Стек (ADR 0002):** `Python 3.12+`, `FastAPI`, `Pydantic v2`, `pydantic-settings`, `SQLAlchemy 2.x (async)` + `aiosqlite`, `SQLite (WAL)`.
- **Безопасность (совместимо с Python 3.12–3.14):** `pwdlib[argon2]` (**не** `passlib`), `PyJWT` (`exp = 24 ч`, `Authorization: Bearer`, **не** `python-jose`), `CORSMiddleware` с `CORS_ORIGINS` из `.env`.
- **Надёжность SQLite:** на каждом соединении применяются `PRAGMA journal_mode=WAL;`, `PRAGMA busy_timeout=5000;`, `PRAGMA foreign_keys=ON;`; Uvicorn запускается строго в **1 воркер** (`--workers 1`). Таблицы создаются через `create_all` на старте; путь миграции на PostgreSQL — через смену `DATABASE_URL`.
- **Протокол и 3 провайдера LLM (проект ADR 0005, частично заменяет SSE из ADR 0002):**
  - На Экватор закреплён **JSON-first** (ответ тренера + вопросы + карточка черновика + подтверждение «✓ Применить»); потоковый SSE перенесён в Релиз 2.
  - За единым шлюзом `app/llm/gateway.py` работают **3 провайдера**:
    1. `gigachat` — прямой **Sber GigaChat API** для локальной разработки и тестов (`OAuth 2.0`, токен 30 мин, глобальный `Semaphore(1)` для `GIGACHAT_API_PERS`, сертификат Минцифры);
    2. `openai_compat` — **Cloud.ru Foundation Models** (`GigaChat-3-Pro`, резерв `DeepSeek V4.1 Flash`) для пилота и живого демо;
    3. `mock` — детерминированный провайдер для `pytest`, быстрой отладки frontend и страховки на защите.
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
│   ├── schemas/                 # Pydantic v2 схемы (auth, project, artifact, backlog, sprint, material, dialog)
│   ├── services/                # auth, project (+overview), artifact, backlog, sprint (ёмкость), material, trainer
│   ├── llm/                     # 3-провайдерный адаптер (провайдер отдаёт сырой ответ, парсинг в одном месте)
│   │   ├── base.py              # LLMResult{text|function_args, finish_reason, usage, model, provider, latency_ms}; Protocol LLMProvider.complete()
│   │   ├── gigachat.py          # TokenManager (asyncio.Lock, expires_at в мс), httpx.AsyncClient(verify=CA), Semaphore(1), function-calling
│   │   ├── openai_compat.py     # AsyncOpenAI на Cloud.ru, LLM_JSON_MODE, Semaphore(N)
│   │   ├── mock.py              # Детерминированный по (mode, триггер) #timeout/#badjson/#foreign_id/#refuse, «Сканер подписок»
│   │   ├── gateway.py           # Единый дедлайн 90с, <=1 ретрай (429/5xx/401), бюджет, ai_call_logs, явный fallback
│   │   ├── parser.py            # JSONDecoder.raw_decode + validate_envelope(mode, allowed_fields, project_codes) + build_repair_messages
│   │   └── prompts.py           # Системные промпты по режимам из data/prompts/ (для GigaChat system строго первым)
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
| `projects` | `id`, `owner_id (FK)`, `title`, `description`, `onboarding_json`, `onboarding_completed (BOOL)`, `created_at`, `updated_at` | При создании сразу создаёт «Спринт 1» и диалог `general` |
| `artifacts` | `id`, `project_id`, `module_type`, `status (not_started\|in_progress\|done)`, `current_version`, `data_json`, `updated_at`, `UNIQUE(project_id, module_type)` | `ikr`, `research_plan`, `smarter` (+ `canvas` / `story_map`) |
| `artifact_versions` | `id`, `artifact_id`, `version_number`, `data_json`, `source (manual\|ai_draft)`, `draft_id (FK nullable)`, `created_by`, `created_at`, `UNIQUE(artifact_id, version_number)` | История сохранений для `artifacts` (откат перенесён на Финал) |
| `backlog_items` | `id`, `project_id`, `sprint_id (FK nullable)`, `title`, `item_type`, `priority`, `status`, `epic`, `assignee`, `estimate_hours`, `story_points`, `acceptance_criteria_json`, `position`, `created_at`, `updated_at` | Оба поля оценки (`estimate_hours`, `story_points`) опциональны; `epic` и статусы из Figma 1440 |
| `sprints` | `id`, `project_id`, `number`, `title`, `status (draft\|active\|completed)`, `goal`, `start_date`, `end_date`, `team_availability`, `capacity_unit (hours\|sp)`, `capacity_limit`, `implementation_plan_json`, `definition_of_done`, `updated_at` | Ёмкость рассчитывает `sprint_service` детерминированно |
| `materials` | `id`, `project_id`, `code`, `title`, `kind (note\|interview)`, `content`, `created_at`, `UNIQUE(project_id, code)` | Коды `M01`/`R01` выдаёт сервер монотонно (номера после удаления не переиспользуются) |
| `dialogs` | `id`, `project_id`, `module_type (nullable)`, `title`, `created_at`, `updated_at` | `module_type` не null — привязанный диалог модуля; `null` — свободный диалог «ИИ-тренера» |
| `messages` | `id`, `dialog_id`, `role`, `mode`, `content`, `meta_json`, `client_message_id`, `reply_to_id (FK messages nullable)`, `created_at`, `UNIQUE(dialog_id, client_message_id)` | `reply_to_id` связывает вопрос и ответ для безопасного повтора при сбое |
| `ai_drafts` | `id`, `project_id`, `dialog_id`, `message_id`, `mode`, `artifact_type`, `draft_scope (full\|field)`, `target_field`, `target_label`, `summary`, `base_version`, `patch_json`, `cited_source_ids_json`, `status (pending\|applying\|applied\|dismissed)`, `applied_ref_json`, `created_at` | `base_version` защищает от затирания ручных правок (`409 DRAFT_STALE`); статус `applying` убирает гонку двойного клика без отдельного `Idempotency-Key` |
| `ai_call_logs` | `id`, `project_id`, `user_id`, `attempt_no`, `provider`, `model`, `finish_reason`, `latency_ms`, `prompt_tokens`, `precached_prompt_tokens`, `completion_tokens`, `cost_rub`, `status`, `error_code`, `created_at` | Аудит каждой попытки, контроль порога 32/33 и лимита `LLM_BUDGET_RUB` |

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

**Единые коды ошибок (`{"error": {"code", "message", "details"}}`):**
`AUTH_INVALID_CREDENTIALS`, `AUTH_TOKEN_EXPIRED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_ERROR`, `GENERATION_IN_PROGRESS` (`409`), `DRAFT_STALE` (`409`), `LLM_BUSY` (`429` + `retry_after`), `LLM_BUDGET_EXCEEDED`, `LLM_REFUSED`, `SOURCE_NOT_IN_PROJECT`, `LLM_TIMEOUT`, `LLM_PROVIDER_ERROR`, `LLM_INVALID_JSON`, `SPRINT_CAPACITY_EXCEEDED`.

---

## 7. Ключевые механизмы под капотом и деплой демо

1. **Пайплайн ИИ-хода и три провайдера (`gateway.py` + `gigachat.py`):**
   - `TokenManager` (прямой `GigaChat`): хранит токен и `expires_at` (у Sber API приходит в миллисекундах!), обновляет под `asyncio.Lock` с double-check за 60 с до истечения; при `401` сбрасывает кэш и повторяет 1 раз.
   - `GIGACHAT_CA_BUNDLE_FILE`: сертификат Минцифры передаётся явно в `httpx.AsyncClient(verify=...)`; `verify=False` разрешён только в dev-режиме (при `LLM_ENV=prod` сервер не стартует без CA).
   - Блокировки: per-user `Lock` → `409 GENERATION_IN_PROGRESS` сразу; глобальный `Semaphore(1)` для `gigachat` → `asyncio.wait_for(..., 10s)` затем `429 LLM_BUSY`.
   - Единый дедлайн `LLM_TURN_DEADLINE_S=90`: не более 1 сетевого ретрая (если осталось `> 20 с`), не более 1 JSON-repair; `finish_reason="blacklist"` → `LLM_REFUSED` сразу; каждая попытка пишется в `ai_call_logs`.
2. **Атомарный и безопасный `apply_draft` (с учётом ответов AI-инженеру по v2):**
   - Условный `UPDATE ai_drafts SET status='applying' WHERE id=? AND status='pending'` (`rowcount == 1`). Повторный параллельный или последовательный клик по уже `applied` черновику просто возвращает сохранённый результат без создания дубля.
   - Если `base_version != artifact.current_version` (студент успел отредактировать форму вручную) — возвращается `409 DRAFT_STALE`, чтобы не потерять ручные правки.
   - Разделение целевых таблиц: `artifact` обновляет `artifacts` + пишет `artifact_versions`; `backlog` делает `upsert_items` в `backlog_items` (при наличии `id` задачи проекта — обновляет её, без `id` — создаёт новую с дедупликацией по `title`); `sprint` обновляет `sprints` и проверяет `backlog_item_ids ⊆ project_backlog` с пересчётом ёмкости в `sprint_service` (никаких фиктивных записей в `artifact_versions`).
   - Форма `scope="full"` и списки в `scope="field"`: для `scope="full"` поля `target_field` и `target_label` задаются как `null` (или опускаются); при `scope="field"` для списковых разделов модель по умолчанию возвращает обновлённый список целиком (`system-v2.txt`), при этом backend также поддерживает точечную замену конкретного элемента по `target_index` / `number` (кейс «Гипотеза 2» в `92:212`).
3. **Архитектура деплоя на VPS (и План Б):**
   - Реверс-прокси **Caddy** отдаёт собранную статику frontend и проксирует `/api/*` на backend с **одного origin** — это полностью снимает проблемы CORS и mixed content (`https` фронт ↔ `http` бэк). Для HTTPS без собственного домена используется `sslip.io`.
   - В конфиге прокси таймаут чтения задаётся `>= 120s` (выше `LLM_TURN_DEADLINE_S=90`, чтобы избежать преждевременных `504 Gateway Timeout`).
   - Backend запускается строго в `--workers 1` со смонтированным постоянным томом для `SQLite (WAL)`.
   - **План Б на защиту:** локальный стенд на ноутбуке + заранее записанное резервное видео полного прогона. *(Секретные детали сервера, пароли и адреса хоста в публичный Git не помещаются.)*

---

## 8. Пошаговый план реализации (Contract-first под дедлайн <20 ч)

Оценочный объём на Экватор: ~10 часов чистого кодирования + буфер на интеграцию с frontend и деплой. Приоритет — отдать живой `/docs` и `mock`-API фронтенду уже сегодня вечером (**ориентир 23:00 04.12**).

### Этап 1 — Релиз к экватору (04.12 — 05.12 до 16:00)

| Шаг | Ориентир | Состав работ | Критерий готовности |
|---|---|---|---|
| **Шаг 1. Каркас, БД и OpenAPI** | ~1 ч | `config.py`, `database.py` (WAL), `models.py`, `errors.py`, `main.py`, `/health`, `.env.example`, `requirements.txt` | `uvicorn --workers 1` стартует, `/docs` доступен, smoke-тест `pytest` зелёный |
| **Шаг 2. Auth + Проекты + Онбординг + Обзор** | ~1.5 ч | `pwdlib[argon2]`, `PyJWT`, `/auth/*`, CRUD `/projects` (автосоздание Спринт 1 и диалога), `/onboarding`, вычисляемый `/overview` | `test_auth_projects.py` зелёный |
| **Шаг 3. Артефакты + Бэклог + Спринт + Материалы** | ~2 ч | `GET/PUT /artifacts/{module}` (`ikr`, `research_plan`, `smarter`, `canvas`), CRUD `backlog_items`, `sprints` + `/tasks` + `/start`, `materials` с монотонными кодами + сид | `test_artifacts_sprints.py` зелёный; frontend уже может интегрировать все экраны |
| **Шаг 4a. Шлюз LLM (`mock`), Диалоги и `apply`** *(рубеж 23:00 04.12)* | ~1.5 ч | `llm/{base,mock,parser,gateway,prompts}.py`, `/modules/{module}/dialog`, `POST /messages` (с правилом `retry`), атомарный `apply` / `dismiss` | Весь E2E-цикл «сообщение → карточка → Применить» работает в `mock`; **фронтенд разблокирован на 100%** |
| **Шаг 4b. Прямой GigaChat API + Cloud.ru** | ~1.5 ч | `llm/gigachat.py` (`TokenManager`, `CA bundle`, `Semaphore(1)`), `llm/openai_compat.py` (Cloud.ru), `test_gigachat_oauth.py`, подключение готовых промптов v2 из `backend/data/prompts/` | Локальный прямой GigaChat API отвечает валидным JSON; 1+ smoke-проверка Cloud.ru; кейсы `T01–T09` Экватора прогнаны (порог ≥ 20/21) |
| **Шаг 5. Интеграция, Деплой (Caddy) и PR** | ~2 ч | Сверка с frontend, деплой на VPS (Caddy один origin, timeout 120s, `--workers 1`), обновление `contracts/backend-ai.md` и `team/status/backend.md`, PR `dev/backend → main` | Живой стенд работает + готов План Б (ноутбук + видео), `pytest` / `ruff` / `check-scope` зелёные; *`hurl`, `mypy`-гейт и HTTPS — если останется время* |

### Этап 2 — Доработка к финалу (после 05.12)

1. **Закрыть все 7 модулей из Figma:** согласовать схему `story_map` (`1280` vs `1440`) с дизайнером и довести оба оставшихся модуля из `?` до полного продакшн-качества.
2. **Расширенные функции (отложенные с Экватора):** история и откат версий (`versions`, `restore`), загрузка файлов в `Материалы`, множественные спринты, серверные фильтры бэклога, экспорт проекта в Markdown/PDF, Alembic для миграций.
3. **Опциональный SSE-стриминг:** потоковая выдача ответа тренера для длинных диалогов.
4. **Пункты со слайда вне Экватора (включаются, только если команда подтвердит возврат):** `research_analysis` (анализ интервью со ссылками `R01`/`R02`, проверка 05), `team_review` (Daily/Demo/Retro, проверка 09) и многопользовательский доступ (`project_members`).
5. **Финальный замер качества на целевой модели Cloud.ru:** прогон всех 11 LLM-кейсов × 3 = `33` прогона (порог ≥ `32/33` валидных JSON).
