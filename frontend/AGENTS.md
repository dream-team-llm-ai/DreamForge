# Зона frontend (`frontend/`)

> [!NOTE]
> Правила для агента frontend-разработчика. Дополняют корневой [AGENTS.md](../AGENTS.md). Ветка: `dev/frontend`.

Можно менять: всё, кроме `backend/` и `team/status/backend.md` (см. [team/scopes.conf](../team/scopes.conf)).

## Стек и обязательные проверки

- **Стек:** `React 19`, `TypeScript 5.9`, `Vite 7` (`frontend/package.json`; итоговый ADR оформить в `docs/decisions/0003-frontend-stack.md`).
- **Обязательные команды из `frontend/`:** `npm install`, `npm run dev`, перед каждым коммитом — `npm run build` (`tsc --noEmit && vite build`). Из корня репозитория — `.\scripts\check-scope.ps1` → `OK`.

## Источники истины (не выдумывать DTO)

- **HTTP-контракт `/api/v1`:** [contracts/openapi.json](../contracts/openapi.json) (`21` операция Stage 1; расширяется в Волнах 1–2 с сохранением обратной совместимости).
- **Схемы `ArtifactResponse.data` (`ikr`, `research_plan`, `research_analysis`, `smarter`, `canvas`, канон `story_map`):** [backend/app/schemas/artifact.py](../backend/app/schemas/artifact.py) и [backend/docs/ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md).
- **Чеклист стыковки Vite SPA на REST API (включая `320:3` и команды `5–7` чел.):** [backend/docs/backend-architecture-and-plan.md](../backend/docs/backend-architecture-and-plan.md) (разделы `2.2` и `6.1`).
- **Запуск локального backend (`LLM_PROVIDER=mock` + `seed.py`):** [backend/README.md](../backend/README.md).
- **Макеты и спецификация Figma (`0:1` 17 экранов + `320:2` → `320:3` «Функциональная спецификация»):** [design/figma-links.md](../design/figma-links.md) и [contracts/ui-sitemap.md](../contracts/ui-sitemap.md) (ты согласующий, редактор — `design`). Обязательны к `19.12`: `Canvas` (`92:422` списками `{id,text}`), канонический `USM` (`92:632`; черновой `294:684` исключён), `Бэклог` (`92:842`), `Спринты` (`92:1052`), 3 компактных потока («Материалы и анализ», «Встречи Daily/Demo/Retro», «Команда 5–7 чел.») и все 6 разделов `320:3`.

## Обязательные инварианты интеграции с backend

1. **Границы зоны:** не менять файлы `backend/` ради обхода расхождений — закрывай отличия в TS-адаптере на клиенте или запрашивай правку контракта через Issue/PR.
2. **Сеть и прокси:** настрой `frontend/vite.config.ts` с dev-proxy `/api → http://127.0.0.1:8000` (не хардкодь origin в запросах; на VPS Caddy отдаёт SPA и `/api` с одного origin); HTTP-таймаут клиента ставь `>= 75 с`.
3. **Auth, проект и участники `5–7` человек:** используй JWT (`POST /auth/register` с `password >= 8`, `POST /auth/login`), асинхронный бутстрап через `GET /auth/me` + `GET /projects`, обработку `401` и хранение активного `project_id`. При возврате из онбординга редактируй проект через `PATCH /projects/{id}` (`name ↔ title`, без лишних полей). `PUT /onboarding` вызывай на финале шагов `0–2`. Поддерживай управление участниками (`GET/POST/DELETE /projects/{id}/members`, до 7 аккаунтов по точному email).
4. **Рабочее пространство `320:3`, артефакты и конфликты `5–7` редакторов:** перенеси состояние панелей/вкладок из `workspaceStorage.ts` (сейчас привязано к email) на серверные `GET/PUT /projects/{id}/workspace` и `GET/PUT /users/me/preferences` (макс. 10 вкладок, до 2 панелей, монотонное слияние флагов автооткрытия теории на аккаунт и тренера на `project+user`). Для `data` сохраняй TS-адаптер (`levels`/`funnel` ↔ `level_1..3`/`funnel_levels`, `criteria.timeBound` ↔ `time_bound`, `research|stories|sprints` ↔ `research_plan|story_map|sprint`), `Canvas` списками `{id,text}` и канон `USM 92:632`. При `version: 0` показывай пустую форму без авто-`PUT`; передавай `expected_version` / `revision` и сохраняй ввод пользователя при любом `409 *_VERSION_CONFLICT`. После `apply` обновляй ревизии.
5. **ИИ-тренер, `first-message` и HITL (`320:3` §04–05):** новый диалог сохраняй только при отправке первого сообщения (`POST /projects/{id}/dialogs/first-message` с клиентским UUID диалога), открывай существующие из `GET /dialogs` (отсортированы по `last_activity_at DESC`) и показывай автора в общих диалогах. При переключении инструментов сохраняй переписку в активном диалоге и передавай в каждом ходе актуальные `mode`, `active_field`, `target_id` + стабильный `client_message_id`. Разделяй `409 GENERATION_IN_PROGRESS` (polling `GET /dialogs/{id}` каждые `2 с`) vs `429 LLM_BUSY` (`Retry-After`). Подтверждай через `POST /drafts/{id}/apply|dismiss` (`apply` поддерживает вызов **без тела запроса** и опциональное `rationale`). В материалах используются текстовые сессии проведения и анализа (`GET/POST/PATCH /materials`); бинарная загрузка файлов и SSE вынесены в **Post-MVP (после 19.12)**.
6. **Запрет тихого фолбэка в `localStorage`:** при ошибке HTTP API показывай явную ошибку и не откатывайся молча в `localStorage`.
7. **Порядок PR и календарь до `19.12`:** по графику **Backend-first (`6–11.12`) → Стыковка Frontend (`11–13.12`)** до **`11.12`** `frontend` может спокойно довёрстывать недостающие экраны (`Canvas`, `USM`, `Бэклог`, `Спринты`, 3 компактных потока) и состояние `320:3` по публикуемому [contracts/openapi.json](../contracts/openapi.json) (`7.12` — промежуточный, `11.12` — Backend API Freeze), а привязка всех `17` фреймов, `6` разделов `320:3` и 3 потоков к `/api/v1` выполняется в **середине–конце Волны 2 (`11–13.12`, до заморозки `13.12`)**. Перед каждым PR делай `git merge origin/main`, проверяй `npm run build`, сквозной сценарий и `team/status/frontend.md`.
