# Зона frontend (`frontend/`)

> [!NOTE]
> Правила для агента frontend-разработчика. Дополняют корневой [AGENTS.md](../AGENTS.md). Ветка: `dev/frontend`.

Можно менять: всё, кроме `backend/` и `team/status/backend.md` (см. [team/scopes.conf](../team/scopes.conf)).

## Текущий статус (Этапы 1–4 пост-аудита поверх `5f80440` на `dev/fullstack` → выкладка и защита `19.12`)

- **Подключено к `/api/v1` (`73` операции на `55` путях):** все экраны Stage 1 + Волны 2 (`Canvas 92:422`, `USM 92:632`, `Бэклог 92:842`, `Спринты 92:1052`), 3 компактных потока («Материалы и анализ», «Встречи Daily/Demo/Retro» с секцией «Улучшения и договорённости» выше свёрнутых блоков, «Команда 5–7 чел.»), двухпанельный `workspace 320:3` (узкий split `< 340px`, явные подписи «Левая панель» / «Правая панель» и «Переместить сюда»), живой поиск по текущему проекту ([WorkspaceSearch.tsx](src/workspace/WorkspaceSearch.tsx), [workspaceSearchModel.ts](src/workspace/workspaceSearchModel.ts)), обработка `409 DRAFT_STALE` в [Trainer.tsx](src/workspace/Trainer.tsx) / [useWorkspaceTrainer.ts](src/workspace/hooks/useWorkspaceTrainer.ts) (блокировка `Apply`, показ версий, кнопка «Пересобрать по последней версии»), карточка «Подтверждённый вклад» (`DecisionTrail` + фильтр «Мой вклад» + бейдж `Текущая`), частный Markdown-экспорт «Память решений» с опцией «Передай решение» (`decisionCardExport.ts`), «Карта последствий» (`ImpactMap`), `review_trigger` и персональный recap «Что изменилось для меня» на Обзоре, мягкая проверка ИКР 6.2 (`Ikr.tsx`), «Задание для агента» в Бэклоге с `result_url` (`http/https`, `rel="noopener noreferrer"`), медианой `cycle_time` и открытием модалки по клику на название, легенда сохранения/пересмотра в `ProjectExport`, аккаунты, `/admin`, `/search`, `/notifications`, `/faq` и правовые страницы `pilot-2026-12`.
- **Дизайн-система, 60fps, SEO и A11y:** единый стандарт зафиксирован в [DESIGN.md](../DESIGN.md) (`Operate`/`Read`, `Vanilla CSS` без тяжёлых UI/animation-библиотек, локальный `@fontsource/inter`, `dialogFocus` возврат фокуса, `RussianDateInput` `ДД.ММ.ГГГГ` ↔ `YYYY-MM-DD`, только `transform`/`opacity` + `allow-discrete`, `prefers-reduced-motion: reduce`, WCAG AA, `>= 44px` coarse touch-таргеты) + технический SEO ([seo.ts](src/seo.ts), `robots.txt`, `sitemap.xml`, `og-cover.png`, `JSON-LD`).
- **Документация и тесты:** оформлен [ADR 0003](../docs/decisions/0003-frontend-stack.md), актуализирован [README.md](README.md), `127` unit/SSR/policy тестов в `15` файлах (`node --test frontend/tests/*.test.mjs`) + браузерные проходы (`390–1440px` + узкий split `~372px`). Замороженный UI на моках оставлен в `maint/frontend-mocks`.
- **Дальнейший фокус (до `19.12`):** проверка против VPS-стенда и пилоты; не добавлять тяжёлые библиотеки без нового ADR.

## Стек, проверки и источники истины

- **Стек:** `React 19`, `TypeScript 5.9` (`strict: true`, `0 any`), `Vite 7`, Vanilla CSS ([ADR 0003](../docs/decisions/0003-frontend-stack.md)). Перед коммитом: `node --test frontend/tests/*.test.mjs`, `npm run build` (`tsc --noEmit && vite build`) из `frontend/` и `.\scripts\check-scope.ps1` → `OK`.
- **Источники истины:** HTTP DTO — [contracts/openapi.json](../contracts/openapi.json); схемы `ArtifactResponse.data` — [backend/app/schemas/artifact.py](../backend/app/schemas/artifact.py) и [backend/docs/ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md); спецификация стыковки — [backend/docs/backend-architecture-and-plan.md](../backend/docs/backend-architecture-and-plan.md) (§§`2.1`, `2.2`, `6.1`); макеты — [Figma `0:1` + `320:3`](https://www.figma.com/design/Wc8RsitxHTpMnLFvn39kFY/Untitled?node-id=0-1).

## Обязательные инварианты работы с `/api/v1`

1. **Границы зоны:** не менять `backend/` и не раскрывать секреты `backend/.env`; любые правки API запрашивать у `backend`.
2. **Сеть и хранилище:** [client.ts](src/api/client.ts) работает через `/api/v1` (таймаут `90 с` >= `75 с`), `localStorage` хранит **только** JWT `TOKEN_STORAGE_KEY`; тихий фолбэк доменных данных в `localStorage` **запрещён**.
3. **Auth и участники (`5–7`):** `GET /auth/me` на старте; при `401` (только при `auth !== false`) `unauthorizedHandler` проверяет `failedToken` и уводит на `/login`; `name ↔ title` в `PATCH /projects/{id}` (`extra="forbid"`); профиль, логин, смена пароля, аватар (строгий allowlist `data:image/png|jpeg|webp;base64`), коды почты и удаление аккаунта подключены напрямую в [account.ts](src/api/account.ts) (`/auth/me*`, `/auth/password-reset/*`).
4. **Workspace `320:3` и версии:** [workspaceStorage.ts](src/workspace/workspaceStorage.ts) и [useSaveQueue.ts](src/workspace/useSaveQueue.ts) работают через `GET/PUT /workspace` + `/users/me/preferences` (`revision`, `409 *_VERSION_CONFLICT` без потери ввода, монотонные `trainer_seen_tools` / `theory_seen_tools`, при `version === 0` нет авто-`PUT`).
5. **ИИ-тренер:** ленивый `POST /dialogs/first-message`, per-turn `mode`/`active_field`/`target_id`, `2 с` polling при `409 GENERATION_IN_PROGRESS`, `Retry-After` при `429 LLM_BUSY`/`RATE_LIMITED`, обработка `409 DIALOG_ALREADY_EXISTS` и `POST /drafts/{id}/apply` без тела / `{rationale}`.
