# Зона frontend (`frontend/`)

> [!NOTE]
> Правила для агента frontend-разработчика. Дополняют корневой [AGENTS.md](../AGENTS.md). Ветка: `dev/frontend`.

Можно менять: всё, кроме `backend/` и `team/status/backend.md` (см. [team/scopes.conf](../team/scopes.conf)).

## Статус `2b01d02` и что делать прямо сейчас (Шаг `2.4` — объединение до `14.12`, далее полировка `14–18.12`)

- **Готово на backend (`main 2b01d02` — Backend API Freeze):** заморожены все **`46` операций `/api/v1` на `33` путях** в [contracts/openapi.json](../contracts/openapi.json), `16` таблиц БД (`Alembic 0001–0004`), все `10` режимов ИИ-тренера (`live GigaChat-2-Pro E01–E08 PASS`), команды `5–7` человек и серверный `workspace 320:3`.
- **Твой фокус прямо сейчас (до Feature Freeze `14.12`):**
  1. Подключить все **`17` экранов `0:1`**, **`6` разделов `320:3`** и 3 компактных потока («Материалы и анализ», «Встречи Daily/Demo/Retro», «Команда 5–7 чел.») к локальному `/api/v1` (`backend/.env`: `LLM_PROVIDER=mock`, см. [README.md](README.md)).
  2. Закрыть локальный **12-шаговый браузерный E2E** (и модули Волны 2 + `F5`) без подмен и без тихого фолбэка в `localStorage`.
  3. **Запросить фиксы у backend + дать решение по `research_title`:** если всплывут баги/расхождения DTO — открыть Issue/написать `backend`; отдельно до `14.12` подтвердить, вписывается ли 1 поле `research_plan.data.research_title` (`92:212`) до заморозки (карточку `product_concept` на ИКР отсекли, а `confirmed_ikr` UI не меняет).
  4. Оформить `docs/decisions/0003-frontend-stack.md` (по [шаблону ADR](../docs/decisions/0000-template.md)). *(С `14.12` — только полировка UI.)*

## Стек, проверки и источники истины

- **Стек:** `React 19`, `TypeScript 5.9`, `Vite 7` (`frontend/package.json`). Перед коммитом: `npm run build` (`tsc --noEmit && vite build`) из `frontend/` и `.\scripts\check-scope.ps1` → `OK`.
- **Источники истины:** HTTP DTO — [contracts/openapi.json](../contracts/openapi.json); схемы `ArtifactResponse.data` — [backend/app/schemas/artifact.py](../backend/app/schemas/artifact.py) и [backend/docs/ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md); чеклист стыковки SPA — [backend/docs/backend-architecture-and-plan.md](../backend/docs/backend-architecture-and-plan.md) (§§`2.1`, `2.2`, `6.1`); макеты — [Figma `0:1` + `320:3`](https://www.figma.com/design/Wc8RsitxHTpMnLFvn39kFY/Untitled?node-id=0-1) (канон `USM 92:632`; `294:684` исключён).

## Обязательные инварианты интеграции с backend

1. **Границы зоны:** не менять файлы `backend/` — любые правки API/DTO запрашивать для Шага `2.4` (обратная совместимость сохраняется).
2. **Сеть и прокси:** dev-proxy `/api → http://127.0.0.1:8000` в `frontend/vite.config.ts`, таймаут клиента **`>= 75 с`**, строгий запрет тихого отката в `localStorage` при ошибке API.
3. **Auth, проект и участники (`5–7`):** `POST /auth/register|login`, `GET /auth/me` + `GET /projects`, при `401` — на экран входа; `name ↔ title` в `PATCH /projects/{id}`; `PUT /onboarding` (`experience_level <= 1000`); `GET/POST/DELETE .../members`.
4. **Workspace `320:3` и конфликты:** перенести `workspaceStorage.ts` на `GET/PUT /projects/{id}/workspace` + `/users/me/preferences` (`revision`, при `version: 0` не слать авто-`PUT`, при `409` сохранять ввод пользователя). Маппинг: `research|stories|sprints ↔ research_plan|story_map|sprint`, `timeBound ↔ time_bound`, `Canvas` списками `{id, text}`.
5. **ИИ-тренер (`320:3` §04–05):** новый чат — через `POST /projects/{id}/dialogs/first-message` при 1-м сообщении; при смене вкладки передавать свежие `mode`, `active_field`, `target_id` + `client_message_id`; `409 GENERATION_IN_PROGRESS` → polling `GET /dialogs/{id}` каждые `2 с`, `429 LLM_BUSY` → пауза по `Retry-After`; `POST /drafts/{id}/apply` без тела / `{}` / `{rationale}`.
6. **Порядок PR:** перед PR делать `git merge origin/main`, проверять `npm run build`, сквозной E2E и [team/status/frontend.md](../team/status/frontend.md).
