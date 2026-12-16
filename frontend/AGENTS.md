# Зона frontend (`frontend/`)

> [!NOTE]
> Правила для агента frontend-разработчика. Дополняют корневой [AGENTS.md](../AGENTS.md). Ветка: `dev/frontend`.

Можно менять: всё, кроме `backend/` и `team/status/backend.md` (см. [team/scopes.conf](../team/scopes.conf)).

## Статус и источники истины

- **Стек и UI:** `React 19`, `TypeScript 5.9` (`strict: true`, `0 any`), `Vite 7`, Vanilla CSS; `17` экранов `0:1`, `6` разделов `320:3`, дизайн-система и анимации в [DESIGN.md](../DESIGN.md), [ADR 0003](../docs/decisions/0003-frontend-stack.md).
- **Контракты:** HTTP DTO — [contracts/openapi.json](../contracts/openapi.json) (`73` операции на `55` путях); схемы `ArtifactResponse.data` — [backend/app/schemas/artifact.py](../backend/app/schemas/artifact.py); макеты — [Figma `0:1` + `320:3`](https://www.figma.com/design/Wc8RsitxHTpMnLFvn39kFY/Untitled?node-id=0-1).
- **Проверки:** `npx tsc --noEmit`, `node --test tests/*.test.mjs` (`141` тест), `npm run build` (`< 500 kB`, `0` внешних CDN) и `.\scripts\check-scope.ps1` → `OK`. Исторический мок-снимок — `maint/frontend-mocks`.

## Обязательные инварианты `/api/v1`

1. **Границы зоны:** не менять `backend/` и не раскрывать секреты `.env`.
2. **Сеть и хранилище:** [client.ts](src/api/client.ts) работает через `/api/v1` (таймаут `90 с`), `localStorage` хранит **только** JWT `TOKEN_STORAGE_KEY`; тихий фолбэк в `localStorage` **запрещён**.
3. **Auth (`5–7` чел.):** `GET /auth/me` на старте; при `401` (`auth !== false`) `unauthorizedHandler` проверяет `failedToken` и уводит на `/login`; профиль, коды почты и удаление аккаунта в [account.ts](src/api/account.ts).
4. **Workspace `320:3` и версии:** [workspaceStorage.ts](src/workspace/workspaceStorage.ts) и [useSaveQueue.ts](src/workspace/useSaveQueue.ts) синхронизируют `GET/PUT /workspace` + `/users/me/preferences` (`revision`, `409`, `trainer_style`, при `version === 0` без авто-`PUT`).
5. **ИИ-тренер:** ленивый `POST /dialogs/first-message`, per-turn `mode`/`style`/`active_field`/`target_id`, `2 с` polling при `409 GENERATION_IN_PROGRESS`, `Retry-After` при `429`, восстановление `409 DIALOG_ALREADY_EXISTS` и `409 DRAFT_STALE` с пересборкой.
