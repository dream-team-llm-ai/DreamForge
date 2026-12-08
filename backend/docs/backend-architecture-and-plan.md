# DreamForge Backend — структура, архитектура и план реализации

> [!NOTE]
> Техническая спецификация и дорожная карта `backend` (`Stage 1` готов → **Волны 1–3 до защиты MVP `19.12.2026`** → `Post-MVP`). В объём защиты **19.12.2026** включены **все 10 требований со слайда УрФУ** (включая команды `5–7` человек, `research_analysis` и `Daily/Demo/Retro`), **все 17 экранов Figma `0:1` («К разработке» `1280×732`)** и **все 6 разделов новой страницы `320:2` → `320:3` («Функциональная спецификация»)**. Согласована с [ADR 0002](../../docs/decisions/0002-backend-stack.md), [ADR 0005](../../docs/decisions/0005-llm-json-contract-and-providers.md), [contracts/backend-ai.md](../../contracts/backend-ai.md) и [ai-engineer-package-v2.md](ai-engineer-package-v2.md).

---

## 1. Технологический стек, провайдеры и инварианты

- **Архитектура:** модульный монолит (один сервис FastAPI с однонаправленной зависимостью слоёв: `api/v1 → services → llm / storage → schemas / models`; в Волне 1 добавляется слой `agent/` и сервис членства/рабочего пространства).
- **Стек и совместимость (ADR 0002 + проверка `.venv` Python 3.14.7):** `Python >= 3.12` (закрепляем `3.12` в Docker/VPS/CI и `ruff target-version = "py312"`; локально `3.14.7`), `fastapi>=0.165.0`, `starlette>=1.10` (только `lifespan`, без `on_event`), `pydantic>=2.14.0`, `httpx==0.29.0` (без `gigachat` SDK и `pydantic.v1`), **точный пин `sqlalchemy[asyncio]==2.1.9`** в `backend/requirements.txt` (extra `[asyncio]` обязателен для установки `greenlet` на Python 3.14) + `aiosqlite` (`PostgreSQL + asyncpg + pgvector` вынесены в Post-MVP после `19.12`), `pytest-asyncio` (`asyncio_mode = "auto"`, фикстуры в `tests/conftest.py` явно инициализируют БД и входят в реальный `lifespan_context` при тестах через `httpx.ASGITransport`).
- **Интеграция с React + TypeScript + Vite (SPA):** `pwdlib[argon2]` (hash/verify строго через `run_in_threadpool` под `AUTH_ARGON2_MAX_CONCURRENCY`), `PyJWT` (`HS256`, `exp = 24 ч`, `JWT_SECRET >= 32` байт, `HTTPBearer`), `CORSMiddleware` с `CORS_ORIGINS` (`http://localhost:5173`, `http://127.0.0.1:5173`) и `expose_headers=["Retry-After"]`; dev-proxy Vite `/api → http://127.0.0.1:8000`; автогенерируемый `/openapi.json` → `contracts/openapi.json` со стабильными `operationId` (в пилоте `19.12` отдаётся `AgentStepOut`, потоковый `AgentStreamEvent`/SSE вынесен в Post-MVP). Статика `dist/` в prod раздаётся через Caddy с одного origin.
- **Надёжность SQLite WAL, `BEGIN IMMEDIATE`, `hide_parameters=True` и Alembic (`alembic==1.20.1`, подключён в Волне 1.1):** для `SQLAlchemy + aiosqlite` задаётся `isolation_level=None` у драйвера + `connect` listener выставляет строго по порядку `PRAGMA busy_timeout=5000;` → `PRAGMA foreign_keys=ON;` → `PRAGMA synchronous=NORMAL;` (`hide_parameters=True` на engine скрывает связанные значения SQL), `PRAGMA journal_mode=WAL;` включается при инициализации (`configure_sqlite_wal` / `init_db`), пишущие операции используют явный контекстный менеджер `begin_immediate(...)` (без глобального `begin`-listener на `SELECT`), а согласованное чтение ленты диалога — `begin_read_snapshot(...)` (`BEGIN`). Пока Uvicorn в **1 воркер** (`--workers 1`), `apply_draft` дополнительно защищён процессным `asyncio.Lock`; короткие транзакции закрываются **до** ожидания очереди/LLM. **Миграции Alembic (`backend/alembic/`):** ревизия `0001_stage1_baseline` точно воспроизводит `9` таблиц Stage 1, а `0002_wave1_teams_workspace_dialogs` добавляет `project_members`, `project_workspace`, `user_preferences`, авторство сообщений (`ON DELETE RESTRICT`), `dialogs.last_activity_at` и covering-индексы бюджета (под `PRAGMA foreign_keys=OFF` и с проверкой `PRAGMA foreign_key_check`); при `LLM_ENV=prod` метод `Base.metadata.create_all()` отключён и схемой управляет отдельный шаг `alembic upgrade head && alembic check` до старта приложения.
- **Агентный runtime, безопасность и провайдеры (ADR 0005):**
  - **Stage 1 («База»)** в `main` реализован на `MockLLMProvider` с полной SQLite WAL-персистентностью и единым парсером; в **Волне 1.2 (`8–9.12`)** подключается тонкий **Agent Harness** (`AgentRunner` ~350 строк на `httpx==0.29.0` без `LangChain` / `LangGraph` / `CrewAI` / `gigachat` SDK): декларативный `ToolRegistry` (`ToolSpec` с Pydantic-схемами, `few_shot_examples`, async-исполнителями и nonce-обёртками; Шаг 1.2 — `get_materials`, `get_artifact`, Волна 2 — `get_project_overview`, `list_backlog`, `get_sprint` без правок `runner.py` и `gigachat.py`), бюджетный state-machine loop (`max_model_requests = 3`, дедлайн `60 с`, `401` refresh в том же дедлайне, `function_call="auto"` → синтез `"none"` → repair с конкретным списком нарушений, структурированный tool-error при ошибке аргументов, честный проброс метрик в `AgentRun`), ленивый каталог `available_materials`, локальный `validate_draft` с diff-гардом, проверкой ID задач/ёмкости и **нормализованной slice-проверкой цитат по точному текстовому снимку, переданному модели в этом ходе**, `agent_runs` + редактированные `agent_steps` в `messages.meta_json`, единый стиль `teach` и запускаемый CLI eval-раннер `backend/scripts/run_evals.py` под реестр **`E01–E12`**. Полнотекстовый `search_materials` (FTS5/pgvector), отдельные таблицы трассировки и `project_memory` (междиалоговая память) остаются в **Post-MVP (после `19.12`)**.
  - Конфигурация окружения задаётся через `LLM_ENV` (`dev|prod`; при `LLM_ENV=prod` `verify=False`, `create_all()` и маршруты `/docs`/`/redoc`/`/openapi.json` отключены), сертификаты Минцифры (`*.crt`/`*.cer`) хранятся **строго вне репозитория**; для публичного VPS реализованы Argon2-семафор (`AUTH_ARGON2_MAX_CONCURRENCY`, `429 AUTH_BUSY`), дневной UTC-бюджет ходов (`DAILY_TURN_LIMIT_PER_USER` / `DAILY_TURN_LIMIT_GLOBAL`, `429 LLM_BUDGET_EXCEEDED`), учитывающий `running`, `succeeded` и сбои `failed` с `model_requests_cnt > 0` по covering-индексам `ix_agent_runs_budget_global`/`ix_agent_runs_budget_user` (отклонённые до LLM с `model_requests_cnt == 0` квоту не расходуют), опциональные `REGISTRATION_INVITE_CODE` и `REGISTRATION_ALLOWED_EMAIL_DOMAINS` (`403`, пустые в dev/тестах), ограниченный in-process per-IP `RateLimiter` (`OrderedDict`, `max_keys=10_000`, `429 RATE_LIMITED`) и per-email login backoff (`429 AUTH_RATE_LIMITED`), квоты проектов/материалов/диалогов (`409 QUOTA_EXCEEDED`), лимиты размера материалов (`S4` ч.1) и структурированные JSON-логи (`LOG_FORMAT=json`) с `SecretRedactingFilter` и санитизацией `SQLAlchemyError`. По кабинету Freemium (`gigachat` PERS, до `06.09.2027`) доступно ~365 млн токенов (`Ultra` 50M, `Max` ~25M, `Pro` ~40M, `Lite` ~250M), но строго **1 одновременный поток** (семафор берётся на каждый модельный вызов с учётом остатка `60 с`). **`openai_compat` (Cloud.ru)** является **условным Планом B с решением `9.12`**: если нагрузочный замер `7` и `15–21` аккаунтов покажет, что 1 поток PERS блокирует совместную работу команд `5–7` человек, переход допускается **только** после полной регрессии адаптера и согласования `Semaphore(16)` с подтверждёнными лимитами конкретного ключа и модели Cloud.ru.
- **Проектные проверки:** `ruff check`, `ruff format --check`, `mypy backend/app backend/scripts/load_test_3_accounts.py`, `pytest`, `hurl`, `alembic upgrade head`, `alembic check` (Волна 1.1 и CI), `.\scripts\check-scope.ps1` и GitHub Actions CI (`.github/workflows/ci.yml` — выполнено в `PR #62`).

---

## 2. Матрица соответствия Figma (`0:1` 17 экранов + `320:3` 6 разделов) и 10 требованиям кейса → Backend → Этапы

В файле Figma три страницы: **«К разработке»** (`0:1`, `17` актуальных экранов `1280×732`, у `92:212` высота `1083`), **«Логика интерфейса»** (`320:2` → `320:3` «Функциональная спецификация» из `6` обязательных разделов) и **«Черновик»** (`294:2`, `4` устаревших hi-fi фрейма `1440×1024`: `294:3`, `294:359`, `294:684`, `294:906`, исключённые из спеки при расхождениях). Все **10 требований со слайда УрФУ**, **все 17 экранов `0:1`** и **все 6 разделов `320:3`** входят в обязательный объём защиты **`19.12.2026`**.

### 2.1. Покрытие 17 экранов `0:1` и 10 требований к 19 декабря

| № / Треб. | Экран в Figma (`0:1`) / UX-поток | Ключевые требования UI и модели данных | Реализация на backend | Этап |
|---|---|---|---|---|
| **—** | **Регистрация** (`1:1356`) и **Вход** (`288:2`) | `Имя` *(регистрация)*, `Почта`, `Пароль (мин. 8)`, вход по email/паролю | `users`; `POST /auth/register`, `/login`, `GET /auth/me` | **Stage 1 (готово)** |
| **—** | **Создание проекта** (`1:2684`) | `Название` (`title`) + `Описание (<= 500)`; список доступных проектов (`Мой проект ▾`) | `projects` + `project_members`; `GET/POST/GET{id}/PATCH /projects` | **Волна 1.1 (готово)** |
| **—** | **Онбординг** (`1:1803`) | Шаги `Идея` (+ чекбокс «пока нет идеи`), `Команда`, `Опыт`; флаг завершения | `projects.onboarding_json` (`experience_level <= 1000`); `PUT /onboarding` | **Stage 1 (готово)** |
| **—** | **Обзор проекта** (`78:2`) | «Рекомендованный шаг», реальный прогресс 3 фаз (`2+3+2` модулей), компактная панель участников (`5–7` чел.) | `GET /projects/{id}/overview` (расчёт всех 7 модулей маршрута) | **Stage 1 → все 7 модулей Волна 2** |
| **—** | **ИИ-тренер** (`78:212`), **История** (`109:2`), **Выбор инструмента** (`303:2`) | 4 стартовые карточки, общие диалоги проекта с видимым автором, ленивое сохранение на первом сообщении (`320:3`) | `dialogs` (`last_activity_at`), `messages` (`author_user_id`), `POST /dialogs/first-message` | **Волна 1.1 (готово) → PERS Волна 1.2** |
| **—** | **Теория — ИКР** (`316:26`) | Единая прокручиваемая статья, неподвижное оглавление, автообновление заголовка и автооткрытие 1 раз на аккаунт (`320:3` §03) | Статика на frontend + серверное сохранение `user_preferences.theory_seen_tools_json` | **Волна 1.1 (готово) → UI `11–13.12`** |
| **1** | **ИКР** (`1:708`) | 3 уровня ИКР + воронка ИКР + правая панель ИИ-тренера | `artifacts (ikr)`, `GET/PUT /artifacts/ikr`, `target_kind="artifact"` | **Stage 1 → PERS Волна 1** |
| **2** | **План исследования** (`92:212`) | 6 разделов (`Цели`, `Вопросы`, `Гипотезы`, `ЦА`, `План проведения`, `Ожидаемые результаты`) + HITL | `artifacts (research_plan)`, `ai_drafts (scope="field"\|"full")` | **Stage 1 → PERS Волна 1** |
| **3** | **SMARTER** (`124:2`) + **История** (`130:2`) | Прогресс **`1 из 7`**, 7 критериев (`final_statement` опционален), «✓ Применить» (+ опциональное `rationale`) | `artifacts (smarter)`, `POST /drafts/{id}/apply` (+ опц. `rationale`) | **Stage 1 → PERS Волна 1** |
| **4** | **Lean Canvas** (`92:422`) | 9 блоков с добавлением/правкой/удалением строк (`+ Добавить`), без `open_questions` | `artifacts (canvas)`: 9 блоков как упорядоченные списки `[{id, text}]` (`[]` при пустом блоке) | **Волна 2 (`10–11.12`)** |
| **5** | **Исследования (проведение + синтез)** *(в Figma `0:1` нет отдельного экрана → компактная вкладка «Материалы и анализ»)* | Режимы «Проведение» (запланировать/отметить сессию, автор, дата, заметка/опрос) и «Анализ» (выводы, вердикты гипотез, цитаты) | Расширенный `materials` (`created_by`, `status: planned\|conducted`, `conducted_at`, `plan_action_ref`) + `artifacts (research_analysis)` + режим `research_analysis` *(UX согласовать `6.12`)* | **Волна 2 (`10–11.12`)** |
| **6** | **User Story Map** (`92:632`; **`294:684` исключён как черновик**) | Иерархия `Роль → Цель → Задача (название + краткое описание)` + правая карточка `Выбранная задача (название, описание, ожидаемый результат)` | `artifacts (story_map)`: `roles[] → goals[] → tasks[]` со стабильными ID на каждом уровне | **Волна 2 (`10–11.12`)** |
| **7** | **Бэклог продукта** (`92:842`) | Таблица задач (`Эпик`, `Тип`: история/задача/ошибка/улучшение `story\|task\|bug\|improvement`, `Приоритет`, `Статус`, `Ответственный`, оценка), поиск, фильтры, перестановка, `executor: human\|agent`, `AgentBrief`, AI `upsert_items` | Таблица `backlog_items` (`item_type: story\|task\|bug\|improvement`, `assignee_user_id`, `position`, `version`) + `GET/POST/PATCH/DELETE /backlog`, `/reorder`, `/agent-brief` + режим `backlog` (`upsert_items` по `id`+ревизии) | **Волна 2 (backend `11.12`)** |
| **8** | **Планирование спринта** (`92:1052`) | Выбор спринта (`Спринт 1 ▾`), цель, сроки, доступность команды (численные часы участников + резерв + опциональные ограничения/заметки), задачи из бэклога, план реализации (вкл. действия для ИИ-агентов), DoD, «Начать спринт» | `sprints` + `sprint_items` (макс. 1 `active`), `/sprints/*`, `/items`, `/start`, `/complete`, детерминированная проверка ёмкости + режим `sprint` | **Волна 2 (backend `11.12`)** |
| **9** | **Daily, Demo и Retro** *(в Figma `0:1` нет отдельного экрана → компактная вкладка «Встречи команды»)* | Единый экран с переключателем `Daily \| Demo \| Retro` (прогресс/блокеры, итоги/фидбек, улучшение с ответственным и сроком) и историей | `team_reviews` (`project_id`, `sprint_id`, `kind`, `review_date`, `author_user_id`, `version`, `data_json`) + `GET/POST/PATCH /team-reviews` + режим `team_review` *(UX согласовать `6.12`)* | **Волна 2 (`12–13.12`)** |
| **10** | **Команды `5–7` человек** *(в Figma `0:1` нет отдельного экрана → панель участников в проекте)* | Управление составом (`2–7` / целевые `5–7` аккаунтов), добавление зарегистрированного участника по точному email, общая работа над проектом | `project_members(project_id, user_id, role: owner\|member, joined_at)`, макс. 7 атомарно; `GET/POST/DELETE /projects/{id}/members` *(UX согласовать `6.12`)* | **Волна 1.1 (готово)** |

### 2.2. Покрытие функциональной спецификации Figma `320:2` → `320:3` (все 6 разделов к 19 декабря)

| Раздел `320:3` | Требования логики интерфейса | Реализация (`backend` + `frontend`) | Этап (`Backend → UI`) |
|---|---|---|---|
| **01 Вкладки** | Макс. 10 вкладок на 2 панели, запрет дублей, DnD внутри/между панелями, выбор соседней при закрытии, данные не удаляются | Клиентский state в `Workspace.tsx` + серверная персистентность через `GET/PUT /projects/{id}/workspace` | **Backend: Волна 1.1 (готово); UI: `11–13.12`** |
| **02 Панели** | До 2 панелей с resize, split открывает выбор инструмента (`303:2`), maximize скрывает вторую панель с сохранением состояния, независимое сворачивание сайдбара | Панели и размеры сохраняются в `project_workspace.state_json` (переход из `workspaceStorage.ts`) | **Backend: Волна 1.1 (готово); UI: `11–13.12`** |
| **03 Теория** | Единая прокручиваемая статья, неподвижное оглавление, динамический заголовок («Теория: ИКР»), автооткрытие 1 раз на инструмент и **аккаунт**, несколько вкладок разных разделов | Состояние вкладок/скролла в `project_workspace`; флаги первого показа — монотонно в `user_preferences.theory_seen_tools_json` *(неоткрытие новых вкладок теории и ИИ-тренера при лимите 10 вкладок уже закреплено в `320:50`; с дизайном `6.12` уточнить только сохранение флага `seen = false` при таком пропуске и правило автопозиционирования уже открытого тренера)* | **Backend: Волна 1.1 (готово); UI: `11–13.12`** |
| **04 ИИ-тренер** | Автооткрытие в противоположной панели 1 раз на инструмент (на пару **проект + пользователь**), переиспользование открытого тренера, переключение инструмента обновляет контекст хода при сохранении переписки, HITL перед записью | Флаги в `project_workspace` (монотонное слияние); `mode`, `active_field`, `target_id` передаются **на каждый ход** в `POST .../messages`; правило автопозиционирования уже открытого тренера уточнить `6.12` | **Backend: Волна 1.1 (готово) → PERS 1.2; UI: `11–13.12`** |
| **05 Диалоги** | Общая история проекта сортируется по последней активности (`last_activity_at DESC`), **новый диалог сохраняется только после отправки первого сообщения**, закрытие тренера не удаляет чат | `dialogs.last_activity_at`; атомарный `POST /projects/{id}/dialogs/first-message` (`dialog_id` + `client_message_id` в `BEGIN IMMEDIATE`); старые `POST /dialogs` и `GET /modules/{m}/dialog` оставлены для совместимости | **Backend: Волна 1.1 (готово) → PERS 1.2; UI: `11–13.12`** |
| **06 Сохранение состояния** | Между сессиями/F5 восстанавливаются данные, диалоги, вкладки/порядок/активность, панели/размеры, сайдбар, позиция теории, выбранный диалог и флаги первого визита (строго на пару **пользователь + проект**) | `project_workspace (project_id, user_id, schema_version, revision, state_json)` + `user_preferences`; отказ от email-only `localStorage` в пользу серверной синхронизации | **Backend: Волна 1.1 (готово); UI: `11–13.12`** |

---

## 3. Архитектурные приоритеты к защите 19 декабря и границы Post-MVP

- **Полный объём защиты (`19.12.2026`):** все **10 требований кейса**, **17 фреймов `0:1`** и **6 разделов `320:3`** реализуются по стратегии **Backend-first (`6–11.12`) → Стыковка Frontend ↔ Backend (`11–13.12`)** до полной заморозки **`13.12`**:
  - **Волна 1 (`6–9.12`) — чисто Backend + AI-контур (без привязки frontend):** Alembic baseline/миграции + членство `5–7` человек + `project_workspace`/`user_preferences` (`320:3`) + `first-message`/смена контекста хода + живой `AgentRunner`/`PERS` + API/VPS-приёмка (`pytest`, `Hurl`, `/docs`, нагрузочные скрипты `3 / 7 / 15–21` аккаунтов) и решение по провайдеру на гейте `9.12` (План A `PERS` или условный План B `Cloud.ru`). Промежуточный обратно совместимый `contracts/openapi.json` публикуется **`7.12`**.
  - **Волна 2 (`10–13.12`, полная заморозка `13.12`):**
    - **`10–11.12` (первая половина — чисто Backend до полной заморозки API `11.12`):** `Lean Canvas` (`92:422`), `User Story Map` (`92:632`), `Материалы + research_analysis`, обновлённый `GET /overview` (7 модулей), `Бэклог` (`92:842` + `/reorder` + `AgentBrief` + `upsert_items`), `Спринты` (`92:1052` + ёмкость + AI-план), `Daily/Demo/Retro` (`team_reviews`), multi-target `ai_drafts` + опциональное `rationale` при `apply`, **финальная публикация `contracts/openapi.json` (`11.12`)** и прогон `E01–E12` по API/LLM;
    - **`11.12 (вечер) – 13.12` (середина → конец Волны 2 — привязка Frontend ↔ Backend + E2E на VPS):** подключение Vite SPA (`dev/frontend`) к полному стабилизированному `/api/v1` (включая Stage 1, `5–7` чел., `320:3` и все новые модули), точечный багфикс стыковки со стороны `backend` и финальный браузерный прогон перед заморозкой `13.12`. *(Сценарии `AgentBrief` и действий ИИ-агентов в плане спринта — это продуктовые функции назначения исполнителя и формирования технического задания; автоматический запуск внешних кодинг-агентов из UI не входит в защиту 19.12, если владелец явно не расширит объём.)*
- **Истинный Post-MVP (строго после `19.12`):** миграция SQLite → **PostgreSQL + `asyncpg` + `pgvector`**, `--workers > 1` и DB-level locks, гибридный потоковый **`SSE`** (`AgentStreamEvent` с `Last-Event-ID`), загрузка бинарных файлов, полнотекстовый/векторный поиск (`FTS5` / `search_materials`), отдельные таблицы трассировки `agent_steps`/`ai_call_logs`, междиалоговая память отклонённых черновиков `project_memory`, полноценный UI просмотра/отката версий (`GET .../versions`, `POST .../restore`), отдельный внечатовый SMARTER-критик и автоматическое исполнение задач внешними агентами.

---

## 4. Структура кода `backend/` и архитектура LLM-шлюза

```text
backend/
├── app/
│   ├── main.py                  # FastAPI, lifespan (SQLite PRAGMA + create_all только в dev, prod скрывает /docs и сбрасывает running)
│   ├── config.py                # Pydantic Settings (.env): БД, JWT, CORS, инвайт/домены, rate-limits, квоты, провайдеры LLM
│   ├── core/
│   │   ├── security.py          # pwdlib[argon2] (через track_shielded), PyJWT (24h, Bearer)
│   │   ├── errors.py            # Единые доменные ошибки {"error": {"code", "message", "details"}} + санитизация SQLAlchemyError
│   │   ├── concurrency.py       # Per-user Lock (429 LLM_BUSY), глобальный Semaphore, Argon2-семафор (429 AUTH_BUSY), track_shielded
│   │   ├── rate_limit.py        # Ограниченный OrderedDict(max_keys=10_000): per-IP sliding window + per-email login backoff
│   │   └── logging.py           # Маскирование секретов (вкл. uvicorn*/httpx/httpcore*/root) + LOG_FORMAT=json
│   ├── storage/
│   │   ├── database.py          # Async SQLAlchemy (hide_parameters=True), WAL/synchronous=NORMAL/busy_timeout=5000/FK=ON, begin_immediate
│   │   └── models.py            # 12 ORM-таблиц Wave 1.1 (+ MetaData naming_convention и covering-индексы бюджета); Wave 2 добавит доменные таблицы
│   ├── schemas/                 # Pydantic v2 схемы (auth, project, membership, workspace, material, artifact (+64KB/depth), dialog)
│   ├── services/                # auth, membership (get_accessible_project), project (+overview), workspace, material, artifact, dialog, draft, trainer
│   ├── agent/                   # (Волна 1.2) ИИ-агент (отвязан от LLM-транспорта)
│   │   ├── runner.py            # (Волна 1.2) AgentRunner (~350 строк): бюджетный state-machine loop (auto -> none -> repair), tool-errors, метрики AgentRun
│   │   ├── tools.py             # (Волна 1.2–2) ToolRegistry (ToolSpec + few_shot_examples + Pydantic + nonce) и validate_draft
│   │   └── events.py            # (Волна 1.2) Трассировка agent_runs / agent_steps в messages.meta_json + Redaction (SSE в Post-MVP)
│   ├── llm/                     # Адаптеры провайдеров + транспорт (возвращают только LLMResult)
│   │   ├── base.py              # LLMResult{text|function_call, functions_state_id, finish_reason, usage}; Protocol LLMProvider
│   │   ├── gigachat.py          # (Волна 1.2) Прямой httpx (`api.giga.chat/v1`), OAuth :9443 (`expires_at`), CA Минцифры, Semaphore(1), cooldown
│   │   ├── openai_compat.py     # (Условный План B на гейте 9.12) Cloud.ru (`foundation-models.api.cloud.ru/v1`), Semaphore(16) по лимитам ключа
│   │   ├── mock.py              # Сценарный агентный провайдер (с учетом project_title) + триггеры #timeout/#badjson/#refuse/#uncited_m01
│   │   ├── gateway.py           # (Волна 1.2) Единый дедлайн 60с (вкл. 401 refresh и ожидания слота), retries=0 в транспорте, лог задержек
│   │   ├── parser.py            # JSONDecoder.raw_decode + проверка хвоста + validate_envelope + diff-гард + нормализованная slice-проверка цитат
│   │   └── prompts.py           # (Волна 1.2) Загрузка runtime-копии data/prompts/ (из SSOT ai/prompts/; неизменный messages[0] для X-Session-ID)
│   ├── api/
│   │   ├── deps.py              # Общие Annotated-зависимости (SettingsDep, LocksDep, LLMProviderDep, RateLimiterDep, DbSessionDep)
│   │   └── v1/                  # health, auth, projects, members, workspace, artifacts, materials, dialogs, drafts (Wave 2: backlog, sprints, team_reviews)
│   ├── seed.py                  # Идемпотентный демо-сид («Сканер подписок» + M01 + ProjectMember owner) для локального старта
│   └── export_openapi.py        # Выгрузка contracts/openapi.json со стабильными operationId
├── alembic/                     # Подключён в Волне 1.1: env.py (SQLite FK=OFF + foreign_key_check) + versions/ (0001 baseline, 0002 wave1)
├── alembic.ini                  # Конфигурация Alembic (alembic upgrade head && alembic check перед стартом на VPS)
├── data/
│   └── prompts/                 # Runtime-копия промптов v2.1 (из ai/prompts/) для Docker/VPS
├── scripts/
│   ├── load_test_3_accounts.py  # Нагрузочный тест 3/7 аккаунтов (--shared-project, --invite-code, --email-domain, Retry-After)
│   └── run_evals.py             # (Волна 1.2–2) CLI eval-harness под реестр E01–E12 (табличный отчёт: pass/fail, tools, repair, precached, latency)
├── tests/
│   ├── conftest.py              # Принудительно mock + блок сокетов + временная SQLite WAL (lifespan_context) + AsyncClient
│   ├── test_health.py           # health, SQLite WAL, begin_read_snapshot, 422/413/500, SecretRedactingFilter, reaper
│   ├── test_parser.py           # JSONDecoder/validate_envelope/diff-гард списков/бюджет материалов
│   ├── test_openapi_snapshot.py # Сверка живого /openapi.json со снимком contracts/openapi.json (29 операций, Retry-After)
│   ├── test_auth_projects.py    # auth, PATCH (extra=forbid), онбординг, overview («Разработка»), материалы M01/R02
│   ├── test_artifacts_drafts.py # PUT version:0/409, сквозной ход message -> draft -> apply -> F5, дубли, STALE, отмена/#timeout/#badjson
│   ├── test_vps_guardrails.py   # 11 TDD-тестов Argon2-семафора, дневного UTC-бюджета и JSON-логов
│   ├── test_migrations.py       # (Волна 1.1) Alembic empty/Stage 1 copy + CASCADE check + EXPLAIN QUERY PLAN covering index + alembic check
│   ├── test_security_hardening.py # (Волна 1.1) S1–S4 ч.1, RateLimiter/backoff, inv/domains, Storage DoS, prod /docs, log redaction
│   ├── test_members_workspace.py # (Волна 1.1) Команды 5–7 (POST/DELETE/конфликт лимита 7) и workspace/preferences (320:3)
│   ├── test_first_message_team.py # (Волна 1.1) Ленивый POST /dialogs/first-message, общие диалоги, <=1 running, отзыв членства Phase 2
│   ├── test_load_script.py      # (Волна 1.1) Юнит/CLI-тесты load_test_3_accounts.py (вкл. --shared-project и Retry-After cap)
│   ├── test_gigachat_oauth.py   # (Волна 1.2) TokenManager (expires_at мс, 401 refresh) на httpx.MockTransport
│   └── smoke.hurl               # HTTP smoke-прогон (10/10) против живого uvicorn --workers 1 --port 8000 (итого 72 pytest в Волне 1.1)
├── .env.example                 # Только шаблон переменных (без реальных ключей и сертификатов)
├── pyproject.toml               # ruff, pytest, mypy
├── requirements.txt
└── requirements-dev.txt         # Dev-зависимости для локальной проверки и CI (PR #62)
```

Конфигурация CI и VPS-деплоя вынесена в `.github/workflows/ci.yml` (`PR #62`), `.dockerignore` и папку `deploy/` (`Dockerfile.backend`, `Dockerfile.caddy`, `Caddyfile`, `docker-compose.yml`, `README.md` — `PR #63`).

**Правило границ `app/llm/`:** провайдер (`gigachat`, `openai_compat`, `mock`) отвечает **только** за транспорт и возвращает сырой `LLMResult`. Бюджетный state-machine loop (tool/синтез/repair) и проброс метрик в `AgentRun` живут в `agent/runner.py`, извлечение JSON и Pydantic-валидация — в `llm/parser.py`, контроль дедлайна `60 с` и лог задержек — в `llm/gateway.py` единым образом для всех провайдеров.

---

## 5. Схема базы данных (`12` таблиц SQLite WAL + Alembic `0001`–`0002` готовы в Волне 1.1)

| Таблица | Колонки и ограничения | Ключевые детали |
|---|---|---|
| `users` *(Stage 1)* | `id (UUID PK)`, `name`, `email (UNIQUE)`, `password_hash`, `created_at` | Поля экрана «Регистрация» (пароль >= 8) |
| `projects` *(Stage 1)* | `id`, `owner_id (FK, переходный)`, `title`, `description`, `onboarding_json`, `onboarding_completed (BOOL)`, `backlog_version (INT)`, `next_material_no (INT DEFAULT 1)`, `created_at`, `updated_at` | Авторизация переведена на `project_members` (`owner_id` сохраняется на переходный период и пишется атомарно вместе с `owner`); `next_material_no` даёт монотонные `M01`/`R01` |
| `project_members` *(Волна 1.1 — готово)* | `id`, `project_id (FK)`, `user_id (FK)`, `role (owner\|member)`, `joined_at`, `UNIQUE(project_id, user_id)` | Команды `5–7` человек (атомарный лимит `<= 7`, включая владельца); backfill из `projects.owner_id` в миграции `0002` |
| `project_workspace` *(Волна 1.1 — готово)* | `id`, `project_id (FK)`, `user_id (FK)`, `schema_version`, `revision (INT)`, `state_json`, `updated_at`, `UNIQUE(project_id, user_id)` | Персональное состояние `320:3` (вкладки <= 10, панели, размеры, сайдбар, скролл теории, выбранный диалог, монотонные флаги автооткрытия тренера) |
| `user_preferences` *(Волна 1.1 — готово)* | `user_id (PK FK)`, `theory_seen_tools_json`, `updated_at` | Монотонные флаги первого автооткрытия раздела теории на аккаунт (`320:3` §03) |
| `artifacts` *(Stage 1 → все 6 модулей)* | `id`, `project_id`, `module_type`, `status (not_started\|in_progress\|done)`, `current_version`, `data_json`, `updated_at`, `UNIQUE(project_id, module_type)` | Stage 1: `ikr`, `research_plan`, `smarter`; Волна 2: `canvas` (9 списочных блоков), `story_map` (канон `92:632`), `research_analysis` |
| `artifact_versions` *(Stage 1 + `rationale` Волна 2)* | `id`, `artifact_id`, `version_number`, `data_json`, `source (manual\|ai_draft)`, `draft_id (FK nullable)`, `created_by`, `created_at`, `rationale (TEXT nullable)`, `UNIQUE(artifact_id, version_number)` | История сохранений; опциональное `rationale` пишется в одной транзакции при первом `apply` |
| `backlog_items` *(Волна 2, `11.12`)* | `id`, `project_id`, `title`, `item_type (story\|task\|bug\|improvement)`, `priority`, `status`, `epic`, `assignee_user_id (FK users nullable)`, `executor (human\|agent)`, `executor_reason`, `estimate_hours`, `story_points`, `acceptance_criteria_json`, `position`, `version (INT DEFAULT 1)`, `created_at`, `updated_at` | CRUD, поиск/фильтры, атомарный reorder (с `projects.backlog_version`), `AgentBrief`, AI `upsert_items` строго по `id`+ревизии |
| `sprints` + `sprint_items` *(Волна 2, `11.12`)* | `sprints`: `id`, `project_id`, `number`, `title`, `status (draft\|active\|completed)`, `goal`, `start_date`, `end_date`, `team_availability_json` (`members[]`, `reserve_hours`, опц. `notes`), `capacity_unit (hours\|sp)`, `capacity_limit`, `implementation_plan_json`, `definition_of_done`, `version`, `updated_at`; `sprint_items`: `id`, `sprint_id (FK)`, `backlog_item_id (FK)`, `position`, `added_at`, `UNIQUE(sprint_id, backlog_item_id)` | Для пилота не более `1` активного спринта на проект; `team_availability_json` хранит численные часы по участникам, резерв и опциональные заметки/ограничения; детерминированная проверка ёмкости при `start` и `apply` |
| `team_reviews` *(Волна 2)* | `id`, `project_id (FK)`, `sprint_id (FK nullable)`, `kind (daily\|demo\|retro)`, `review_date`, `author_user_id (FK)`, `version (INT DEFAULT 1)`, `data_json`, `created_at`, `updated_at` | Единое хранение Daily (прогресс/блокеры), Demo (показанные итоги/фидбек) и Retro (улучшения с ответственным и сроком) |
| `materials` *(Stage 1 → расширение Волна 2)* | `id`, `project_id`, `code`, `title`, `kind (note\|interview\|survey)`, `status (planned\|conducted)`, `conducted_at (UTC nullable)`, `plan_action_ref (nullable)`, `created_by (FK nullable)`, `content`, `created_at`, `UNIQUE(project_id, code)` | Коды `M01`/`R01` по `projects.next_material_no`; поддержка проведения исследований без бинарных загрузок (файлы и FTS5 — в Post-MVP) |
| `dialogs` *(Stage 1 + `last_activity_at` Волна 1.1)* | `id`, `project_id`, `module_type (nullable)`, `title`, `last_activity_at (UTC)`, `created_at`, `updated_at` | Общие диалоги проекта; сортировка `last_activity_at DESC, id DESC` (`ix_dialogs_project_activity_id`); «Новый диалог» создаётся на первом сообщении |
| `messages` *(Stage 1 + `author_user_id` Волна 1.1)* | `id`, `dialog_id`, `author_user_id (FK users ON DELETE RESTRICT nullable)`, `role`, `mode`, `content`, `meta_json` (`turn_id`, `agent_steps`, `target_id`), `client_message_id`, `reply_to_id (FK messages nullable)`, `created_at`, `CHECK (role != 'user' OR author_user_id IS NOT NULL)`, `UNIQUE(dialog_id, author_user_id, client_message_id)`, `UNIQUE(reply_to_id)` | Авторство видно участникам в общем чате; в миграции `0002` `author_user_id` заполняется из `projects.owner_id` для старых `user`-сообщений |
| `ai_drafts` *(Stage 1 → `target_kind/id` Волна 2)* | `id`, `project_id`, `dialog_id`, `message_id`, `mode`, `artifact_type`, `target_kind (artifact\|backlog\|sprint\|team_review)`, `target_id (nullable)`, `draft_scope (full\|field)`, `target_field`, `target_label`, `summary`, `base_revisions_json`, `patch_json`, `cited_source_ids_json`, `status (pending\|applying\|applied\|dismissed)`, `applied_ref_json`, `created_at` | Типизированная цель и композитный `base_revisions_json` (`artifact`, `backlog_version`+`items`, `sprint`, `team_review`); `applying` внутри `BEGIN IMMEDIATE` |
| `agent_runs` *(Stage 1 → команда Волна 1.1)* | `turn_id (PK)`, `project_id`, `dialog_id`, `owner_id`, `client_message_id`, `attempt_no`, `active_stage`, `provider`, `model_id`, `prompt_version`, `status`, `model_requests_cnt`, `repair_triggered`, `injection_flagged`, `queue_wait_ms`, `total_duration_ms`, `error_code`, `created_at`, `finished_at`, `UNIQUE(dialog_id, owner_id, client_message_id, attempt_no)`, partial unique `uq_agent_runs_running (dialog_id)`, covering `ix_agent_runs_budget_global` / `ix_agent_runs_budget_user` | Идемпотентность на `(dialog_id, owner_id, client_message_id)` + не более 1 активной генерации на общий диалог + анти-обход бюджета S1; **reaper** переводит зависший `running > 75 с` в `failed` |
| Отдельные `agent_steps`, `ai_call_logs`, `project_memory` *(Post-MVP)* | Отдельные таблицы трасс и междиалоговой памяти | На пилоте `19.12` достаточны `agent_runs` + `messages.meta_json` + JSON-логи |

**Регламент Alembic и инварианты БД:** (1) **Alembic (`alembic==1.20.1`) подключён в Волне 1.1**: `0001_stage1_baseline` точно воспроизводит `9` таблиц Stage 1, а `0002_wave1_teams_workspace_dialogs` добавляет `project_members` (с backfill владельцев), `project_workspace`, `user_preferences`, `dialogs.last_activity_at`, `messages.author_user_id` (`ON DELETE RESTRICT`) и covering-индексы бюджета (`12` таблиц); существующая БД Stage 1 перед миграцией маркируется `alembic stamp 0001_stage1_baseline` после сверки и резервной копии; (2) на пустой БД и на копии базы Stage 1 проверены `upgrade` (`PRAGMA foreign_key_check == []`, FK, индексы) и `alembic check` (включён в CI); (3) на VPS миграции запускаются отдельным шагом `alembic upgrade head && alembic check` до старта приложения (`create_all()` отключён при `LLM_ENV=prod`); (4) при изменении JSON-колонок присваивать новый `dict`/`list` и хранить все даты строго в **UTC**.

---

## 6. Спецификация REST API (`/api/v1`)

Все защищённые маршруты требуют `Authorization: Bearer <jwt>` (`HTTPBearer`, вход `POST /api/v1/auth/login` принимает JSON `{email, password}` без `python-multipart`; в `LLM_ENV=dev` в Swagger `/docs` токен вставляется через Authorize, а в `LLM_ENV=prod` маршруты `/docs`, `/redoc` и `/openapi.json` отключены) и проверяют членство в проекте через единый сервис доступа (`get_accessible_project` по `project_members`; **доступ не-участника всегда возвращает `404 NOT_FOUND`**, не `403`, а принадлежность каждого переданного ID цели/участника/материала/задачи/спринта перепроверяется в транзакции). Канонический контракт для frontend — автогенерируемый **`contracts/openapi.json`** (со стабильными `operationId` через `generate_unique_id_function` и snapshot-тестом в `pytest`), Vite dev-proxy направляет `/api → http://127.0.0.1:8000`. 4 глобальных error-handler'а (`AppError`, `422 RequestValidationError`, `404/405 HTTPException`, `500 Exception`) гарантируют единый `ErrorResponse`.

### Реализовано в Stage 1 + Волне 1.1 (`29` операций на `21` пути — готово на `dev/backend`) + расширения Волны 2 до `19.12`:
- **Служебные и Auth *(Stage 1 + S2/S3 hardening Волна 1.1)*:**
  - `GET /api/v1/health` → `{"status": "ok", "llm_provider": "...", "db": "ok"}`
  - `POST /api/v1/auth/register` (`{name, email, password >= 8, invite_code?}`), `POST /api/v1/auth/login`, `GET /api/v1/auth/me`
- **Проекты, Участники `5–7` чел. *(Волна 1.1 — готово)*, Рабочее пространство `320:3` *(Волна 1.1 — готово)*, Онбординг и Обзор:**
  - `GET /api/v1/projects` (возвращает все проекты, где текущий пользователь — член `project_members`), `POST /api/v1/projects` (атомарно добавляет `owner` в `project_members`), `GET /api/v1/projects/{project_id}`, `PATCH /api/v1/projects/{project_id}` (`ConfigDict(extra="forbid")` — лишние поля вроде `name` отклоняются с `422 VALIDATION_ERROR`)
  - *(Волна 1.1 — готово)* `GET/POST /api/v1/projects/{project_id}/members`, `DELETE /api/v1/projects/{project_id}/members/{user_id}` (владелец добавляет зарегистрированного участника по точному email без публичного каталога пользователей; лимит `<= 7`, включая владельца → `409 PROJECT_MEMBER_LIMIT_EXCEEDED`; удаление атомарно удаляет `project_workspace`)
  - *(Волна 1.1 — готово)* `GET/PUT /api/v1/projects/{project_id}/workspace` (`320:3` для пары `project_id + user_id` с `revision` → `409 WORKSPACE_VERSION_CONFLICT` и монотонными флагами тренера) и `GET/PUT /api/v1/users/me/preferences` (монотонные флаги автооткрытия теории на аккаунт)
  - `PUT /api/v1/projects/{project_id}/onboarding` (устанавливает `onboarding_completed = true`; `experience_level <= 1000`)
  - `GET /api/v1/projects/{project_id}/overview` — в Stage 1 считает прогресс по `ikr`, `research_plan`, `smarter`, а **`10.12` (Волна 2)** вычисляет реальный прогресс всех **7 модулей маршрута** (`ikr`, `research_plan` | `smarter`, `canvas`, `story_map` | `backlog`, `sprint`); при `needs_idea_help == true` рекомендованный шаг → «Разобрать идею»
- **Артефакты (`ikr`, `research_plan`, `smarter` в Stage 1 + `canvas`, `story_map`, `research_analysis` в Волне 2 `10.12`):**
  - `GET /api/v1/projects/{project_id}/artifacts/{module}`
  - `PUT /api/v1/projects/{project_id}/artifacts/{module}` (создаёт очередную запись в `artifact_versions`, `source="manual"`, проверка `expected_version` → `409 ARTIFACT_VERSION_CONFLICT`)
- **Материалы и проведение исследований *(Stage 1 + пагинация Волна 1.1 → расширение Волна 2 `10.12`)*:**
  - `GET/POST /api/v1/projects/{project_id}/materials` (`M01`/`R02` — готово в Stage 1; опциональные `?limit=&offset=` добавлены в Волне 1.1) + *(Волна 2 `10.12`)* `PATCH /api/v1/projects/{project_id}/materials/{material_id}` (планирование и фиксация сессии исследования: `status: planned|conducted`, `conducted_at`, `plan_action_ref`, `created_by`)
- **Бэклог продукта (`backlog_items` — Волна 2 `11.12`), Спринты (`sprints` — Волна 2 `11.12`) и Встречи `Daily/Demo/Retro` (`team_reviews` — Волна 2 `11.12`):**
  - `GET/POST/PATCH/DELETE /api/v1/projects/{project_id}/backlog` (поиск `q`, фильтры `type`/`priority`/`status`, `assignee_user_id`, `executor: "human"|"agent"`, `executor_reason`, `version`), `POST /api/v1/projects/{project_id}/backlog/reorder` (атомарная перестановка по `item_id`, `after_item_id`, `backlog_version`) и детерминированный `POST /api/v1/projects/{project_id}/backlog/{item_id}/agent-brief`
  - `GET/POST/GET{sprint_id}/PATCH /api/v1/projects/{project_id}/sprints`, `PUT /api/v1/projects/{project_id}/sprints/{sprint_id}/items`, `POST .../start`, `POST .../complete` (численная доступность команды по участникам + резерв + опц. `notes`; серверный расчёт суммы оценок, явная индикация задач без оценки, повторная проверка при `start` → `409 SPRINT_CAPACITY_EXCEEDED`, макс. 1 активный спринт → `409 ACTIVE_SPRINT_EXISTS`)
  - `GET/POST/PATCH /api/v1/projects/{project_id}/team-reviews` (`kind: daily|demo|retro`, привязка к `sprint_id`, дата, автор, `version`, `data`) *(финальный `contracts/openapi.json` по всем модулям публикуется `11.12` — Backend API Freeze)*
- **Диалоги ИИ-тренера и Черновики (`320:3` + multi-target HITL):**
  - `GET /api/v1/projects/{project_id}/dialogs` (сортировка `last_activity_at DESC, id DESC` — готово в Волне 1.1), `GET /api/v1/projects/{project_id}/dialogs/{dialog_id}` (включая `author_user_id`, `author_name`, `target_id` и опциональный `?limit=` — готово в Волне 1.1), плюс сохранённые для совместимости `POST /dialogs` и `GET /modules/{module}/dialog` (read-first)
  - *(Волна 1.1 — готово)* `POST /api/v1/projects/{project_id}/dialogs/first-message` — ленивое создание диалога по `320:3` §05: атомарно создаёт диалог с клиентским `dialog_id` (UUID) и принимает первый ход с `client_message_id` в одной транзакции `BEGIN IMMEDIATE` (поддерживает повтор принятого хода и возвращает `409 DIALOG_ALREADY_EXISTS` при другом первом сообщении)
  - `POST /api/v1/projects/{project_id}/dialogs/{dialog_id}/messages` — ход тренера `{content, mode, active_field?, target_id?, material_ids?, client_message_id}` (контекст принадлежит ходу — переключение инструментов меняет `mode`/`active_field`/`target_id` в рамках одного диалога; Stage 1 / Волна 1.1 поддерживают `general`, `ikr`, `research_plan`, `smarter`, Волна 2 добавит оставшиеся 6 режимов):
    - **Правило retry по `(dialog_id, author_user_id, client_message_id)` *(Волна 1.1 — готово)*:** ответа ещё нет → регенерировать и привязать через `reply_to_id`; ответ уже есть → вернуть готовый ответ без вызова LLM; своя генерация сейчас идёт → `409 GENERATION_IN_PROGRESS`; чужой/новый ход в занятом диалоге → `429 LLM_BUSY` (`<= 1 running` на диалог).
  - `POST /api/v1/projects/{project_id}/drafts/{draft_id}/apply` — атомарный HITL (`BEGIN IMMEDIATE`): проверяет членство, `base_revisions_json` и применяет пакет к `target_kind` (`artifact | backlog | sprint | team_review`); **вызов без тела и `{}` полностью сохраняют совместимость Stage 1**, опциональное `rationale` добавляется в Волне 2 при первом успешном `apply`.
  - `POST /api/v1/projects/{project_id}/drafts/{draft_id}/dismiss`

**Действительно вне контура `19.12` (Post-MVP):**
`GET .../versions`, `POST .../restore`, `PATCH /artifacts/{module}`, `DELETE /projects/{id}`, `DELETE /dialogs/{id}`, `GET /theory/{module}` (статика на frontend), загрузка бинарных файлов, полнотекстовый/векторный `search_materials` (FTS5/pgvector), отдельные таблицы `agent_steps`/`ai_call_logs`, междиалоговая `project_memory`, потоковый `SSE`, заголовок `Idempotency-Key`, отдельный внечатовый SMARTER-критик и автоматический запуск внешних кодинг-агентов из UI.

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
3. **`POST /api/v1/projects/{project_id}/drafts/{draft_id}/apply`** (поддерживает вызов **без тела**; в Волне 2 опционально `{rationale?}`, пустое тело и `{}` сохраняют прежнее поведение): возвращает `{"draft_status": "applied", "target": {"kind": "artifact", "id": "..."}, "artifact_version": 2, "updated_data": {...}}`. Ошибки: `409 DRAFT_STALE`, `409 DRAFT_DISMISSED`. После `apply` React обновляет локальное состояние артефакта и `version`.
4. **`PUT /api/v1/projects/{project_id}/artifacts/{module}`** (`GET` и `PUT` возвращают единый DTO `{id, module_type, status, version, data}`; для пустого артефакта `version: 0`):
   - Запрос: `{"expected_version": 2, "data": {...}}` (`expected_version` обязателен, конфликт версий → `409 ARTIFACT_VERSION_CONFLICT`).

**Единые коды ошибок (`{"error": {"code", "message", "details"}}`):**
`AUTH_INVALID_CREDENTIALS` (`401`), `AUTH_TOKEN_EXPIRED` (`401`), `AUTH_BUSY` (`429` + `Retry-After`), `AUTH_RATE_LIMITED` (`429` + `Retry-After`), `RATE_LIMITED` (`429` + `Retry-After`), `REGISTRATION_INVITE_REQUIRED` (`403`), `REGISTRATION_DOMAIN_NOT_ALLOWED` (`403`), `EMAIL_ALREADY_EXISTS` (`409`), `FORBIDDEN` (`403`), `NOT_FOUND` (`404`), `METHOD_NOT_ALLOWED` (`405`), `PAYLOAD_TOO_LARGE` (`413`), `VALIDATION_ERROR` (`422`), `PROJECT_MEMBER_LIMIT_EXCEEDED` (`409`), `OWNER_CANNOT_LEAVE` (`409`), `QUOTA_EXCEEDED` (`409`), `WORKSPACE_VERSION_CONFLICT` (`409`), `DIALOG_ALREADY_EXISTS` (`409`), `GENERATION_IN_PROGRESS` (`409`), `CLIENT_MESSAGE_ID_CONFLICT` (`409`), `DRAFT_STALE` (`409`), `DRAFT_DISMISSED` (`409`), `ARTIFACT_VERSION_CONFLICT` (`409`), `SPRINT_CAPACITY_EXCEEDED` (`409`), `ACTIVE_SPRINT_EXISTS` (`409`), `LLM_BUSY` (`429` + `Retry-After`), `LLM_BUDGET_EXCEEDED` (`429` + `Retry-After`), `LLM_REFUSED` (`422`), `SOURCE_NOT_IN_PROJECT` (`400`), `LLM_TIMEOUT` (`504`), `LLM_PROVIDER_ERROR` (`502`), `LLM_INVALID_JSON` (`502`), `INTERNAL_ERROR` (`500`); внутренний `agent_runs.error_code` при отмене запроса — `LLM_CANCELLED`. *(Общий OpenAPI-декларатор `COMMON_ERROR_RESPONSES` привязан ко всем маршрутам; точные схемы Волны 1.1 и Stage 1 экспортированы в `contracts/openapi.json`.)*

### 6.1. Стыковка Vite SPA (`dev/frontend` — середина–конец Волны 2: `11–13.12` после готовности backend API)

В `main` (`7b7e61f`) уже есть экраны регистрации, входа, создания проекта, 3-шагового онбординга, split-панелей, обзора проекта, ИИ-тренера с историей, теории, ИКР, плана исследования и SMARTER на `localStorage`-моках. По плану владельца (`6–11.12` — **чисто разработка backend API**, привязка к frontend — **середина–конец Волны 2 `11–13.12`** до заморозки `13.12`):
- до **`11.12`** `backend` работает автономно и завершает все миграции, живого агента и предметные эндпоинты с публикацией промежуточного `contracts/openapi.json` (`7.12`) и финальной заморозкой API (`11.12`), а `dev/frontend` довёрстывает недостающие экраны и состояние `320:3` на зафиксированных схемах;
- единым концентрированным окном **`11.12 (вечер) – 13.12`** Vite SPA подключается к готовому и проверенному `/api/v1` (риск сжатого окна закрывается обратной совместимостью `/api/v1`, ранним экспортом `openapi.json` и запретом тихого фолбэка в `localStorage`):
- **Auth, проект и участники (`5–7` чел.):** экран «Вход» (`288:2`) → `POST /auth/login`; передача `password` в `/auth/register`, сохранение JWT и бутстрап `GET /auth/me` + `GET /projects`, выход на вход при `401`; маппинг `name ↔ title` (возврат «Назад» → `PATCH /projects/{id}` без лишних полей); онбординг `PUT /onboarding` (`experience_level <= 1000`); UI управления участниками (`GET/POST/DELETE /projects/{id}/members`, макс. 7 по точному email).
- **Рабочее пространство `320:3` и конфликты 5–7 редакторов:** миграция `workspaceStorage.ts` (сейчас привязан только к email) на `GET/PUT /projects/{id}/workspace` и `GET/PUT /users/me/preferences` (монотонные флаги автооткрытия теории и тренера; `revision` против затирания соседней вкладки); отображение `author_user_id` в общих диалогах; сохранение локального ввода при любом `409 *_VERSION_CONFLICT` с предложением перечитать данные.
- **Обзор, артефакты и новые модули (`Canvas`, `USM`, `Материалы/Анализ`, `Бэклог`, `Спринты`, `Встречи`):** маппинг ключей UI `research | stories | sprints` ↔ API `research_plan | story_map | sprint`; маппинг ИКР и SMARTER (`criteria.timeBound` ↔ `time_bound`); `Canvas` (`92:422`) списками `{id,text}`; канон `USM` (`92:632`, `294:684` исключён); инициализация по `version: 0` без авто-`PUT`, обновление ревизий после `apply`.
- **ИИ-тренер, `first-message` и сеть:** открытие нового диалога на первом сообщении через `POST /projects/{id}/dialogs/first-message`, переключение инструмента меняет `mode`/`active_field`/`target_id` в том же активном диалоге (`320:3` §04), текстовые материалы через `GET/POST/PATCH /materials` (бинарные файлы — Post-MVP), применение черновика через `POST /drafts/{id}/apply` (без тела или опц. `{rationale}`), `vite.config.ts` dev-proxy `/api → http://127.0.0.1:8000`, таймаут клиента `>= 75 с`, сохранение отправленного payload + `client_message_id` для повторов и чёткое разделение `409 GENERATION_IN_PROGRESS` (polling `GET /dialogs/{id}` каждые `2 с`) vs `429 LLM_BUSY` (`Retry-After`).

---

## 7. Ключевые механизмы под капотом и деплой на VPS

1. **Пайплайн ИИ-хода и `AgentRunner` (`app/agent/` + `app/llm/gigachat.py`):**
   - **Без `LangChain` и `gigachat` SDK на этапе PERS:** прямой `httpx.AsyncClient(0.29.0)` на `https://api.giga.chat/v1`; `TokenManager` на `:9443/api/v2/oauth` с защитной нормализацией `expires_at` (`13` цифр в мс подтверждены), обновлением за 90 с под `asyncio.Lock` и штатным `401` refresh (`is_auth_call=1`, не тратит 3 логических шага, но входит в `60 с` дедлайн).
   - `ssl.create_default_context(cafile=...)` с цепочкой Минцифры (`Root` + `Sub CA`, подтверждено без `verify=False` на Python 3.14.7); `verify=False` запрещён в `prod`.
   - Блокировки, конкурентность, команды `5–7` человек и отмена: проверка готового ответа по `(dialog_id, author_user_id, client_message_id)` **до** очереди в LLM; в общем диалоге допускается не более `1` активного `running` хода (повтор своего → `409 GENERATION_IN_PROGRESS`, конкурирующий ход сокомандника → `429 LLM_BUSY`); транзакция сохранения user-сообщения и сборки контекста закрывается **до** ожидания `Semaphore(1)`, который для PERS захватывается **на каждый отдельный модельный вызов** (`min(10 с, остаток)` → `429 LLM_BUSY`, каждый захват заново учитывает остаток `60 с`); после `asyncio.CancelledError` выдерживается **`GIGACHAT_CANCEL_COOLDOWN_SEC = 2.0`**; перед записью ответа проверяется, что участник ещё состоит в `project_members`.
   - **Декларативный `ToolRegistry` (`app/agent/tools.py`) и честный state-machine loop (`app/agent/runner.py`, ~350 строк):**
     - единый реестр `ToolSpec` задаёт имя, описание + `few_shot_examples` для GigaChat, Pydantic-схему аргументов, async-исполнитель и nonce-обёртку. В **Шаге 1.2** регистрируются `get_materials` и `get_artifact` (`ikr`/`research_plan`/`smarter`); в **Волне 2** добавляются `get_project_overview`, `list_backlog` и `get_sprint` **без правок `runner.py` и `gigachat.py`**;
     - цикл работает по бюджету (`max_model_requests = 3`, единый дедлайн `LLM_TURN_DEADLINE_S=60`, `retries=0` в транспорте, `Semaphore(1)` на каждый модельный вызов вне БД/валидации), не зашивая жёстко «строго 1 tool-call»: пока есть бюджет на инструменты и остаток времени `>= 20 с`, передаётся `function_call="auto"` + массив `functions` (`arguments` как `dict | str`), а ошибки валидации аргументов инструмента возвращаются модели как структурированный tool-error (без падения `502`);
     - на шаге синтеза передаются `functions_state_id` (строго на текущий ход), `role="function"` с JSON-объектом в строке и nonce-обёрткой, `function_call="none"` (с тем же `functions`), `X-Session-ID` и опционально `response_format: json_schema`;
     - локальный `validate_draft` сверяет `cited_source_ids`, нормализованную цитату `quote` (Unicode NFC + переносы/пробелы, **без** `ё`/`е` и нечёткого матчинга) строго по снимку материала в этом ходе, diff-гард, ID задач бэклога и ёмкость спринта; при провале `parser` или `validate_draft` и остатке `>= 20 с` в рамках `<= 3` запросов конкретный список нарушений передаётся на шаг repair;
     - фактические `model_requests_cnt`, `repair_triggered`, `injection_flagged`, `queue_wait_ms` честно пробрасываются в `AgentRun` (для `S1`-бюджета и трассировки `agent_steps` с Redaction).
2. **Атомарный multi-target `apply_draft`:**
   - `base_revisions_json` снимается строго **при сборке контекста**, а не при сохранении ответа модели (для `artifact`, `backlog_version`+`items`, `sprint`, `team_review`).
   - Повторная проверка членства `project_members`, захват `pending → applying`, проверка ревизий и целевой обработчик (`artifact` / `backlog` / `sprint` / `team_review` + опц. `rationale` без перезаписи при повторе) и сохранение `applied` выполняются в **одной транзакции (`BEGIN IMMEDIATE`)**. При `DRAFT_STALE` или `SPRINT_CAPACITY_EXCEEDED` откат полный.
   - Списки в `scope="field"` (вкл. блоки `canvas` и уровни `story_map`): модель возвращает **полный обновлённый список**, а `validate_draft` применяет **diff-гард** сохранения нетронутых элементов; `backlog upsert_items` обновляет строки строго по существующему `id` + ревизии (совпадение заголовка даёт предупреждение о дубле, не молчаливую перезапись).
3. **Архитектура деплоя на VPS к пилоту `14–18.12` (конфигурация `deploy/` и `.dockerignore` готова в `PR #63` строго для VPS):**
   - Реверс-прокси **Caddy** (`deploy/Caddyfile`, `deploy/Dockerfile.caddy`) отдаёт статический билд **React + TS + Vite** (`dist/`) и проксирует `/api/*` на backend с **одного origin** (`{$DREAMFORGE_DOMAIN::80}`, для VPS — `sslip.io` HTTPS). Таймаут прокси `>= 90s` (выше дедлайна `60 с`, клиент Vite `>= 75 с`).
   - Конфигурация к защите **19 декабря**: перед стартом приложения отдельным шагом выполняется остановка `backend`, уникальный UTC-бэкап SQLite и `alembic upgrade head && alembic check` с сохранёнными метаданными отката образа и БД (см. [`deploy/README.md`](../../deploy/README.md)); Docker `Python 3.12` (`deploy/Dockerfile.backend`, `deploy/docker-compose.yml` с `mem_limit`/`cpus`/`cap_drop: ALL`, `Caddyfile` с `CSP`, HTTPS-only `HSTS`, `Cache-Control: no-store` на `/api/*` и `request_body max_size 2MB`), `--workers 1` + `SQLite WAL` (`PRAGMA synchronous=NORMAL`, `hide_parameters=True`, `BEGIN IMMEDIATE`) + `GigaChat PERS` (План A: разнесённые слоты для `3` команд по `5–7` чел. после нагрузочных прогонов `3`, `7` и `15–21` аккаунтов до `9.12`; при перегрузке по гейту `9.12` — условный План B `Cloud.ru openai_compat` после полной регрессии адаптера и проверки лимитов ключа) + Argon2-семафор (`429 AUTH_BUSY`) + дневной UTC-бюджет по covering-индексам (`S1`, `429 LLM_BUDGET_EXCEEDED`) + опциональные `REGISTRATION_INVITE_CODE` / `REGISTRATION_ALLOWED_EMAIL_DOMAINS` (`403`) + bounded in-process per-IP `RateLimiter` (`429 RATE_LIMITED`) и login backoff (`429 AUTH_RATE_LIMITED`) + скрытие `/docs`/`/redoc`/`/openapi.json` и `create_all()` при `LLM_ENV=prod` + JSON-логи (`LOG_FORMAT=json`) с `SecretRedactingFilter` и санитизацией `SQLAlchemyError`.
   - **Резервный режим защиты:** обозначенный локальный стенд с тем же API и `LLM_PROVIDER=mock` (инструкция VPS-деплоя — в [`deploy/README.md`](../../deploy/README.md)). *(Секретные детали сервера в публичный Git не помещаются.)*

---

## 8. Сжатая дорожная карта до финальной защиты (`19.12.2026`) → Post-MVP

**Выполнено (05–06.12.2026 — Экватор и Волна 1, шаги 1.1, 1.3–1.4):**
- **Этап 0 (`PERS-spike`):** подтверждены на `Python 3.14.7 + httpx 0.29.0` + CA Минцифры OAuth `:9443`, `api.giga.chat/v1`, нативный `functions` + `json_schema`, кэш `X-Session-ID` (~94.5%), `GIGACHAT_CANCEL_COOLDOWN_SEC = 2.0` и дедлайн `60 с`.
- **Этап 1 (`Stage 1` «База»):** реализованы `21` HTTP-операция Stage 1 на `16` путях, `9` базовых таблиц SQLite WAL, `seed.py`, `MockLLMProvider`, `43` теста на момент Экватора (`54` `pytest` после `PR #63`), `2x Hurl smoke` и базовый UI-прототип в `frontend/`.
- **Волна 1 (`PR #62`, `703c8e5`) — GitHub Actions CI:** настроен `.github/workflows/ci.yml` (`backend` Python 3.12 + `frontend` Node 22.14, SHA-пины, без `paths`-фильтра) и `backend/requirements-dev.txt`.
- **Волна 1 (`PR #63`, `e44976d`) — VPS guardrails, Docker/Caddy и скрипт 3 аккаунтов:** реализованы Argon2-семафор (`429 AUTH_BUSY`), UTC-бюджет, allowlist/маскирование JSON-логов (`+11` TDD-тестов → `54 pytest`), `.dockerignore`, конфиги `deploy/` для VPS и `backend/scripts/load_test_3_accounts.py`.

### Волна 1 (`6–9 декабря`) — Чисто Backend + AI-контур (без привязки frontend)
- [x] **1.1. `6–7.12` (выполнено на `dev/backend`) — Alembic, команды `5–7` человек, `320:3` API, многопользовательские диалоги и Security Hardening `S1–S4` ч.1 (`P0–P2`):**
  - **Alembic (`alembic==1.20.1`):** подключены `alembic/`, `alembic.ini`, `env.py` (`PRAGMA foreign_keys=OFF` при SQLite `batch_alter_table` + `PRAGMA foreign_key_check`), ревизии `0001_stage1_baseline` и `0002_wave1_teams_workspace_dialogs` (`12` таблиц), `alembic check` в CI (`ci.yml`) и автотестах (`test_migrations.py` на пустой БД и копии Stage 1 + `EXPLAIN QUERY PLAN`);
  - **команды `5–7` человек и `320:3` API:** добавлены `project_members` (`<= 7` атомарно в `BEGIN IMMEDIATE`, backfill из `projects.owner_id`, `GET/POST/DELETE /projects/{id}/members` с удалением `ProjectWorkspace`, перевод всех маршрутов на `get_accessible_project`), `project_workspace` (`GET/PUT /projects/{id}/workspace` с `revision`, лимитом `<= 10` вкладок / `MAX_SEEN_TOOLS = 32` и монотонным `trainer_seen_tools`) и `user_preferences` (`GET/PUT /users/me/preferences`);
  - **общие диалоги проекта:** декомпозирован `trainer.py` → `dialog.py` / `draft.py` / `trainer.py` с `track_shielded`, добавлены `dialogs.last_activity_at` (`ORDER BY last_activity_at DESC, id DESC`), `messages.author_user_id` (`ON DELETE RESTRICT`, backfill из `projects.owner_id`), ключ `(dialog_id, author_user_id, client_message_id)` + `<= 1 running` на `dialog_id` (`409 GENERATION_IN_PROGRESS` vs `429 LLM_BUSY`), `POST /projects/{id}/dialogs/first-message` (включая повтор принятого первого хода и `409 DIALOG_ALREADY_EXISTS`), read-first в `GET /modules/{module}/dialog`, `?limit=`/`?offset=` и проверка отзыва членства в Фазе 2 (`404`);
  - **Security Hardening `S1–S4` ч.1 + `P0–P2` и отчётность:** `S1` (учёт `failed` с `model_requests_cnt > 0` и `reap_stale_runs` по covering-индексам `ix_agent_runs_budget_global`/`user`), `S2/S3` (UTF-8 `hmac.compare_digest` на `REGISTRATION_INVITE_CODE`, `REGISTRATION_ALLOWED_EMAIL_DOMAINS`, pre-check email до Argon2, ограниченный `RateLimiter` + login backoff, async dummy hash), `S4` ч.1 (`max_length` на `AIEnvelope`/`DraftPayload`/`EvidenceQuote`/`active_field`/`material_ids` и бюджет символов в `_load_project_materials`), `Storage DoS` (рекурсивный лимит узлов + `65_536`B в `schemas/artifact.py`, квоты проектов/материалов/диалогов), `PRAGMA synchronous=NORMAL`, `hide_parameters=True`, отключение `/docs`/`/redoc`/`/openapi.json` и `create_all()` при `LLM_ENV=prod`, безопасный `SecretRedactingFilter` для `uvicorn.access`/`uvicorn*`/`httpx`/`httpcore*`, `Caddyfile` CSP/HSTS/no-store/2MB, безопасный runbook/откат в `deploy/README.md`, обновлённый `load_test_3_accounts.py` (`--shared-project`), промежуточный [`contracts/openapi.json`](../../contracts/openapi.json) (`29` операций), `72 passed` pytest + `ruff` + `mypy --strict` + `smoke.hurl` (`10/10`) + `alembic check` + `check-scope.ps1`; *(неблокирующая синхронизация с `design`/`ai`/`analytics`: 3 компактных UX-потока, уточнение флага `seen = false` при лимите 10 вкладок `320:50` и позиции уже открытого тренера, 10 промптов `v2.1`)*.
- [ ] **1.2. `8–9.12` — Живой `AgentRunner` + `GigaChat PERS` + `S4` ч.2 + API/VPS-приёмка (без UI) + гейт `9.12`:**
  - подключить тонкий Agent Harness (`app/agent/{runner,tools,events}.py` + `app/llm/{gigachat,gateway,prompts}.py`, `httpx==0.29.0`, OAuth `:9443`, CA Минцифры, `Semaphore(1)` на каждый модельный вызов вне БД/валидации с проверкой остатка `60 с`, `GIGACHAT_CANCEL_COOLDOWN_SEC = 2.0`, `max_model_requests = 3`): декларативный `ToolRegistry` (`ToolSpec` + `few_shot_examples` + Pydantic-схема + nonce-обёртка для `get_materials` и `get_artifact` по `ikr`/`research_plan`/`smarter`), честный state-machine loop в `runner.py` (~350 строк: `function_call="auto"` при бюджете и остатке `>= 20 с`, структурированный tool-error при невалидных аргументах без `502`, синтез `"none"` + опц. `json_schema`, repair со списком нарушений `parser`/`validate_draft`, проброс `model_requests_cnt`, `repair_triggered`, `injection_flagged`, `queue_wait_ms` в `AgentRun`), `S4` ч.2 (per-turn random nonce, `max_tokens`, нормализованная slice-проверка цитат), `test_gigachat_oauth.py`; перенести runtime-промпты `v2.1` (`teach`) из `ai/prompts/` в `backend/data/prompts/`;
  - **запускаемый CLI eval-harness (`backend/scripts/run_evals.py`) и приёмка командного среза на VPS чисто по API (`Hurl`, `pytest`, `curl`, нагрузочные скрипты — без frontend; при `LLM_ENV=prod` Swagger `/docs` скрыт, локально в `dev`):** в Шаге 1.2 прогнать через `run_evals.py` срез `E01, E02, E04, E08` + сравнение моделей (к `13.12` раннер покрывает все `E01–E12` с табличным отчётом `pass/fail`, вызванные tools, `repair_triggered`, `precached_prompt_tokens`, latency), а также проверить 2 аккаунта в одном проекте: конфликт версий (`409`), разный персональный `workspace` (`320:3`), `first-message`, смена `mode` в одном диалоге, живой HITL с проверенной цитатой и отзыв членства mid-turn (`404`);
  - сравнительный замер **`GigaChat-2-Pro` vs `Ultra`/`Max`** (в т.ч. через `run_evals.py`) + нагрузочные прогоны `3` (smoke), `7` (1 команда) и `15–21` (стресс) аккаунтов на VPS; **Go/No-Go гейт `9.12`**: выбор модели и подтверждение провайдера пилота (**План A `PERS`** или условный **План B `Cloud.ru`** строго после полной регрессии адаптера и подтверждения лимитов ключа).
- [x] **1.3–1.4. Выполнены (`PR #62`, `PR #63`):** GitHub Actions CI, VPS guardrails, конфиги `deploy/` для VPS и базовый `load_test_3_accounts.py`.

### Волна 2 (`10–13 декабря`, полная заморозка `13.12`) — Полный Backend API (`10–11.12`) → Привязка Frontend (`11–13.12`)
- [ ] **2.1. `10.12` (чисто Backend) — Артефакты, проведение/анализ исследований и обзор 7 модулей:**
  - **`Lean Canvas` (`92:422`, треб. 4):** 9 списочных блоков `{id, text}`, diff-гард и режим `canvas`;
  - **`User Story Map` (`92:632`, треб. 6; `294:684` исключён):** `roles -> goals -> tasks`, режим `story_map`;
  - **`Материалы и research_analysis` (треб. 5):** миграция и `PATCH /materials/{id}` (`status: planned|conducted`, `conducted_at`, `plan_action_ref`, `created_by`), `artifacts (research_analysis)`, режим `research_analysis` с проверяемыми цитатами;
  - **`Обзор и инструменты агента`:** расчёт всех 7 модулей в `GET /projects/{id}/overview`, `get_project_overview()`, расширение `get_artifact` на 6 модулей; тесты `pytest` + `Hurl`.
- [ ] **2.2. `11.12` (чисто Backend → Backend API Freeze) — Бэклог, Спринты, Встречи, multi-target HITL и заморозка контракта:**
  - **`Бэклог продукта` (`92:842`, треб. 7):** `backlog_items` (`story|task|bug|improvement`), CRUD, поиск/фильтры (`q/type/priority/status`), атомарный `/reorder`, `executor: human|agent`, `AgentBrief`, `list_backlog()`, AI `upsert_items` строго по `id`+ревизии с `duplicate_warnings`;
  - **`Спринты` (`92:1052`, треб. 8):** `sprints` + `sprint_items`, численная доступность + резерв + опц. `notes`, детерминированная проверка ёмкости при `apply` и `/start`, `/complete`, `get_sprint()`, режим `sprint`;
  - **`Daily/Demo/Retro` (треб. 9) и multi-target HITL:** `team_reviews` + `GET/POST/PATCH /team-reviews` + режим `team_review`; расширение `ai_drafts` (`target_kind`, `target_id`, композитный `base_revisions_json`) + опциональное `rationale` при `apply` (без поломки пустого тела);
  - **Backend API Freeze (`11.12`):** финальный экспорт `contracts/openapi.json` (`docs(contracts): ...`), мердж `dev/backend → main` с `alembic upgrade head` тестами на пустой БД и копии Stage 1, API/LLM-прогон `E01–E12` и всех сенсоров.
- [ ] **2.3. `11.12 (вечер) – 13.12` (середина → конец Волны 2) — Привязка Vite SPA (`dev/frontend`) к полному `/api/v1` + E2E на VPS:**
  - подключение всех 17 фреймов `0:1`, 6 разделов `320:3` и 3 компактных потоков в `frontend` к замороженному `/api/v1` (строго без тихого фолбэка в `localStorage`); точечный багфикс стыковки со стороны `backend`;
  - закрытие браузерных `E11`/`E12` и единый итоговый прогон **`E01–E12`** по всем 10 режимам (с фиксацией наблюдаемого счёта и протокола 3 метрик).
- **Go/No-Go Гейт на `13.12` (заморозка перед пилотом, незакрытый обязательный сценарий = блокер выпуска):**
  1. Пройдена матрица **10 требований кейса × сценарии**, **17 фреймов `0:1`** и **6 разделов `320:3`** в браузере через живой VPS (включая `F5`, смену проектов и восстановление разного workspace у 2 участников).
  2. Подтверждены миграция Alembic на пустой БД и копии Stage 1, обратная совместимость прежних вызовов `/api/v1`, членство `5–7` аккаунтов и негативные проверки `404`/`409`/`429`/`DRAFT_STALE`.
  3. Живой выбранный провайдер (PERS или утверждённый `9.12` Cloud.ru) выдаёт применимые черновики с проверенной цитатой по снимку и проходит `E01–E12`.
  4. Набраны минимум **`3` команды по `5–7` человек** (`15–21` участников), согласованы слоты (или План B) и утверждён протокол замера 3 метрик кейса.

### Волна 3 (`14–18 декабря`) → Защита (`19 декабря`)
- Провести **3 пилотные сессии команд по `5–7` человек** на маркированной сборке (разнесённые слоты для PERS или подтверждённый План B), фиксировать версию сборки/промпта/модели, собирать числитель/знаменатель 3 метрик кейса (`>= 80%`) и отдельно учитывать отказы/таймауты; при фиксе блокеров перепрогонять затронутый сценарий.
- **`18.12`:** полная репетиция защиты и проверка восстановления SQLite-бэкапа на VPS.
- **`19.12`:** демонстрация полного сквозного маршрута от поиска идеи и исследования до спринта и Retro, работы нескольких аккаунтов и восстановления workspace (локальный `mock` только как явно обозначенный резерв).

### Post-MVP (развитие после `19 декабря`)
1. Полнотекстовый/векторный поиск материалов (`FTS5` / `pgvector`, инструмент `search_materials`) и загрузка бинарных файлов.
2. Отдельные таблицы трассировки (`agent_steps`, `ai_call_logs`), междиалоговая память решений и отклонённых черновиков (`project_memory`), полный UI истории/отката версий (`GET .../versions`, `POST .../restore`) и независимый внечатовый SMARTER-критик.
3. Масштабирование и стриминг: гибридный потоковый **`SSE`** (`AgentStreamEvent` с `Last-Event-ID`), миграция SQLite → **PostgreSQL + `asyncpg` + `pgvector`**, `--workers > 1` с DB-level locks и возможный автозапуск внешних ИИ-агентов (если потребуется за рамками назначения `AgentBrief`).
