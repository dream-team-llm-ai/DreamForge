# Зона frontend (`frontend/`)

> [!NOTE]
> Правила для агента frontend-разработчика. Дополняют корневой [AGENTS.md](../AGENTS.md). Ветка: `dev/frontend`.

Можно менять: всё, кроме `backend/` и `team/status/backend.md` (см. [team/scopes.conf](../team/scopes.conf)).

## Стек и обязательные проверки

- **Стек:** `React 19`, `TypeScript 5.9`, `Vite 7` (`frontend/package.json`; итоговый ADR оформить в `docs/decisions/0003-frontend-stack.md`).
- **Обязательные команды из `frontend/`:** `npm install`, `npm run dev`, перед каждым коммитом — `npm run build` (`tsc --noEmit && vite build`). Из корня репозитория — `.\scripts\check-scope.ps1` → `OK`.

## Источники истины (не выдумывать DTO)

- **HTTP-контракт `/api/v1`:** [contracts/openapi.json](../contracts/openapi.json) (`21` операция на `16` путях в Stage 1).
- **Схемы `ArtifactResponse.data` (`ikr`, `research_plan`, `smarter`):** [backend/app/schemas/artifact.py](../backend/app/schemas/artifact.py).
- **Чеклист стыковки прототипа Vite на REST API:** [backend/docs/backend-architecture-and-plan.md](../backend/docs/backend-architecture-and-plan.md) (раздел `6.1`).
- **Запуск локального backend (`LLM_PROVIDER=mock` + `seed.py`):** [backend/README.md](../backend/README.md).
- **Макеты и карта экранов:** [design/figma-links.md](../design/figma-links.md) и [contracts/ui-sitemap.md](../contracts/ui-sitemap.md) (ты согласующий, редактор — `design`).

## Обязательные инварианты интеграции с backend

1. **Границы зоны:** не менять файлы `backend/` ради обхода расхождений — закрывай отличия в TS-адаптере на клиенте или запрашивай правку контракта через Issue/PR.
2. **Сеть и прокси:** настрой `frontend/vite.config.ts` с dev-proxy `/api → http://127.0.0.1:8000` (не хардкодь origin в запросах; на VPS Caddy отдаёт SPA и `/api` с одного origin); HTTP-таймаут клиента ставь `>= 75 с`.
3. **Auth и проект:** используй JWT (`POST /auth/register` с `password >= 8`, `POST /auth/login`), асинхронный бутстрап через `GET /auth/me` + `GET /projects`, обработку `401` и хранение активного `project_id`. При возврате из онбординга редактируй проект через `PATCH /projects/{id}` (не повторный `POST`; лишние поля вроде `name` дают `422` — маппи `name ↔ title`). `PUT /onboarding` вызывай на финале шагов `0–2`.
4. **Артефакты и optimistic locking:** для `data` задай явные TS-типы и маппинг (`levels`/`funnel[{id,text}]` ↔ `level_1_self_service..3`/`funnel_levels[{order,text}]`, `criteria.timeBound` ↔ плоский `time_bound`, вкл. `active_field`; UI-ключи `research|stories|sprints` ↔ API `research_plan|story_map|sprint`). При `version: 0` показывай пустую форму без авто-`PUT`. В `PUT` всегда передавай `expected_version`; при `409 ARTIFACT_VERSION_CONFLICT` сохраняй пользовательский ввод и перечитывай серверную версию. После `apply_draft` обновляй данные и `version` до следующего автосохранения.
5. **ИИ-тренер и HITL:** открывай/создавай диалоги через `GET /modules/{module}/dialog` / `POST /dialogs` (без синтетического `demo-smarter`), каждый ход отправляй со стабильным `client_message_id` (UUID). Разделяй ошибки: `409 GENERATION_IN_PROGRESS` → polling `GET /dialogs/{id}` каждые `2 с` по `turns[].run_status`; `429 LLM_BUSY` → жди `Retry-After` (не полли непринятый ход); `409 DRAFT_STALE` → перечитай артефакт и дай запросить свежий черновик. Подтверждай/отклоняй через `POST /drafts/{id}/apply|dismiss` (`apply` поддерживает вызов **без тела запроса**; опциональное `rationale` в Волне 2 не ломает старый вызов). При стыковке сначала подключись к Stage 1 `mock`, затем на VPS заработает живой PERS без смены DTO. В материалах к защите `19.12` используется текстовый ввод (`GET/POST /materials`, `material_ids`); загрузка файлов и SSE перенесены в **Post-MVP (после 19.12)**.
6. **Запрет тихого фолбэка в `localStorage`:** при ошибке HTTP API показывай явную ошибку и не откатывайся молча в `localStorage`. Моки `src/api/mock*.ts` оставляй только для изолированной вёрстки будущих невыпущенных модулей.
7. **Порядок PR и календарь до `19.12`:** целевая стыковка с API — **конец Волны 2 (`10–13.12`)**, заморозка к пилоту `>= 3` команд — **`13.12`**. Если экран требует нового API, сначала дождись мерджа совместимого `dev/backend → main`, сделай `git merge origin/main`, подключи экран, проверь `npm run build` и сквозной сценарий на локальном backend, допиши `team/status/frontend.md` и открой PR в `main`.
