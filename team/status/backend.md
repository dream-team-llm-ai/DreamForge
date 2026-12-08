# Журнал: Backend (dev/backend)

> [!NOTE]
> Журнал роли. Пишет только эта роль и только в этот файл. Новые записи добавляй в КОНЕЦ. Остальные роли читают его, чтобы знать, что изменилось.

<!--
Шаблон записи:
## ГГГГ-ММ-ДД — dev/backend — Agent: <имя> (оператор: @ник)
- Сделано:
- Изменены контракты/решения:
- Нужно от других: @роль — ...
- Дальше:
-->

## 2026-11-30 — dev/backend — Agent: antigravity (оператор: @denis)
- Сделано: ветка создана, Sprint 0 начат.
- Дальше: задачи из team/sprints/sprint-0.md.
## 2026-12-01 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: настроены организация, команды, защита веток, 18 Issues Sprint 0, доска Project, правила для работы с агентами и без них.
- Дальше: приступить к задачам backend из Sprint 0 (backend/docs/plan.md).

## 2026-12-01 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: упрощены некодовые роли (ai, design, analytics) и усилен scope-guard (запрет кода в некодовых ветках, секретов и файлов >10 МБ).
- Дальше: приступить к задачам backend из Sprint 0 (backend/docs/plan.md).

## 2026-12-01 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: ветки ai, design и analytics объединены в общую ветку dev/docs; обновлены scope-guard и team-sync.
- Дальше: приступить к задачам backend из Sprint 0 (backend/docs/plan.md).

## 2026-12-01 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: усилена безопасность репозитория и организации (SECURITY.md, Dependabot, Secret Scanning, Push Protection, SHA-pinning в Actions, расширенная проверка секретов в check-scope.sh).
- Дальше: приступить к задачам backend из Sprint 0 (backend/docs/plan.md).

## 2026-12-01 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: отполирован процесс DX/AX — добавлены скрипты setup/обёртки для Windows (.ps1), локальный хук pre-commit, проверка незакоммиченных файлов в check-scope.sh, правила для Copilot и Cursor, стартовые шаблоны Sprint 0 и заполнена доска Project.
- Дальше: приступить к задачам backend из Sprint 0 (#13–#17 в backend/docs/plan.md).

## 2026-12-01 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: упрощена рабочая зона dev/docs для некодовых ролей через sparse-checkout в setup.sh (с флагами --only-me / --full) и добавлены прямые веб-ссылки на папки в dev/docs.
- Дальше: Sprint 0 — задачи backend #13–#17 (backend/docs/plan.md).

## 2026-12-01 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: зафиксированы правила работы агентов с gh CLI и fallback без gh в AGENTS.md, README.md, CONTRIBUTING.md и team-sync.sh.
- Дальше: ждём ники команды для добавления в организацию и приступаем к задачам backend #13–#17.

## 2026-12-01 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: в team/roles.md зафиксировано, что ai, design и analytics по умолчанию имеют права write (push в dev/docs + Issues).
- Дальше: ждём ники команды для добавления в организацию и приступаем к задачам backend #13–#17.

## 2026-12-01 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: синхронизация после добавления роли teamlead (PR #26, команда GitHub, метки, поле в Project #1).
- Дальше: ждём ники команды для добавления в организацию и приступаем к задачам backend #13–#17.

## 2026-12-01 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: отправлены приглашения в организацию/команды для @adoroannegare (frontend), @shtukaturka228 (design), @kwistren (analytics); обновлены README.md и team/roles.md (PR #27).
- Дальше: ждём принятия приглашений и ники для ai и teamlead; задачи backend #13–#17.


## 2026-12-02 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: заполнен план backend в `backend/docs/plan.md` (#13, #14, #15, #16, #17), подготовлен ADR `docs/decisions/0002-backend-stack.md` (Python + FastAPI + Pydantic v2 + SQLAlchemy + SQLite WAL, JWT + SSE), оформлен черновик `contracts/backend-ai.md` (#17).
- Изменены контракты/решения: `docs/decisions/0002-backend-stack.md` (предложено), `contracts/backend-ai.md` (черновик).
- Нужно от других: @ai — согласовать `contracts/backend-ai.md` (#17); @frontend — учесть JWT (`Authorization: Bearer`) и чтение SSE через `fetch` + `ReadableStream` в `backend/docs/plan.md`.
- Дальше: после принятия ADR `0002` — реализовать каркас и вертикальный срез backend к защите 05.12.


## 2026-12-04 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: изучены все 13 экранов `1280×732` и 5 hi-fi фреймов `1440×1024` макета Figma, перепроверен слайд требований к экватору 05.12; подготовлен скорректированный пакет AI-инженера ([backend/docs/ai-engineer-package-v2.md](../../backend/docs/ai-engineer-package-v2.md) + `.docx`) и структура/план реализации backend ([backend/docs/backend-architecture-and-plan.md](../../backend/docs/backend-architecture-and-plan.md) + `.docx`) с учётом 3 LLM-провайдеров (прямой GigaChat API для локальной отладки, Cloud.ru для демо, `mock` для тестов) и рекомендацией выбрать `backlog` из развилки `?`.
- Изменены контракты/решения: предложен [docs/decisions/0005-llm-json-contract-and-providers.md](../../docs/decisions/0005-llm-json-contract-and-providers.md) (JSON-first + 3 провайдера), обновлён черновик [contracts/backend-ai.md](../../contracts/backend-ai.md).
- Нужно от других: @salkaroo — согласовать `contracts/backend-ai.md` и `ai-engineer-package-v2`, оформить ADR 0004 и выгрузить TXT системных промптов; @adoroannegare — оформить ADR 0003 и подтвердить единый JSON-first протокол; @kirillku-02 — подтвердить 1 из 3 модулей под `?` (рекомендуем `backlog`), включение `sprint` (п.8) к 05.12 и единый демо-кейс «Сканер подписок».
- Дальше: после подтверждения команды — реализовать Шаг 1–4a (`mock` + `/docs` для frontend), затем Шаг 4b (прямой GigaChat API + Cloud.ru) и задеплоить демо.

## 2026-12-04 (обновление) — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: план backend ([backend/docs/backend-architecture-and-plan.md](../../backend/docs/backend-architecture-and-plan.md) + `.docx`) актуализирован под свежие правки Figma (`92:212` 6 разделов + точечный патч элемента списка «Гипотеза 2», `124:2` прогресс `1 из 7` без блока итоговой цели, `130:2` история диалогов в `SMARTER`); документ зафиксирован как согласованный (позже подгоним под готовый `frontend`).
- Нужно от других: ждём ответа @salkaroo по `ai-engineer-package-v2.docx` и `contracts/backend-ai.md`.
- Дальше: ждём команды на старт кода `backend/app/`.

## 2026-12-04 (промпты v2) — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: от `@salkaroo` получено одобрение и пакет `DreamForge-prompts-v2`; промпты `system-v2.txt`, 6 режимных файлов и тест-кейсы `T01–T09` (`json-first-v2.json`) размещены в рабочей копии `backend/data/prompts/` (с адаптацией `research_plan-v2.txt` под 6 разделов Figma `92:212` и пометкой опциональности `final_statement` в `smarter-v2.txt`); обновлены `backend/docs/ai-engineer-package-v2.{md,docx}` и `backend/docs/backend-architecture-and-plan.{md,docx}` с ответами на 3 вопроса из передачи v2 (`cited_source_ids: []`, `target_field`/`target_label: null` при `scope="full"`, опциональный `id` задачи в `backlog` `upsert_items`).
- Изменены контракты/решения: `contracts/backend-ai.md` переведён в статус согласованного `backend` и `ai` (`@salkaroo`).
- Нужно от других: @salkaroo — зафиксировать канонические промпты в `ai/prompts/` на `dev/docs` и оформить ADR 0004; @adoroannegare — ADR 0003; @kirillku-02 — подтвердить 1 модуль из развилки `?` и п.8 (`sprint`); @shtukaturka228 — убрать случайный тестовый текстовый элемент на холсте Figma (`id=166:17`).
- Дальше: ждём команды на старт кода `backend/app/` (Шаги 1–4a в `mock` + `/docs`, затем Шаг 4b на прямом GigaChat API и Cloud.ru).

## 2026-12-04 (агентный runtime + React/TS) — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: по итогам 3-раундового ревью с Codex уточнены спецификации под полноценного ИИ-агента и React + TypeScript frontend:
  - в [backend/docs/ai-engineer-package-v2.md](../../backend/docs/ai-engineer-package-v2.md) (и `.docx`) добавлен раздел §2 «Агентный runtime» (`get_materials`, локальный `validate_draft`, `propose_draft` с HITL «✓ Применить», бюджет `max_model_requests=2`, наблюдаемый `agent_steps`, сравнение стеков и обязательный `PERS-spike` на Python 3.14 для `@salkaroo`);
  - в [backend/docs/backend-architecture-and-plan.md](../../backend/docs/backend-architecture-and-plan.md) (и `.docx`) зафиксирован план вертикального среза с порядком отсечения (`1. sprint`, `2. AI-upsert backlog`), 4 HTTP-примера для React + TypeScript (обязательный `expected_version` в `PUT`, `version: 0` у пустого артефакта), ревизии `backlog_version`/`sprints.version`, короткие SQLite WAL транзакции (`BEGIN IMMEDIATE`), дедлайн `60 с` и контур `gigachat (PERS) + mock` (Cloud.ru за критическим путём Экватора).
- Изменены контракты/решения: обновлён [contracts/backend-ai.md](../../contracts/backend-ai.md) (отказ от `target_index`/`number` в пользу полного списка в `scope="field"`, запрет `scope="field"` для `backlog`, снятие `base_version` при сборке контекста, проверка `cited_source_ids` по фактически переданным материалам, дедлайн `60 с`, `agent_steps`).
- Нужно от других: @salkaroo — вернуть выбор библиотеки агента, версии, отчёт PERS-spike, tool-схемы и `ADR 0004` + закоммитить `ai/prompts/` на `dev/docs`; @adoroannegare — подтвердить 4 HTTP DTO и оформить `ADR 0003` (React + TS); @kirillku-02 — подтвердить порядок отсечения и выбор `?`.
- Дальше: ждём ответа `@salkaroo` и команды на старт вертикального среза `backend/app/`.

## 2026-12-05 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: по итогам Gemini Deep Research и 4-стороннего архитектурного аудита синхронизированы [backend/docs/ai-engineer-package-v2.md](../../backend/docs/ai-engineer-package-v2.md) (и `.docx`) и [backend/docs/backend-architecture-and-plan.md](../../backend/docs/backend-architecture-and-plan.md) (и `.docx`):
  - закреплён тонкий `AgentRunner` поверх `httpx==0.29.0` (без `LangChain`/`gigachat` SDK на этапе PERS), `https://api.giga.chat/v1`, защитная нормализация `expires_at`, `GIGACHAT_CANCEL_COOLDOWN_SEC`, опциональный переход на `PydanticAI` / Cloud.ru на Финале;
  - убран инжект текстов материалов — передаётся ленивый каталог `available_materials` + read-tools (`get_materials`, `search_materials`, `get_artifact`) с per-turn nonce-обёрткой;
  - увеличен бюджет агента до `max_model_requests = 3` (отдельно от `401` refresh), дедлайн `75–90 с`, добавлены `E01–E10` + рубрики `R1–R5`, OTel-таблицы `agent_runs`/`agent_steps`/`ai_call_logs`, снят `UNIQUE(project_id, module_type)` с `dialogs` под `130:2`, добавлен `base_revisions_json`, 6-пробный `PERS-spike` (Шаг 0) и подтверждён стек React + TypeScript + Vite (SPA).
- Изменены контракты/решения: обновлены [contracts/backend-ai.md](../../contracts/backend-ai.md) и [docs/decisions/0005-llm-json-contract-and-providers.md](../../docs/decisions/0005-llm-json-contract-and-providers.md).
- Нужно от других: @salkaroo — одобрить 5 пунктов пакета v2, обновить промпты под tools/«нет материала» и `E01–E10`, оформить `ADR 0004` + `ai/prompts/`; @adoroannegare — `ADR 0003` (Vite SPA) и подтверждение DTO/polling; @kirillku-02 — утвердить `ADR 0005` и скоуп мокапа.
- Дальше: ждём одобрения `@salkaroo` и команды на старт `PERS-spike` → `backend/app/`.

## 2026-12-05 (PERS-spike + согласование @salkaroo) — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: `@salkaroo` одобрил все 5 пунктов архитектуры агента; на локальном `.env` (`Python 3.14.7` + `httpx 0.29.0`) проведён полный 6-пробный живой `PERS-spike`:
  1. CA Минцифры (`Root` + `Sub CA`) + OAuth `:9443` → `200 OK` (`355.9 мс`), `expires_at` 13 цифр (**мс**), `TTL=1799.7 с`.
  2. Хосты/модели: только `https://api.giga.chat/v1` (`316.9 мс`) отдаёт линейку `GigaChat-3-*` (`GigaChat-2`, `2-Pro`, `2-Max`, `3-Lightning`, `3-Pro`, `3-Ultra`); `tokens/count` = `4.8` симв./токен.
  3. Нативный гибридный `functions` на `GigaChat-2-Pro`: Шаг 1 (`710.6 мс`, `function_call`, `arguments` = `dict`, `functions_state_id` выдан) → Шаг 2 (`2362.1 мс`, `stop`, чистый JSON с `cited_source_ids: ["M01"]`, `precached=493`).
  4. `response_format: json_schema` `strict=true`: `200 OK` как при `function_call="none"` (`981.6 мс`), так и при `function_call="auto"` (`1002.0 мс`).
  5. Кэш `X-Session-ID`: `precached_prompt_tokens = 1901` из `2010` (~94.5% кэширования префикса).
  6. Отмена (`CancelledError` на `1.5 с`): `429` на `0.51 с` → `200 OK` на `2.02 с` → зафиксирован `GIGACHAT_CANCEL_COOLDOWN_SEC = 2.0` и единый дедлайн **`60 с`** (`401` refresh учитывается в `60 с`, не тратя 3 шага; React таймаут `>= 75 с`).
- Изменены контракты/решения: обновлены [contracts/backend-ai.md](../../contracts/backend-ai.md), [backend/docs/ai-engineer-package-v2.md](../../backend/docs/ai-engineer-package-v2.md) (+ `.docx`), [backend/docs/backend-architecture-and-plan.md](../../backend/docs/backend-architecture-and-plan.md) (+ `.docx`) и [docs/decisions/0005-llm-json-contract-and-providers.md](../../docs/decisions/0005-llm-json-contract-and-providers.md) (уточнены пороги eval: `3/3` в PR, `>= 9/10` при миграции на Cloud.ru).
- Нужно от других: @salkaroo — `ADR 0004`, канонические промпты v2.1 в `ai/prompts/` на `dev/docs` и обновление схемы в `ai/trainer-concept.md`; @adoroannegare — `ADR 0003` (Vite SPA); @kirillku-02 — утвердить `ADR 0005`.
- Дальше: ждём команды на старт кода `backend/app/`.

## 2026-12-05 (детальный план бэкенда + чистка доков) — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано:
  - удалены устаревший черновик `backend/docs/plan.md` и бинарные дубли `.docx` (`ai-engineer-package-v2.docx`, `backend-architecture-and-plan.docx`), обновлены ссылки в [backend/README.md](../../backend/README.md), [backend/AGENTS.md](../../backend/AGENTS.md) и [docs/decisions/README.md](../../docs/decisions/README.md);
  - устранены противоречия (`propose_draft` убран — `draft` возвращается полем финального JSON; таймаут Caddy унифицирован до `>= 90s`; зафиксированы техграбли Python 3.14 / pin `sqlalchemy[asyncio]>=2.0.40,<2.2`, `BEGIN IMMEDIATE`, `run_in_threadpool` для `argon2`, `75s` reaper в `agent_runs`, `4` `ErrorResponse`-обработчика, JSON `/auth/login` + `404` для чужих проектов, экспорт `contracts/openapi.json`);
  - в [backend/docs/backend-architecture-and-plan.md](../../backend/docs/backend-architecture-and-plan.md) детально расписаны этапы **Stage 1 («База к завтра / 16:00» на `mock` под фокус на мокапе Vite) → Sprint 1–3**; локальный скил `dreamforge-backend-api` синхронизирован.
- Нужно от других: @salkaroo — `ADR 0004`, канонические промпты v2.1 + `E01–E10` на `dev/docs`; @adoroannegare — `ADR 0003` и подтверждение контракта `/openapi.json`; @kirillku-02 — утвердить `ADR 0005` и выбор `?`.
- Дальше: старт реализации **Stage 1 («База»)** в `backend/app/`.

## 2026-12-05 (Stage 1 «База» — код FastAPI + SQLite WAL + тесты + OpenAPI) — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано:
  - реализована **База Stage 1 (`Шаги 1.0–1.4`)** в `backend/`: `FastAPI 0.165.1`, `SQLAlchemy[asyncio] 2.1.9` (`greenlet 3.5.6`), `aiosqlite 0.22.1`, SQLite WAL + явный `BEGIN IMMEDIATE`, `pwdlib[argon2]` через `run_in_threadpool`, `PyJWT` (строгий `JWT_SECRET >= 32B` без дефолтного плейсхолдера), 4 глобальных обработчика `ErrorResponse`, **9 таблиц БД** (вкл. partial unique индексы `uq_agent_runs_running` / `uq_agent_runs_succeeded` и `UTCDateTime`), **21 эндпоинт `/api/v1`** (`health`, `auth`, `projects`, `onboarding`, `overview`, `materials` с монотонными `M01/R02`, `artifacts` `ikr/research_plan/smarter`, `dialogs/messages`, `drafts/apply|dismiss`);
  - реализован шов `LLMProvider` (`app/llm/{base,parser,mock}.py`) с проверкой `cited_source_ids` строго по реально прочитанным материалам, `scope="full"|"field"` diff-гардом, атомарным `apply_draft` (`DRAFT_STALE` rollback + идемпотентный повтор), reaper + Finalizer `rowcount == 1`, `TurnOut.run_status`, идемпотентный `python -m app.seed` («Сканер подписок» + `M01`) и выгрузка `contracts/openapi.json`;
  - пройдены все 6 детерминированных сенсоров (`ruff check`, `ruff format --check`, `mypy backend\app`, `pytest backend\tests -q` — `32 passed`, двукратный `hurl --test backend\tests\smoke.hurl` против живого `uvicorn --workers 1`, `.\scripts\check-scope.ps1` → `OK`), а также двойное ревью (**Codex** + **Claude Opus 5.5 High**), замечания полностью закрыты.
- Изменены контракты/решения: сгенерирован канонический [contracts/openapi.json](../../contracts/openapi.json) (`21` маршрут, `ErrorResponse`, `AgentStepOut`, `TurnOut.run_status`).
- Нужно от других: `@adoroannegare` — проверить [contracts/openapi.json](../../contracts/openapi.json) для генерации TS-клиента Vite и оформить `ADR 0003`; `@salkaroo` — `ADR 0004`, канонические промпты v2.1 и `E01–E10` для Sprint 1; `@kirillku-02` — подтвердить выбор из `?` (`backlog` vs `canvas`).
- Дальше: показ мокапа на Экваторе (`05.12 16:00`), затем переход к **Sprint 1** (живой `AgentRunner` + `GigaChat PERS`, `FTS5`, `backlog_items`, `Alembic`, VPS/Caddy).

## 2026-12-05 (финальный security-харденинг и синхронизация доков Stage 1) — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано:
  - закрыты дополнительные находки аудита безопасности: `LoginRequest.password` ограничен `<= 128`, закрытие read-сессии БД до Argon2 в `login_user`, запрет запуска `seed.py` при `LLM_ENV=prod` (`allow_in_prod=False`), `X-Content-Type-Options: nosniff` (включая `413` и `500`), `Access-Control-Allow-Credentials` на `500` и запрет `CORS_ORIGINS="*"`, границы конфигов (`Settings`), очистка `RuntimeLocks.user_locks`, маскирование секретов в `exc_info`, единый таймер `send_message` с порога, цитирование реального `M01` в моке без слова «подписки» как ложного триггера;
  - устранены расхождения в [backend/docs/backend-architecture-and-plan.md](../../backend/docs/backend-architecture-and-plan.md) (`source_codes`, `TurnOut.run_status`, коды ошибок, 21 HTTP-операция, план rate limiting в Sprint 1) и [contracts/backend-ai.md](../../contracts/backend-ai.md) (явно разведены режимы Stage 1 vs Sprint 1), перевыгружен [contracts/openapi.json](../../contracts/openapi.json);
  - перепроверены все 6 сенсоров (`ruff check`, `ruff format --check`, `mypy`, `35 passed` pytest, 2× `smoke.hurl`, `check-scope.ps1` → `OK`);
  - дополнительно исправлены замечания финального ревью: `hide_input_in_errors=True` в `Settings` (`config.py`), UTC `time.gmtime` в форматтере логов (`logging.py`), составной индекс `ix_messages_dialog_role_created_id` (`models.py`), защита вложенного `target_audience` и артефактов от `NaN/Inf` и проверка реального содержимого элементов при вычислении `done` (`artifact.py`), динамический `PRAGMA busy_timeout` на закреплённом соединении пула + `AUTOCOMMIT` PRAGMA без подавления `CancelledError` при сбросе, общий дедлайн на предварительные чтения БД, разделение `429 LLM_BUSY` vs `409 GENERATION_IN_PROGRESS` (с допроверкой гонки `client_message_id` перед `429`), cleanup зафиксированного `AgentRun` при прерывании Фазы 1 после commit, выравнивание `_execute_locked_send_message`, ограничение cleanup Фазы 2 и проверка конфликта `client_message_id` до валидации полей (`concurrency.py`, `database.py`, `trainer.py`), non-null OpenAPI-схема `ProjectUpdate` + перевыгрузка [contracts/openapi.json](../../contracts/openapi.json) (`project.py`), линейный `O(N+M)` diff-гард списков (`parser.py`), ленивая догрузка, выбор по `kind`, учёт отрицаний при фильтрации фабрикации и различение добавления/правки гипотез (`base.py`, `mock.py`).
- Дальше: финальное ревью Codex + субагента и влив PR в `main`.

## 2026-12-05 (закрытие Stage 1 к Экватору — финальная приёмка) — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано:
  - закрыто замечание `[P2]` Codex в [backend/app/schemas/artifact.py](../../backend/app/schemas/artifact.py): `_has_item_text` проверяет заполненность текстовых полей `hypotheses`/`action_plan`/`funnel_levels`, чтобы пустые элементы с валидным `status` (`"unverified"`/`"plan"`) не засчитывали `research_plan` как `done`; добавлен регрессионный тест в [backend/tests/test_artifacts_drafts.py](../../backend/tests/test_artifacts_drafts.py);
  - синхронизированы [backend/docs/ai-engineer-package-v2.md](../../backend/docs/ai-engineer-package-v2.md) и [backend/docs/backend-architecture-and-plan.md](../../backend/docs/backend-architecture-and-plan.md) (`429 LLM_BUSY` vs `409 GENERATION_IN_PROGRESS`);
  - перепроверены все 6 сенсоров (`ruff format --check`, `ruff check`, `mypy`, `35 passed` pytest, 2× `smoke.hurl` против живого `uvicorn --workers 1`, `check-scope.ps1` → `OK`).
- Дальше: влив `PR #47` в `main` и переход к **Sprint 1** после Экватора (`05.12 16:00`).

## 2026-12-05 (финальная фиксация Экватора, уборка, Miro и ruleset dev/frontend) — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано:
  - зафиксирован влив `PR #47` (`d69bf83`, Stage 0 `PERS-spike` + Stage 1 «База» `mock`/SQLite WAL/21 маршрут `/api/v1`) и `PR #49` (`665871e`, взаимное расширение зон `backend`/`frontend` `* !frontend/` vs `* !backend/`, ruleset `restrict-branch-creation`, удаление лишних веток `origin/kirillku-02-patch-1` и локальной `dev/frontend`);
  - настроен точечный GitHub ruleset `dev-frontend-force-push` (и `dev-branches-no-force-push` + `dev-branches-safety` только на `deletion`): право `force-push` выдано строго на ветку `dev/frontend` для команды `design` (`@shtukaturka228`) без права удаления веток и без влияния на `dev/backend`, `dev/docs` и `main`;
  - удалён черновик-мусор `task_duplication` из корня репозитория, обновлён [backend/README.md](../../backend/README.md) (быстрый старт Stage 1, ссылка на `contracts/openapi.json` и команды 6 сенсоров), синхронизирована доска Miro (6 разделов плана исследования, 14 экранов Figma, актуальные PR и статусы Канбана) и повторно проведена полная проверка (6 сенсоров + Codex + Opus 5.5).
- Изменены контракты/решения: правила ветвления и скоупов синхронизированы в `team/scopes.conf` и GitHub rulesets (контракт [contracts/openapi.json](../../contracts/openapi.json) не менялся).
- Нужно от других:
  - `@adoroannegare` и `@shtukaturka228` — подтянуть обновления в `dev/frontend` (`git fetch --all --prune && git merge origin/main --no-edit`) для получения `contracts/openapi.json` и новых правил зон; при `force-push` в `dev/frontend` использовать `--force-with-lease`;
  - `@salkaroo` — синхронизировать `dev/docs` с `origin/main` и подготовить `ADR 0004`, канонические промпты `v2.1` и `E01–E10` для Sprint 1;
  - `@shtukaturka228` — убрать случайный текстовый слой `id="166:17"` рядом с `Lean Canvas` (`92:422`) на холсте Figma до показа в `16:00`.
- Дальше: показ прототипа на Экваторе (`05.12 16:00`) и переход к **Sprint 1** (живой `AgentRunner` + `GigaChat PERS`, стыковка с frontend-моками).

## 2026-12-05 (права maintain, разливка main и продуктовая витрина README) — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано:
  - закрыт и влит `PR #53` (`96c08c4`): команды `backend` и `frontend` переведены на права `maintain`, включён симметричный `force-push` (`allow_force_pushes`) в свои ветки `dev/backend` / `dev/frontend`, добавлена проверка `ACTOR_LOGIN` в `.github/workflows/scope-guard.yml` и `scripts/check-scope.sh` для защиты чужих папок в PR в `main` (кроме `maint/*` и `dependabot/*`; при нераспознанном авторе проверяются только имена файлов и размер до 10 МБ), синхронизированы `dev/frontend` (`856f3d6`) и `dev/docs` (`42f924a`);
  - настроен локальный `backend/.env` (`LLM_PROVIDER=mock`, `JWT_SECRET`), проведён идемпотентный `app.seed`, поднят `uvicorn --workers 1` и пройдены 2 прогона `smoke.hurl` (`10/10`), WAL/SHM добавлены в локальный `.git/info/exclude`;
  - инструкция команды из [README.md](../../README.md) перенесена в [CONTRIBUTING.md](../../CONTRIBUTING.md), а [README.md](../../README.md) переоформлен в продуктовую витрину (стек, маршрут PDLC, выполненное к Экватору vs Sprint 1–3, быстрый старт, сноска для команды и агентов; затем в `PR #55` упрощён до чистой презентации продукта).
- Изменены контракты/решения: контракты API не менялись; роли в `team/roles.md` и витринная документация приведены в соответствие с фактическим состоянием репозитория.

## 2026-12-05 (актуализация доков, аудит стыка с frontend, рефакторинг и ratchet) — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано:
  - проведена полная сверка доков/плана backend с реальным кодом, Figma (добавлен 15-й экран `288:2` «Вход» + удалён случайный текстовый слой `166:17`) и прототипом Vite на `origin/dev/frontend` (`5032d4e`);
  - обновлены [backend/docs/backend-architecture-and-plan.md](../../backend/docs/backend-architecture-and-plan.md) (убраны устаревшие формулировки Экватора и несуществующий `storage/repositories.py`, добавлен раздел `6.1` по стыковке с TS-адаптером фронта, выровнены OpenAPI-пример и пин `sqlalchemy[asyncio]==2.1.9`), [backend/docs/ai-engineer-package-v2.md](../../backend/docs/ai-engineer-package-v2.md), [backend/README.md](../../backend/README.md), [backend/AGENTS.md](../../backend/AGENTS.md), [backend/data/prompts/README.md](../../backend/data/prompts/README.md), [ADR 0002](../../docs/decisions/0002-backend-stack.md), [ADR 0005](../../docs/decisions/0005-llm-json-contract-and-providers.md) и [contracts/backend-ai.md](../../contracts/backend-ai.md);
  - внесены точечные правки в код и защиты (без влива в `main`, только `dev/backend`): `ProjectUpdate` с `ConfigDict(extra="forbid")` (`422` на неизвестное поле вроде `name`), `OnboardingPayload.experience_level <= 1000`, заголовок фазы 3 `Разработка` в `GET /overview`, подстановка `project_title` в `MockLLMProvider`, маскирование кавычечных секретов с пробелами в `SecretRedactingFilter`, общий хелпер `persist_artifact_version` (`artifact.py` + `trainer.py`), безопасный cleanup в `_mark_run_failed`, fast-path + общий хелпер в `begin_immediate` (`database.py`), перевыгружен [contracts/openapi.json](../../contracts/openapi.json);
  - добавлены ratchet-защиты: `*.sqlite-wal`/`*.sqlite-shm`/`*.db-wal`/`*.db-shm`/`*.crt`/`*.cer` и кэши в [.gitignore](../../.gitignore), расширен фильтр секретов в `scripts/check-scope.sh`, убран `ignore_missing_imports = true` в `backend/pyproject.toml`, добавлены 8 регрессионных тестов (`pytest` + `ruff` + `mypy --strict` + `Hurl` smoke + ревью Codex).
- Изменены контракты/решения: перевыгружен [contracts/openapi.json](../../contracts/openapi.json) (`additionalProperties: false` в `ProjectUpdate`, `experience_level` maxLength `1000`), уточнён [contracts/backend-ai.md](../../contracts/backend-ai.md).
- Нужно от других: `@adoroannegare` — учитывать раздел `6.1` плана backend при подключении Vite SPA к `/api/v1` в Sprint 1; `@shtukaturka228` — закрыть 3 старых комментария в Figma (`1:708`, `109:2`).
- Дальше: интеграция фронта с `/api/v1` и реализация `AgentRunner` + `GigaChat PERS` в **Sprint 1**.

## 2026-12-05 (синхронизация доков со свежей Figma: 17 экранов «К разработке» и страница «Черновик») — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано:
  - после подключения Figma проверена свежая структура макета: страница `0:1` («К разработке») расширена до `17` экранов `1280×732` (добавлены клиентские «ИИ-тренер — выбор инструмента» `303:2` и «Теория — ИКР» `316:26`, пункт меню «Материалы» переименован в «Теория»), `4` ранних фрейма `1440×1024` (`294:3`, `294:359`, `294:684`, `294:906`) и черновые изображения перенесены на страницу `294:2` («Черновик»), 2 старых комментария закрыты (остался один на `109:2`);
  - обновлены [README.md](../../README.md), [backend/docs/backend-architecture-and-plan.md](../../backend/docs/backend-architecture-and-plan.md), [backend/docs/ai-engineer-package-v2.md](../../backend/docs/ai-engineer-package-v2.md), [docs/decisions/0005-llm-json-contract-and-providers.md](../../docs/decisions/0005-llm-json-contract-and-providers.md) и [contracts/backend-ai.md](../../contracts/backend-ai.md), а также выровнено число тестов `pytest` (`43`);
  - выполнена повторная синхронизация всех веток (`main`, `dev/backend`, `dev/docs`, `dev/frontend`) без затрагивания `frontend/`.
- Изменены контракты/решения: обновлена описательная сноска экранов Figma в [contracts/backend-ai.md](../../contracts/backend-ai.md) и [ADR 0005](../../docs/decisions/0005-llm-json-contract-and-providers.md); HTTP-контракт [contracts/openapi.json](../../contracts/openapi.json) не менялся.
- Дальше: связка Vite SPA с `/api/v1` и реализация `AgentRunner` + `GigaChat PERS` в **Sprint 1**.

## 2026-12-05 (согласование инструкций ИИ-агентов для Sprint 1–3 и фиксация UI в main) — maint/sync-agents-protocol / dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано:
  - зафиксирован UI этапа 1 из `dev/frontend` в `main` (`PR #59`, без конфликтов) с полной синхронизацией всех 4 веток;
  - через мейнтейнерский PR актуализированы и согласованы инструкции для ИИ-агентов (`Antigravity`, `Codex`, `Claude Code`, `Cursor`) на этап Sprint 1–3: [AGENTS.md](../../AGENTS.md) (§4 протокол интеграции `backend ↔ frontend ↔ ai` и актуальный стек), [contracts/README.md](../../contracts/README.md), [backend/AGENTS.md](../../backend/AGENTS.md), [frontend/AGENTS.md](../../frontend/AGENTS.md), [frontend/README.md](../../frontend/README.md), [ai/AGENTS.md](../../ai/AGENTS.md), [ai/README.md](../../ai/README.md) и [.cursor/rules/dreamforge.mdc](../../.cursor/rules/dreamforge.mdc).
- Изменены контракты/решения: в [contracts/README.md](../../contracts/README.md) добавлен [contracts/openapi.json](../../contracts/openapi.json) и правило обратной совместимости `/api/v1` (схемы самого `openapi.json` не менялись).
- Дальше: старт стыковки Vite SPA с локальным Stage 1 API (`LLM_PROVIDER=mock`) на `dev/frontend` и реализация Sprint 1 (`AgentRunner` + `GigaChat PERS`, `backlog`, VPS/Caddy) на `dev/backend`.

## 2026-12-05 (пересмотр плана под защиту 19 декабря, аудит конкурентов и Codex) — maint/dec19-roadmap-sync / dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано:
  - проведён аудит конкурентов (`donon1303/Hakaton`, `camandaaa/ai-pdlc-tracker`, презентация к предзащите) и референса `amosblomqvist/learnharness`, а также архитектурное ревью сжатого календаря с Codex под подтверждённую дату защиты **19.12.2026** и требования апробации (`>= 3` команд, `>= 80%` по валидности артефактов, полезности подсказок и объяснению решений);
  - пересмотрены и синхронизированы [contracts/backend-ai.md](../../contracts/backend-ai.md), [backend/docs/backend-architecture-and-plan.md](../../backend/docs/backend-architecture-and-plan.md), [backend/docs/ai-engineer-package-v2.md](../../backend/docs/ai-engineer-package-v2.md), [ADR 0005](../../docs/decisions/0005-llm-json-contract-and-providers.md), [README.md](../../README.md), [AGENTS.md](../../AGENTS.md), [backend/AGENTS.md](../../backend/AGENTS.md), [frontend/AGENTS.md](../../frontend/AGENTS.md), [frontend/README.md](../../frontend/README.md), [ai/AGENTS.md](../../ai/AGENTS.md) и [ai/README.md](../../ai/README.md):
    - старый план Sprint 1–3 заменён на **Волну 1 (`6–9.12`: стыковка Vite SPA + VPS/Caddy + GitHub Actions CI + живой `AgentRunner`/`PERS` с `get_materials`/`get_artifact`, slice-проверкой цитат по снимку, базовым стилем `teach`, замером `2-Pro` vs `Ultra`/`Max` и 3-аккаунтным тестом)** → **Волну 2 (`10–13.12`, заморозка `13.12`: Alembic до первой миграции, опциональное `rationale` при `apply` без поломки пустого тела, условный ручной бэклог с `executor: human|agent` + `AgentBrief` и on-demand SMARTER-оценщик строго вне чата после репетиции основного пути, поддерживаемые `evals/run.py`)** → **Волну 3 (`14–18.12`: апробация в разнесённых слотах на `>= 3` командах по протоколу знаменателей)** → **защиту `19.12`**;
    - `Canvas`, `USM`, `Спринты`, `FTS5`, отдельные таблицы `agent_steps`/`ai_call_logs`, `SSE`, `PostgreSQL` и `Cloud.ru` (как условный резерв после регрессии адаптера) вынесены в **Post-MVP**; зафиксирован единый SSOT промптов `ai/prompts/` → `backend/data/prompts/` и 4 наблюдаемых критерия Go/No-Go на `13.12`.
- Изменены контракты/решения: обновлён [contracts/backend-ai.md](../../contracts/backend-ai.md) и проект [ADR 0005](../../docs/decisions/0005-llm-json-contract-and-providers.md); HTTP DTO `contracts/openapi.json` (`21` операция Stage 1) не менялись.
- Нужно от других: `@adoroannegare` — в Волне 1 (`6–9.12`) подключить Vite SPA к `/api/v1` (с `apply` без тела); `@salkaroo` — залить канон v2.1 (стиль `teach`) в `ai/prompts/` и оформить `ADR 0004`; `@kirillku-02` — помочь организовать запись `>= 3` команд и утвердить протокол замера метрик до `13.12`.
- Дальше: старт **Волны 1 (`6–9.12`)** на `dev/backend` и `dev/frontend`.

## 2026-12-05 (Волна 1: CI, VPS guardrails, Docker/Caddy и тест 3 аккаунтов) — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано:
  - **PR #62 (Пункт 2 — CI):** добавлены [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) (`backend` на Python 3.12 + `frontend` на Node 22.14, SHA-пины официальных actions, без фильтров по путям, `permissions: contents: read`) и [`backend/requirements-dev.txt`](../../backend/requirements-dev.txt); влито в `main` (`703c8e5`) с полным зелёным прогоном CI и синхронизацией всех 4 веток;
  - **VPS guardrails (`backend/` по TDD):** реализован общий семафор Argon2 (`AUTH_ARGON2_MAX_CONCURRENCY=1`, `AUTH_ARGON2_WAIT_TIMEOUT_S=2.0`, `asyncio.shield` с удержанием слота при `CancelledError` и дренированием в `lifespan` → `429 AUTH_BUSY`), дневной UTC-бюджет ходов в `BEGIN IMMEDIATE` по статусам `running` и `succeeded` (`DAILY_TURN_LIMIT_PER_USER=100`, `DAILY_TURN_LIMIT_GLOBAL=500`, отключение через пустую строку / `None` → `429 LLM_BUDGET_EXCEEDED`, сбои `failed` квоту не расходуют, replay `200` и активный `409 GENERATION_IN_PROGRESS` сохраняются) и структурированное JSON-логирование (`LOG_FORMAT=json`, `_JsonRedactingFormatter` со строгим allowlist полей и маскированием секретов до `json.dumps`, события `429/502/504` и `trainer_turn`);
  - **Docker + Caddy для VPS (`deploy/` + `.dockerignore`):** добавлены [`.dockerignore`](../../.dockerignore), [`deploy/Dockerfile.backend`](../../deploy/Dockerfile.backend) (UID/GID `1000`, `/data`, `uvicorn --workers 1 --proxy-headers`), multi-stage [`deploy/Dockerfile.caddy`](../../deploy/Dockerfile.caddy) (собирает `frontend/` без правок внутри `frontend/`), [`deploy/Caddyfile`](../../deploy/Caddyfile) (`handle /api/*` без обрезки префикса, таймауты `>= 90s`, `/assets/*` `immutable` + честный `404`, SPA fallback с `Cache-Control: no-cache`), [`deploy/docker-compose.yml`](../../deploy/docker-compose.yml) и инструкция [`deploy/README.md`](../../deploy/README.md);
  - **Нагрузочный скрипт:** добавлен [`backend/scripts/load_test_3_accounts.py`](../../backend/scripts/load_test_3_accounts.py) (одновременный burst на `httpx`, проверка строгого `200`/`429 LLM_BUSY`, идемпотентного replay и обязательного `apply` черновика без тела, случайные пароли);
  - пройдены все сенсоры (`ruff format --check backend` — 52 файла, `ruff check backend`, `mypy` 38+1 файлов, `pytest` — `54 passed` вкл. `test_openapi_snapshot.py` и `test_vps_guardrails.py`, `docker compose config`, живые `smoke.hurl` 10/10 и `load_test_3_accounts.py` на `mock`, `check-scope.ps1` → `OK`).
- Изменены контракты/решения: схема БД (`models.py`) и HTTP-контракт [`contracts/openapi.json`](../../contracts/openapi.json) (`21` операция на `16` путях) не менялись.
- Дальше: Пункт 1 Волны 1 — адаптер `GigaChat PERS` (`TokenManager`, CA Минцифры, `Semaphore(1)`, cooldown `2.0 с`), `AgentRunner` (`get_materials`, `get_artifact`, slice-проверка цитат) и живой бенчмарк моделей `2-Pro` vs `3-Ultra`/`2-Max` на VPS.

## 2026-12-05 (фиксация выполнения п.2–3 Волны 1 в документации и перенос стыковки фронта на конец Волны 2) — maint/wave1-progress-sync — Agent: antigravity (оператор: @Gupkagrop)
- Сделано:
  - зафиксировано выполнение п.2 (`PR #62`: GitHub Actions CI + `requirements-dev.txt`) и п.3 (`PR #63`: VPS guardrails Argon2-семафор `AUTH_BUSY`, дневной UTC-бюджет `running+succeeded` `LLM_BUDGET_EXCEEDED`, JSON-логи с allowlist/маскированием, `54` теста `pytest`, конфиг Docker + Caddy `deploy/`, скрипт `load_test_3_accounts.py`) в [`backend/docs/backend-architecture-and-plan.md`](../../backend/docs/backend-architecture-and-plan.md), [`README.md`](../../README.md), [`AGENTS.md`](../../AGENTS.md), [`backend/AGENTS.md`](../../backend/AGENTS.md), [`backend/README.md`](../../backend/README.md), [`backend/docs/ai-engineer-package-v2.md`](../../backend/docs/ai-engineer-package-v2.md) и [`docs/decisions/0005-llm-json-contract-and-providers.md`](../../docs/decisions/0005-llm-json-contract-and-providers.md);
  - удалён случайный дубликат старых разделов `8`/`6`/`6.1`/`7` в `backend/docs/backend-architecture-and-plan.md` и убраны устаревшие упоминания `REGISTRATION_ENABLED` / allowlist / per-IP лимитера (сознательно не добавлялись);
  - стыковка Vite SPA с `/api/v1` перенесена с Волны 1 (`6–9.12`) на конец Волны 2 (`10–13.12`, до заморозки `13.12`) в плане и инструкциях [`frontend/AGENTS.md`](../../frontend/AGENTS.md), [`frontend/README.md`](../../frontend/README.md), [`AGENTS.md`](../../AGENTS.md), [`README.md`](../../README.md), [`backend-architecture-and-plan.md`](../../backend/docs/backend-architecture-and-plan.md), [`ai-engineer-package-v2.md`](../../backend/docs/ai-engineer-package-v2.md) и [`ADR 0005`](../../docs/decisions/0005-llm-json-contract-and-providers.md);
  - обновлён локальный харнесс (`TASK.md`, `.agents/skills/dreamforge-backend-api/SKILL.md`), а изменения через мейнтейнерский PR разлиты на все 4 ветки (`main`, `dev/backend`, `dev/docs`, `dev/frontend`).
- Изменены контракты/решения: уточнён календарь стыковки фронта в [`ADR 0005`](../../docs/decisions/0005-llm-json-contract-and-providers.md); [`contracts/openapi.json`](../../contracts/openapi.json) и [`contracts/backend-ai.md`](../../contracts/backend-ai.md) не менялись.
- Нужно от других: `@adoroannegare` — ориентироваться на стыковку Vite SPA с `/api/v1` в конце Волны 2 (`10–13.12`, до заморозки `13.12`); `@salkaroo` — канон `v2.1` (`teach`) в `ai/prompts/` и `ADR 0004`.
- Дальше: реализация Пункта 1 Волны 1 (`GigaChat PERS` + `AgentRunner` + промпты `v2.1` + живые замеры на VPS).

## 2026-12-05 (пересмотр архитектуры и планов под полный объём 19.12: все 10 требований + 17 фреймов `0:1` + спецификация `320:3`) — maint/dec19-full-scope-sync — Agent: antigravity (оператор: @Gupkagrop)
- Сделано:
  - зафиксировано решение владельца: **все 10 требований кейса** (вкл. `Lean Canvas`, `User Story Map`, проведение/синтез исследований, `Бэклог`, `Спринты`, `Daily/Demo/Retro`, команды `5–7` человек), **все 17 экранов Figma `0:1` («К разработке»)** и **все 6 разделов новой страницы Figma `320:2` → `320:3` («Функциональная спецификация»)** реализуются к защите **`19.12.2026`** (исторические записи о переносе этих модулей в Post-MVP утратили силу);
  - обновлены [`contracts/backend-ai.md`](../../contracts/backend-ai.md) (отдельным коммитом `docs(contracts): ...`), [`backend/docs/backend-architecture-and-plan.md`](../../backend/docs/backend-architecture-and-plan.md), [`backend/docs/ai-engineer-package-v2.md`](../../backend/docs/ai-engineer-package-v2.md), [`ADR 0005`](../../docs/decisions/0005-llm-json-contract-and-providers.md), [`ADR 0002`](../../docs/decisions/0002-backend-stack.md), [`README.md`](../../README.md), [`AGENTS.md`](../../AGENTS.md), [`backend/AGENTS.md`](../../backend/AGENTS.md), [`backend/README.md`](../../backend/README.md), [`frontend/AGENTS.md`](../../frontend/AGENTS.md), [`frontend/README.md`](../../frontend/README.md), [`ai/AGENTS.md`](../../ai/AGENTS.md), [`ai/README.md`](../../ai/README.md) и [`deploy/README.md`](../../deploy/README.md);
  - закреплены ключевые инженерные решения: Alembic на `6–7.12` до любых изменений схемы, таблицы `project_members` (`<= 7`), `project_workspace` + `user_preferences` (`320:3`), `backlog_items`, `sprints` + `sprint_items`, `team_reviews`; `POST /dialogs/first-message`, привязка `mode`/`active_field`/`target_id` к ходу (`320:3` §04–05), ключ `(dialog_id, author_user_id, client_message_id)` + макс. `1 running` на диалог, multi-target `apply_draft` (`artifact|backlog|sprint|team_review`), канон `USM 92:632` (черновой `294:684` исключён), 5 read-tools + единый реестр `E01–E12`, гранулярность PERS `Semaphore(1)` на вызов + тесты `3/7/(15–21)` аккаунтов и условный План B `Cloud.ru` на гейте `9.12`.
- Изменены контракты/решения: обновлён [`contracts/backend-ai.md`](../../contracts/backend-ai.md) и [`ADR 0005`](../../docs/decisions/0005-llm-json-contract-and-providers.md); код и [`contracts/openapi.json`](../../contracts/openapi.json) не менялись.
- Нужно от других:
  - `@shtukaturka228` (`design`): заполнить [`design/figma-links.md`](../../design/figma-links.md) и [`contracts/ui-sitemap.md`](../../contracts/ui-sitemap.md), подтвердить `92:632` как канон `USM`, согласовать 3 компактных UX-потока («Материалы и анализ», «Встречи Daily/Demo/Retro», «Команда 5–7 чел.») и 2 краевых кейса `320:3` (лимит 10 вкладок, переиспользование открытого тренера) `6.12`;
  - `@adoroannegare` (`frontend`): запланировать верстку `Canvas`, `USM`, `Бэклога`, `Спринтов`, 3 компактных потоков и `320:3` (`workspace` на сервере + `first-message`); начать инкрементальную стыковку базового Stage 1 с Волны 1 (`6–9.12`), чтобы к заморозке `13.12` закрыть весь путь без аврала;
  - `@salkaroo` (`ai`): подготовить промпты `v2.1` в `ai/prompts/` для всех 10 режимов (добавить `canvas`, `story_map`, `research_analysis`, `team_review`; обновить `backlog`/`sprint` под `id`+ревизии), единый реестр `E01–E12` и `ADR 0004`;
  - `@kwistren` (`analytics`) и `@kirillku-02` (`teamlead`): заполнить [`docs/product/mvp-scope.md`](../../docs/product/mvp-scope.md) всеми 10 обязательными требованиями, обновить [`docs/management/risks.md`](../../docs/management/risks.md) и Miro (вертикальные срезы + гейты `9.12` и `13.12`), организовать набор `>= 3` команд по `5–7` человек с утверждённым протоколом 3 метрик.
- Дальше: старт **Волны 1 (`6–7.12`)** — согласование 3 UX-потоков и `320:3`, подключение **Alembic** + `project_members` + `workspace`, затем `AgentRunner`/`PERS` и замеры `3 / 7 / 15–21` аккаунтов к гейту `9.12`.

## 2026-12-05 (переход на график Backend-first `6–11.12` и привязку frontend в середине–конце Волны 2 `11–13.12`) — maint/backend-first-schedule-sync — Agent: antigravity (оператор: @Gupkagrop)
- Сделано:
  - план реализации [`backend/docs/backend-architecture-and-plan.md`](../../backend/docs/backend-architecture-and-plan.md) и сопутствующая документация ([`backend/docs/ai-engineer-package-v2.md`](../../backend/docs/ai-engineer-package-v2.md), [`backend/AGENTS.md`](../../backend/AGENTS.md), [`backend/README.md`](../../backend/README.md), [`AGENTS.md`](../../AGENTS.md), [`README.md`](../../README.md), [`ADR 0005`](../../docs/decisions/0005-llm-json-contract-and-providers.md), [`ai/AGENTS.md`](../../ai/AGENTS.md), а также через `maint/*` — [`frontend/AGENTS.md`](../../frontend/AGENTS.md) и [`frontend/README.md`](../../frontend/README.md)) скорректированы под стратегию **Backend-first (`6–11.12`) → Стыковка Frontend ↔ Backend (`11–13.12`)** при полном сохранении объёма защиты `19.12` (10 требований кейса + 17 экранов `0:1` + 6 разделов `320:3`):
    - **Волна 1 (`6–9.12`)** выполняется чисто на стороне `backend` + AI-контура (Alembic, `project_members`, `workspace`/`user_preferences`, `first-message`, живой `AgentRunner`/`PERS`, приёмка по API/VPS через `Hurl`/`pytest`/скрипты без UI, нагрузка `3/7/(15–21)` акк. и гейт `9.12`; промежуточный `contracts/openapi.json` — `7.12`);
    - **Волна 2 (`10–11.12`)** закрывает оставшиеся серверные домены (`Canvas`, `USM`, `Материалы + research_analysis`, `overview` 7 модулей, `Бэклог`, `Спринты`, `Daily/Demo/Retro`, multi-target HITL) с публикацией финального `contracts/openapi.json` (`11.12` — Backend API Freeze), после чего в **`11–13.12`** выполняется привязка Vite SPA и сквозная проверка в браузере к заморозке `13.12`;
  - по итогам повторной сверки Figma `0:1` и `320:3` уточнены детали: 4 типа задач бэклога `story | task | bug | improvement` (`92:842`), опциональное поле `team_availability.notes` (`92:1052`), а также факт из `320:50`, что неоткрытие новых вкладок при лимите 10 вкладок уже зафиксировано в спецификации (с `design` уточняем только флаг `seen = false` при пропуске и автопозиционирование уже открытого тренера); устранены внутренние расхождения формулировок `Cloud.ru` в `ADR 0005` и `ai/AGENTS.md`.
- Изменены контракты/решения: уточнён график интеграции в [`ADR 0005`](../../docs/decisions/0005-llm-json-contract-and-providers.md); [`contracts/openapi.json`](../../contracts/openapi.json) и [`contracts/backend-ai.md`](../../contracts/backend-ai.md) не менялись.
- Нужно от других: `@adoroannegare` (`frontend`) — [`frontend/AGENTS.md`](../../frontend/AGENTS.md) и [`frontend/README.md`](../../frontend/README.md) синхронизированы под перенос привязки к `/api/v1` на середину–конец Волны 2 (`11–13.12`) после Backend API Freeze `11.12`; до `11.12` можно довёрстывать недостающие экраны и `320:3` по публикуемому [`contracts/openapi.json`](../../contracts/openapi.json).
- Дальше: старт Шага `1.1` Волны 1 (`6–7.12`) — Alembic baseline (`empty` + копия Stage 1) + `project_members` (`5–7` чел.) + `project_workspace`/`user_preferences` (`320:3`) + `first-message` и многопользовательские диалоги.

## 2026-12-06 (Волна 1, Шаг 1.1: Alembic, команды 5–7, workspace 320:3, first-message и Security Hardening S1–S4 + P0–P2) — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано:
  - **Alembic + миграции (`0001`–`0002`):** установлен и запинен `alembic==1.20.1`, добавлены `backend/alembic.ini` и `backend/alembic/env.py` (автоотключение `PRAGMA foreign_keys=OFF` на `connect`, проверка `PRAGMA foreign_key_check`), ревизии `0001_stage1_baseline` и `0002_wave1_teams_workspace_dialogs` (`ProjectMember`, `ProjectWorkspace`, `UserPreference`, `Dialog.last_activity_at` + `ix_dialogs_project_activity_id`, `Message.author_user_id` + `ON DELETE RESTRICT` + `ck_messages_user_author_not_null` + `uq_messages_dialog_author_client_msg`, `MetaData(naming_convention=...)` и covering-индексы бюджета `ix_agent_runs_budget_global` / `ix_agent_runs_budget_user` с `USING COVERING INDEX`); добавлен `alembic check` в CI и тесты;
  - **Команды `5–7` чел., пагинация и `320:3`:** добавлены API/сервисы `members` (`GET/POST/DELETE`, лимит `7` участников, транзакционное удаление `ProjectWorkspace` при исключении) и `workspace`/`preferences` (`GET/PUT`, `MAX_SEEN_TOOLS = 32` на монотонных объединениях и полная ревалидация `WorkspaceState`), пагинация материалов (`Annotated[..., Query]`), квоты хранения (`max_projects_per_user`, `max_materials_per_project`, `max_dialogs_per_project`), read-first для диалогов модулей;
  - **Общие диалоги и `first-message`:** логика `trainer.py` разделена на `dialog.py`, `draft.py` и `trainer.py` с общим `track_shielded`; реализованы `POST /api/v1/projects/{project_id}/dialogs/first-message` (с повтором принятого первого хода после сбоя `502`/`429 accepted=True` через `_TurnLookupResult` / `_inspect_client_turn`), сортировка диалогов `last_activity_at DESC`, лимит `<= 1 running` на диалог (`409` vs `429`), per-turn контекст и проверка отзыва членства в Phase 2 (`404`);
  - **Security Hardening S1–S4, P0–P2 и фиксы многостороннего ревью:**
    - `S1`: учёт `failed` с `model_requests_cnt > 0` и `reap_stale_runs` в дневном UTC-бюджете по covering-индексам `agent_runs`;
    - `S2/S3`: опциональные `REGISTRATION_INVITE_CODE` (UTF-8 `hmac.compare_digest` против non-ASCII `500`) и `REGISTRATION_ALLOWED_EMAIL_DOMAINS` (очистка `@`), pre-check дубликата email до Argon2, ограниченный `RateLimiter` (`OrderedDict`, `max_keys=10_000`) и backoff, async `_get_dummy_password_hash`;
    - `S4` ч.1 + Storage DoS: общий лимит материалов хода `nonlocal remaining_total` в `_load_project_materials`, `max_length` в `AIEnvelope`/`DraftPayload`/`EvidenceQuote`/`SendMessageRequest.active_field`/`material_ids`, единый рекурсивный `_walk_json_structure` + JSON-лимит `65_536` байт;
    - периметр/БД/логи: `PRAGMA synchronous=NORMAL`, `hide_parameters=True` на `create_async_engine`, сокрытие `/docs`/`/redoc`/`/openapi.json` и `create_all()` в `LLM_ENV=prod`, безопасный `SecretRedactingFilter` для `uvicorn.access` (5-tuple) и параметризованных логов (`uvicorn*`/`httpx`/`httpcore*`/root), санитизация `SQLAlchemyError` и `_mark_run_failed`, безопасный runbook в `deploy/README.md` (`set -euo pipefail`, `stop backend`, тег отката образа и уникальный UTC-бэкап), актуализированные `.env.example` и `backend/README.md`;
  - перевыгружен [`contracts/openapi.json`](../../contracts/openapi.json) (`29` эндпоинтов + `Retry-After` в `429`), обновлен [`backend/scripts/load_test_3_accounts.py`](../../backend/scripts/load_test_3_accounts.py) (`--shared-project`, `--email-domain`, `65s` cap при `RATE_LIMITED`, допуск `DRAFT_STALE` в `--shared-project`);
  - **Сенсоры:** `ruff format --check backend` (`71` файл), `ruff check backend`, `mypy --config-file backend\pyproject.toml` (`49` файлов, `0` ошибок), `pytest backend\tests -q` (`72 passed`), живые `alembic upgrade head` + `alembic check` + `seed` + `hurl --test tests\smoke.hurl` (`10/10`, `228 ms`) + `load_test_3_accounts.py` (`7` аккаунтов `general`: `6×200 + 1×429 LLM_BUSY`, `replay_ok=true`, `apply_ok=true`; `3` аккаунта `research_plan`: `3×200`, `1×applied + 2×stale`, `apply_ok=true`), `docker compose -f deploy/docker-compose.yml config -q` (`OK`), `.\scripts\check-scope.ps1` (`OK`), 3-й проход `the-ruthless-reviewer` (`APPROVED`).
- Изменены контракты/решения: обновлён [`contracts/openapi.json`](../../contracts/openapi.json) (`29` эндпоинтов; в PR выносится отдельным коммитом `docs(contracts): ...`). Поля `research_plan.hypotheses` и `ProjectOverviewOut` Stage 1 сохранены без ломки до ответа `@shtukaturka228` в Miro.
- Нужно от других: `@adoroannegare` (`frontend`) — после влива PR будет доступен промежуточный `contracts/openapi.json` (`29` эндпоинтов: `members`, `workspace`, `preferences`, `first-message`, `author_name`); `@salkaroo` (`ai`) — к Шагу `1.2` (`8–9.12`) нужны канонические промпты `v2.1` и `E01–E12` для живого `AgentRunner`/PERS.
- Дальше: **Волна 1, Шаг 1.2 (`8–9.12`)** — живой `AgentRunner` + `gigachat.py` (`Semaphore(1)` на вызов + cooldown `2.0 с`), `S4` per-turn random nonce, `max_tokens`, slice-проверка `evidence_quotes`, тесты `3 / 7 / 15–21` аккаунтов и гейт `9.12` (`PERS` vs `Cloud.ru`).

## 2026-12-06 (финальная сверка Волны 1.1, исправление отката в `deploy/README.md` и синхронизация документации) — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано:
  - проведена полная аудит-сверка кода/БД/OpenAPI/тестов по итогам Этапа 0 (`PERS-spike`), Этапа 1 (`База`) и Волны 1 (`1.1`, `1.3–1.4`) вместе с 3-м проходом ревью **Codex**;
  - закрыто оставшееся `[P1]` замечание Codex в [`deploy/README.md`](../../deploy/README.md): убрано `|| true` при определении `BACKEND_TAG`, метаданные бэкапа и прежнего образа (`dreamforge-backend:rollback-${TS}`) сохраняются в `~/.dreamforge-rollback.env` (`umask 077`, `printf '%q'`), перед восстановлением БД проверяется непустой файл бэкапа и прежний образ, а при их отсутствии откат аварийно прерывается до `up -d --no-build backend`;
  - актуализирована вся документация проекта в зоне `backend`: [`backend/docs/backend-architecture-and-plan.md`](../../backend/docs/backend-architecture-and-plan.md), [`backend/docs/ai-engineer-package-v2.md`](../../backend/docs/ai-engineer-package-v2.md), [`backend/README.md`](../../backend/README.md), [`backend/AGENTS.md`](../../backend/AGENTS.md), [`AGENTS.md`](../../AGENTS.md), [`README.md`](../../README.md) и [`docs/decisions/0005-llm-json-contract-and-providers.md`](../../docs/decisions/0005-llm-json-contract-and-providers.md) (`12` таблиц, Alembic `0001–0002`, `29` маршрутов, `S1–S4` ч.1, `72 pytest` + `alembic check`);
  - пройдены сенсоры: `ruff format --check`, `ruff check`, `mypy --strict` (`49` файлов), `pytest` (`72 passed`), свежий `alembic upgrade head && alembic check`, `docker compose config -q`, `.\scripts\check-scope.ps1` (`OK`).
- Дальше: открыть/влить PR `dev/backend → main` с промежуточным `contracts/openapi.json` (`29` операций) и перейти к **Волне 1, Шаг 1.2 (`8–9.12`)**.
