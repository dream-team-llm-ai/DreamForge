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
