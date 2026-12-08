# DreamForge

![Backend](https://img.shields.io/badge/Backend-Python_3.12%2B_%7C_FastAPI-009688?style=flat-square)
![Frontend](https://img.shields.io/badge/Frontend-React_19_%7C_TypeScript_%7C_Vite-3178C6?style=flat-square)
![DB](https://img.shields.io/badge/DB-SQLite_WAL_%E2%86%92_PostgreSQL-4479A1?style=flat-square)
![LLM](https://img.shields.io/badge/LLM-GigaChat_%E2%86%92_Cloud.ru-6366F1?style=flat-square)

**DreamForge** — AI-native PDLC-тренер и рабочее пространство для студенческих продуктовых команд (**УНЦ ИИ 5, УрФУ, ИРИТ-РТФ**). Сервис ведёт команду от поиска идеи и исследования потребностей пользователей до целей **SMARTER**, **Lean Canvas**, **User Story Map**, бэклога продукта и планирования спринта.

Ключевой принцип — **ИИ как наставник + Human-in-the-Loop (HITL)**: агент не подменяет команду шаблонной генерацией, а задаёт наводящие вопросы, опирается на материалы проекта с цитированием источников и предлагает структурированные черновики с подтверждением кнопкой **«✓ Применить»** и проверкой актуальности версии.

---

## Возможности и маршрут PDLC

| Этап | Модули и инструменты | Назначение в продукте |
|---|---|---|
| **Старт и навигация** | Регистрация и вход · Создание проекта · Онбординг (3 шага) · Обзор проекта | Сбор контекста (*Идея → Команда → Опыт*), визуализация прогресса по трём фазам и расчёт «Рекомендованного шага» |
| **Исследование** | ИКР · План исследования (6 разделов) | Формулировка идеального конечного результата (3 уровня + воронка) и проверяемых гипотез аудитории |
| **Проектирование** | SMARTER (7 критериев) · Lean Canvas (9 блоков) · User Story Map | Декомпозиция целей, бизнес-модели и пользовательских сценариев первой версии продукта |
| **Разработка** | Бэклог продукта · Планирование спринта | Переход от сценариев к оценённым задачам (`SP`/часы), цели спринта, ёмкости команды и Definition of Done |
| **Сквозные инструменты** | ИИ-тренер · Материалы проекта | Разделяемые split-панели с перетаскиваемыми вкладками, история диалогов, шаги агента и цитирование материалов |

---

## Архитектура и технологический стек

```mermaid
flowchart LR
    UI["React 19 + TypeScript (Vite SPA)"] -->|"REST API (JSON + JWT)"| API["FastAPI Backend"]
    API --> DB[("SQLite WAL → PostgreSQL + pgvector")]
    API --> LLM["LLM Gateway (Mock / GigaChat / Cloud.ru)"]
```

| Слой | Технологии и решения |
|---|---|
| **Frontend** | `React 19`, `TypeScript 5.9` (`strict`), `Vite 7`, `@fontsource/inter`, многовкладочное рабочее пространство со split-панелями и drag-and-drop |
| **Backend** | `Python 3.12+`, `FastAPI`, `Pydantic v2`, `SQLAlchemy (async)`, `SQLite (WAL)` с масштабированием на `PostgreSQL + pgvector`, аутентификация `JWT` + `Argon2`, `OpenAPI 3.1` |
| **ИИ-контур** | Протокол `JSON-first`, агентный цикл с инструментами чтения проектных материалов, контролем версий черновиков (`HITL`) и единым шлюзом провайдеров (`Mock`, `Sber GigaChat`, `Cloud.ru Evolution Foundation Models`) |
| **Качество кода** | `ruff`, `mypy --strict`, `pytest`, `Hurl`, GitHub Actions |

---

## Реализовано и планы развития

### Реализовано сейчас

- **Дизайн в Figma:** `17` экранов на странице «К разработке» (`1280×732`, включая вход, регистрацию, онбординг, меню вкладок выбора инструмента, справочник «Теория» и все рабочие модули) и `4` ранних детализированных макета (`1440×1024`) на странице «Черновик».
- **Серверная часть (`FastAPI` + `SQLite WAL` + `Alembic` + `AgentRunner`):** `12` таблиц БД с миграциями **Alembic** (`0001`–`0002`), `29` HTTP-операций `/api/v1` (аутентификация, проекты, команды `5–7` человек `project_members`, серверное рабочее пространство `320:3` и предпочтения теории, онбординг, обзор, материалы, артефакты ИКР / План исследования / SMARTER, ленивое создание общих диалогов `first-message` и атомарное применение черновиков), тонкий **Agent Harness** (`AgentRunner`, `LLMGateway` с `Semaphore(1)` на модельный вызов и `cooldown=2.0s`, прямой `GigaChatProvider` + `TokenManager`, сценарный `MockLLMProvider`, CLI `run_evals.py`), защита `S1–S4` ч.1–2 (`per-turn nonce`, NFC slice-цитаты, рекурсивный Output Guard + Redaction, скрытие `/docs` и `create_all()` при `LLM_ENV=prod`, JSON-логи `LOG_FORMAT=json`), демо-сид и автотесты (`129` `pytest`, live `Hurl` smoke `10/10`, `ruff`, `mypy --strict`).
- **Инфраструктура, CI и деплой для VPS (`PR #62`, `PR #63` + Волна 1.1):** настроены GitHub Actions (`.github/workflows/ci.yml`: `ruff`, `mypy --strict`, `alembic check`, `pytest`, `frontend npm run build`), Docker + Caddy single-origin конфигурация с безопасным обновлением и откатом в `deploy/` и нагрузочный скрипт `backend/scripts/load_test_3_accounts.py` (включая `--shared-project`).
- **Интерактивный прототип веб-интерфейса:** экраны регистрации, создания проекта, 3-шагового онбординга, разделяемого рабочего пространства, обзора проекта, чата ИИ-тренера с историей, ИКР и SMARTER (на клиентских моках).
- **Интеграция с LLM:** на живом Sber GigaChat API подтверждены авторизация, нативный вызов инструментов, структурированный JSON и кэширование контекста.

### Запланировано к защите MVP (19 декабря)

- **Полное покрытие 10 требований кейса, 17 экранов Figma `0:1` и спецификации `320:3`:**
  - **Волна 1.2 (`8–9.12`):** код, тесты (`129`), конфиг `deploy/docker-compose.yml` (`LLM_PROVIDER=gigachat`, `GIGACHAT_MODEL=GigaChat-2-Pro`) и live `in-process` eval-срез (`GigaChat-2-Pro` `4/4 PASS` по `E01, E02, E04, E08`, `repair_triggered=False` против `3/4` у `GigaChat-3-Ultra`) влиты в `main` (`PR #68–#69`); VPS-приёмка `2` участников по API и `4` нагрузочных прогона `3 / 7 / 15–21` акк. (`evaluate_gate_912`) перенесены на конец Волны 2 (после Backend API Freeze `11.12`, перед пилотом);
  - **Волна 2 (`10–13.12`, Backend API Freeze `11.12` → привязка UI `11–13.12`):** предметные модули и режимы ИИ-тренера (`Lean Canvas` `92:422`, `User Story Map` `92:632`, проведение и синтез исследований `materials` + `research_analysis`, `Бэклог` `92:842` + `executor: human|agent` + `AgentBrief` + `upsert_items`, `Спринты` `92:1052` + расчёт ёмкости + план с ИИ-агентами и встречи `Daily / Demo / Retro`), последующая стыковка React + Vite SPA с замороженным `/api/v1` на VPS до заморозки **`13.12`** и апробация в **Волне 3 (`14–18.12`)** на `>= 3` командах по `5–7` человек (`>= 80%`).

### Развитие после 19 декабря (Post-MVP)

- Масштабирование БД, транспорта и поиска: миграция SQLite → **PostgreSQL + `asyncpg` + `pgvector`**, `--workers > 1` с DB-level locks, гибридный потоковый **`SSE`**, полнотекстовый/векторный поиск (`FTS5` / `search_materials`) и загрузка бинарных файлов.
- Расширенная наблюдаемость и память: отдельные таблицы трассировки (`agent_steps`, `ai_call_logs`), междиалоговая память решений и отклонённых черновиков (`project_memory`), полный UI истории/отката версий, независимый внечатовый SMARTER-критик и автоматическое исполнение задач внешними ИИ-агентами.

---

## Локальный запуск

### Backend

1. Создайте `backend/.env` на основе [backend/.env.example](backend/.env.example), задайте уникальный `JWT_SECRET` (минимум 32 байта UTF-8, без префиксов `change-me*`/`placeholder*`) и `LLM_PROVIDER=mock`, `LLM_ENV=dev`.
2. Установите зависимости и запустите сервер:
   ```powershell
   python -m venv backend\.venv
   .\backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
   Push-Location backend
   .\.venv\Scripts\python.exe -m app.seed
   .\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000 --workers 1
   ```
3. Swagger UI откроется на `http://127.0.0.1:8000/docs` (демо-вход: `demo@dreamforge.local` / `DemoPass123!`).

### Frontend

```powershell
cd frontend
npm ci
npm run dev
```

---

## Команда

| Роль | Участники |
|---|---|
| **Backend** | Денис (@Gupkagrop) |
| **Frontend** | @adoroannegare, @shtukaturka228 |
| **AI-инженер** | @salkaroo |
| **Дизайнер** | @shtukaturka228 |
| **Аналитик** | @kwistren |
| **Тимлид** | @kirillku-02 |
| **Наставник** | Кирилл (@geekiot-hub) |

---

> [!NOTE]
> - Для участников команды (процессы, ветки, работа с репозиторием): [CONTRIBUTING.md](CONTRIBUTING.md)
> - Для ИИ-агентов (регламент и границы зон): [AGENTS.md](AGENTS.md)
