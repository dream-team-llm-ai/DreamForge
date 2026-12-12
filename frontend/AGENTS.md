# Зона frontend (`frontend/`)

> [!NOTE]
> Правила для агента frontend-разработчика. Дополняют корневой [AGENTS.md](../AGENTS.md). Ветка: `dev/frontend`.

Можно менять: всё, кроме `backend/` и `team/status/backend.md` (см. [team/scopes.conf](../team/scopes.conf)).

## Текущий статус (Шаг `2.4` — интеграция `/api/v1` выполнена; далее полировка и пилот `14–18.12`)

- **Подключено к замороженному `/api/v1` (`46` операций на `33` путях):** все экраны Stage 1 + Волны 2 (`Canvas 92:422`, `USM 92:632`, `Бэклог 92:842`, `Спринты 92:1052`), 3 компактных потока («Материалы и анализ», «Встречи Daily/Demo/Retro», «Команда 5–7 чел.»), двухпанельный `workspace 320:3` и ИИ-тренер (`AIEnvelope`).
- **Документация и тесты:** оформлен [ADR 0003](../docs/decisions/0003-frontend-stack.md), актуализирован [README.md](README.md), интеграционные unit/SSR-тесты [api-integration.test.mjs](tests/api-integration.test.mjs) (`10/10`) и сквозной `/browser` E2E против локального `uvicorn` (`LLM_PROVIDER=mock`). Замороженный UI на моках оставлен в `maint/frontend-mocks`.
- **Дальнейший фокус (с `14.12` до `19.12`):** UI-полировка, проверка против VPS-стенда и пилота; не добавлять тяжёлые библиотеки без нового ADR.

## Стек, проверки и источники истины

- **Стек:** `React 19`, `TypeScript 5.9` (`strict: true`, `0 any`), `Vite 7`, Vanilla CSS ([ADR 0003](../docs/decisions/0003-frontend-stack.md)). Перед коммитом: `node --test frontend/tests/*.test.mjs`, `npm run build` (`tsc --noEmit && vite build`) из `frontend/` и `.\scripts\check-scope.ps1` → `OK`.
- **Источники истины:** HTTP DTO — [contracts/openapi.json](../contracts/openapi.json); схемы `ArtifactResponse.data` — [backend/app/schemas/artifact.py](../backend/app/schemas/artifact.py) и [backend/docs/ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md); спецификация стыковки — [backend/docs/backend-architecture-and-plan.md](../backend/docs/backend-architecture-and-plan.md) (§§`2.1`, `2.2`, `6.1`); макеты — [Figma `0:1` + `320:3`](https://www.figma.com/design/Wc8RsitxHTpMnLFvn39kFY/Untitled?node-id=0-1).

## Обязательные инварианты работы с `/api/v1`

1. **Границы зоны:** не менять `backend/` и не раскрывать секреты `backend/.env`; любые правки API запрашивать у `backend`.
2. **Сеть и хранилище:** [client.ts](src/api/client.ts) работает через `/api/v1` (таймаут `90 с` >= `75 с`), `localStorage` хранит **только** JWT `TOKEN_STORAGE_KEY`; тихий фолбэк доменных данных в `localStorage` **запрещён**.
3. **Auth и участники (`5–7`):** `GET /auth/me` на старте; при `401` (только при `auth !== false`) `unauthorizedHandler` проверяет `failedToken` и уводит на `/login`; `name ↔ title` в `PATCH /projects/{id}` (`extra="forbid"`); `accountCapabilities` в [account.ts](src/api/account.ts) отражает поддерживаемые сервером фичи профиля.
4. **Workspace `320:3` и версии:** [workspaceStorage.ts](src/workspace/workspaceStorage.ts) и [useSaveQueue.ts](src/workspace/useSaveQueue.ts) работают через `GET/PUT /workspace` + `/users/me/preferences` (`revision`, `409 *_VERSION_CONFLICT` без потери ввода, монотонные `trainer_seen_tools` / `theory_seen_tools`, при `version === 0` нет авто-`PUT`).
5. **ИИ-тренер:** ленивый `POST /dialogs/first-message`, per-turn `mode`/`active_field`/`target_id`, `2 с` polling при `409 GENERATION_IN_PROGRESS`, `Retry-After` при `429 LLM_BUSY`/`RATE_LIMITED`, обработка `409 DIALOG_ALREADY_EXISTS` и `POST /drafts/{id}/apply` без тела / `{rationale}`.
