# DreamForge

[![Этап](https://img.shields.io/badge/%D0%AD%D1%82%D0%B0%D0%BF-%D0%AD%D0%BA%D0%B2%D0%B0%D1%82%D0%BE%D1%80_05.12.2026-2563EB?style=flat-square)](#статус-реализации-экватор-05122026-и-финал)
[![Backend](https://img.shields.io/badge/Backend-Python_3.12%2B_%7C_FastAPI-009688?style=flat-square)](backend/README.md)
[![Frontend](https://img.shields.io/badge/Frontend-React_19_%7C_TypeScript_%7C_Vite-3178C6?style=flat-square)](frontend/README.md)
[![LLM](https://img.shields.io/badge/LLM-GigaChat_PERS_%E2%86%92_Cloud.ru-6366F1?style=flat-square)](contracts/backend-ai.md)

> [!NOTE]
> Витрина продукта **DreamForge** к демонстрации этапа «Экватор». Руководство для команды по работе с репозиторием перенесено в [CONTRIBUTING.md](CONTRIBUTING.md), а регламент для ИИ-агентов вынесен в сноску внизу и [AGENTS.md](AGENTS.md).

**DreamForge** — AI-native PDLC-тренер и рабочее пространство для студенческих продуктовых команд (**проект УНЦ ИИ 5, УрФУ, ИРИТ-РТФ**). Сервис проводит команду от поиска идеи и исследования потребностей до целей **SMARTER**, **Lean Canvas**, **User Story Map**, бэклога продукта и планирования спринта.

Ключевой принцип — **ИИ как наставник + Human-in-the-Loop (HITL)**: агент не пишет «готовый отчёт вместо студента», а задаёт наводящие вопросы, опирается на загруженные материалы проекта и предлагает структурированные черновики правок с подтверждением кнопкой **«✓ Применить»** и проверкой актуальности версии (`409 DRAFT_STALE`).

---

## Возможности и маршрут PDLC

| Этап | Модули и инструменты | Назначение в продукте |
|---|---|---|
| **Старт и навигация** | Регистрация · Создание проекта · Онбординг (3 шага) · Обзор проекта | Сбор контекста (*Идея → Команда → Опыт*), «Рекомендованный шаг» и сводка по трём фазам *(в Stage 1 прогресс считается для ИКР, Плана исследования и SMARTER; модули разработки — с Sprint 1–2)* |
| **Фаза 1. Исследование** | ИКР · План исследования (6 разделов) | Формулировка идеального конечного результата (3 уровня + воронка) и проверяемых гипотез аудитории |
| **Фаза 2. Проектирование** | SMARTER (7 критериев) · Lean Canvas (9 блоков) · User Story Map | Декомпозиция целей, бизнес-модели и пользовательских сценариев первой версии продукта |
| **Фаза 3. Разработка** | Бэклог продукта · Планирование спринта | Переход от сценариев к оценённым задачам (`SP`/часы), цели спринта, ёмкости команды и Definition of Done |
| **Сквозные инструменты** | ИИ-тренер · Материалы проекта (`M01`/`R01`) | Split-панели с перетаскиваемыми вкладками, история диалогов, наблюдаемые шаги агента (`agent_steps`) и цитирование источников |

---

## Архитектура и технологический стек

```mermaid
flowchart LR
    UI["React 19 + TypeScript (Vite SPA, dev/frontend)"] -->|"План Sprint 1: REST JSON + JWT (/api/v1)"| API["FastAPI REST API (main)"]
    API --> DB[("SQLite WAL → PostgreSQL + pgvector")]
    API --> LLM["LLMProvider: Mock (Stage 1) → GigaChat PERS (Sprint 1) → Cloud.ru (Финал)"]
```

| Слой | Выбранный стек и ключевые решения | Обоснование / контракт |
|---|---|---|
| **Backend (`main`)** | `Python 3.12+` *(локально проверено на `3.14.7`)*, `FastAPI 0.165+`, `Pydantic v2`, `SQLAlchemy 2.x (async)`, `aiosqlite` (WAL + `BEGIN IMMEDIATE`), `pwdlib[argon2]`, `PyJWT` (`HS256`) | [ADR 0002](docs/decisions/0002-backend-stack.md) · [Архитектура](backend/docs/backend-architecture-and-plan.md) |
| **Frontend (`dev/frontend`)** | `React 19`, `TypeScript 5.9` (`strict`), `Vite 7`, `@fontsource/inter`, многовкладочное рабочее пространство со split-панелями и drag-and-drop *(пока на моках `localStorage`)* | [contracts/openapi.json](contracts/openapi.json) · [frontend/README.md](frontend/README.md) |
| **ИИ-контур** | В Stage 1 активен `MockLLMProvider`. По предложенному **ADR 0005** к Sprint 1 подключается протокол **JSON-first** + агентный цикл `AgentRunner` на прямом `httpx` без `LangChain` (`max_model_requests = 3`, бюджет `60 с`, ленивый каталог `available_materials`, nonce-разделители, Redaction для `agent_steps`); шлюз `Mock → Sber GigaChat PERS → Cloud.ru Evolution` *(ранняя схема на LangChain в `dev/docs` выравнивается в Sprint 1)* | [ADR 0005](docs/decisions/0005-llm-json-contract-and-providers.md) · [contracts/backend-ai.md](contracts/backend-ai.md) |
| **Качество и CI** | `ruff` (`check` + `format`), `mypy --strict`, `pytest` + `pytest-asyncio`, `Hurl` live smoke, GitHub Actions (`scope-guard`, `pr-labeler`) | [backend/pyproject.toml](backend/pyproject.toml) · [scripts/check-scope.sh](scripts/check-scope.sh) |

---

## Статус реализации: Экватор (`05.12.2026`) и Финал

### Выполнено к Экватору (`05.12.2026`)

| Направление | Текущий статус | Подтверждённые результаты |
|---|---|---|
| **Дизайн (Figma)** | Готово для показа | Спроектированы **14 основных экранов** (`1280×732`) и **4 hi-fi фрейма** (`1440×1024`) на сквозном учебном кейсе «Сканер подписок» |
| **Backend — Stage 1 («База», в `main`)** | Реализован и проверен | **9 таблиц БД** (`UTCDateTime`, идемпотентный `agent_runs`), **21 HTTP-операция на 16 путях `/api/v1`** (`health`, `auth`, `projects`, `onboarding`, `overview`, `materials`, артефакты `ikr`/`research_plan`/`smarter`, `dialogs`/`messages`, атомарные `drafts/apply` и `drafts/dismiss`), сценарный `MockLLMProvider`, сид «Сканер подписок», снимок [OpenAPI](contracts/openapi.json); пройдены `ruff`, `mypy --strict` (38 файлов), `pytest` (`35 passed`) и `Hurl` smoke (`10/10`) |
| **AI — Stage 0 (`PERS-spike`)** | Подтверждён на живом API | Пройдены **6 проб** против `https://api.giga.chat/v1` (TLS Минцифры, OAuth `:9443`, линейка `GigaChat-2/3`, нативный `functions` + `functions_state_id`, `json_schema strict=true`, кэширование `X-Session-ID`, `cooldown = 2.0 с`); согласован [contracts/backend-ai.md](contracts/backend-ai.md) |
| **Frontend (в ветке `dev/frontend`)** | Интерактивный прототип | Реализованы экраны **Регистрация**, **Создание проекта**, **Онбординг** (3 шага), **Рабочее пространство** (split-панели, перетаскивание вкладок), **Обзор проекта**, **ИИ-тренер** (4 стартовых промпта, чат, история диалогов), **ИКР** и **SMARTER** на клиентских `localStorage`-моках *(слияние в `main` и стыковка с `/api/v1` — Sprint 1)* |

### Отложено на финальный этап (`Sprint 1 → Sprint 3`)

| Этап | Что будет реализовано |
|---|---|
| **Sprint 1 — Интеграция и живой агент** | Влив `dev/frontend` в `main` и подключение SPA к REST API `/api/v1` + JWT; реализация `AgentRunner` + провайдера `GigaChat PERS` (`Semaphore(1)`, поиск `FTS5` по материалам, миграции `Alembic`); экраны **План исследования** и **Бэклог продукта**; канонические промпты `v2.1` и eval-набор `E01–E10` в `ai/`; оформление `ADR 0003` (Frontend) / `ADR 0004` (AI-модель) и утверждение `ADR 0005`; деплой на VPS с Caddy (`>= 90 с`) |
| **Sprint 2 — Полный цикл PDLC и SSE** | Экраны **Lean Canvas**, **User Story Map** и **Планирование спринта**; загрузка и экспорт **Материалов**; долгосрочная память проекта `project_memory`; история и откат версий артефактов; перевод ответа тренера на потоковый **SSE** (`AgentStreamEvent` с `Last-Event-ID`) |
| **Sprint 3 — Масштабирование к Финалу** | Миграция LLM-шлюза на **Cloud.ru Evolution Foundation Models** (`Semaphore(16)` + слепой A/B-eval по `E01–E10`); перевод БД на **PostgreSQL + `asyncpg` + `pgvector`**; многоворкерный режим и командные ритуалы (`Daily`, `Demo`, `Retro` — при подтверждении скоупа) |

---

## Структура репозитория

```text
DreamForge/
├── backend/              # FastAPI-приложение (Stage 1), схемы, сервисы, SQLite WAL, тесты pytest/Hurl
├── frontend/             # Документация роли на main; код React 19 + TS + Vite SPA — в ветке dev/frontend
├── contracts/            # OpenAPI 3.1 (openapi.json), контракт Backend ↔ AI и карта экранов
├── docs/
│   ├── decisions/        # Архитектурные решения (ADR 0002 принят, ADR 0005 предложен и др.)
│   ├── product/          # Продуктовые артефакты (аудитория, конкуренты, MVP)
│   └── management/       # Управление спринтами, рисками и встречами
├── ai/                   # Схемы, сравнение моделей, промпты и eval-наборы AI-тренера
├── design/               # Ссылки на макеты Figma, визуальный стиль и наброски
├── team/                 # Матрица ролей, правила зон (scopes.conf), план Sprint 0 и журналы статусов
└── scripts/              # Автоматизация настройки веток и локальных/CI-проверок (setup, team-sync, check-scope)
```

---

## Быстрый старт (локально)

### 1. Backend (Stage 1 на `mock`-адаптере, ветка `main`)

1. Создай `backend/.env` из [backend/.env.example](backend/.env.example): задай уникальный `JWT_SECRET` (минимум 32 байта UTF-8, без префиксов `change-me*`/`placeholder*`) и оставь `LLM_PROVIDER=mock`, `LLM_ENV=dev`.
2. Установи зависимости Python (`>= 3.12`) в виртуальное окружение `backend\.venv`:
   ```powershell
   python -m venv backend\.venv
   .\backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
   ```
3. Заполни БД демо-кейсом («Сканер подписок» + заметка `M01`) и запусти сервер в 1 воркер из папки `backend/`:
   ```powershell
   Push-Location backend
   .\.venv\Scripts\python.exe -m app.seed
   .\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000 --workers 1
   ```
4. Открой **Swagger UI**: `http://127.0.0.1:8000/docs` (демо-учётка: `demo@dreamforge.local` / `DemoPass123!`). Команды всех 6 проверок качества (`ruff`, `mypy`, `pytest`, `hurl`, `check-scope`) собраны в [backend/README.md](backend/README.md).

### 2. Frontend (интерактивный прототип, ветка `dev/frontend`)

```powershell
git switch dev/frontend
Push-Location frontend
npm ci
npm run dev
```

---

## Команда и ключевые артефакты

| Роль | Участник | Рабочая зона | Ключевые документы |
|---|---|---|---|
| **Backend** | Денис (@Gupkagrop) | [backend/](backend/README.md) | [Архитектура и план](backend/docs/backend-architecture-and-plan.md) · [OpenAPI](contracts/openapi.json) |
| **Frontend** | @adoroannegare, @shtukaturka228 | [frontend/](frontend/README.md) | [UI-карта](contracts/ui-sitemap.md) · [План frontend](frontend/docs/plan.md) |
| **AI-инженер** | @salkaroo | [ai/](ai/README.md) | [Контракт Backend ↔ AI](contracts/backend-ai.md) · [ADR 0005](docs/decisions/0005-llm-json-contract-and-providers.md) |
| **Дизайнер** | @shtukaturka228 | [design/](design/README.md) | [Ссылки Figma](design/figma-links.md) · [Стиль](design/style.md) |
| **Аналитик** | @kwistren | [docs/product/](docs/product/README.md) | [Границы MVP](docs/product/mvp-scope.md) · [ЦА](docs/product/target-audience.md) |
| **Тимлид** | @kirillku-02 | [docs/management/](docs/management/README.md) | [Miro-доска](https://miro.com/app/board/uXjVEHRi8WA=/) · [План спринта](docs/management/sprint-plan.md) |

Наставник команды: Кирилл (@geekiot-hub). Все ADR собраны в [docs/decisions/README.md](docs/decisions/README.md), политика работы с ключами и ПДн — в [SECURITY.md](SECURITY.md).

---

> [!NOTE]
> **Сноска для участников и ИИ-агентов**
> - **Для команды (процессы, работа без Git / с Git, ветки, PR и Miro):** [CONTRIBUTING.md](CONTRIBUTING.md) · [team/roles.md](team/roles.md)
> - **Для ИИ-агентов (`Antigravity`, `Codex`, `Claude Code`, `Cursor`):** стартуй с [AGENTS.md](AGENTS.md) (подключается также через [CLAUDE.md](CLAUDE.md) и [GEMINI.md](GEMINI.md)), проверяй границы зон в [team/scopes.conf](team/scopes.conf) и `AGENTS.md` внутри целевой папки роли. Перед коммитом обязательно запускай `.\scripts\check-scope.ps1` (или `bash scripts/check-scope.sh`).
