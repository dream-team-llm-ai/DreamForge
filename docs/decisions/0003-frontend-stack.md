# 0003. Стек frontend и архитектура интеграции с `/api/v1`

> [!NOTE]
> Архитектурное решение по технологическому стеку SPA, роутингу, стилям, политике CSP, интеграции с `/api/v1` и тестированию `frontend/`.

- **Статус:** принято
- **Дата:** 2026-12-12
- **Затронутые роли:** frontend, backend, design, teamlead

## Контекст

SPA-интерфейс DreamForge должен покрывать 17 экранов Figma (`0:1`), двухпанельное рабочее пространство (`320:3`) с лимитом в 10 вкладок, 3 компактных потока («Материалы и анализ», «Встречи Daily / Demo / Retro», «Команда 5–7 чел.») и 10 режимов ИИ-тренера поверх замороженного REST-контракта `/api/v1` (`46` операций в [contracts/openapi.json](../../contracts/openapi.json)) при соблюдении строгого CSP в [deploy/Caddyfile](../../deploy/Caddyfile) (без внешних CDN-скриптов/шрифтов/изображений) и сроков Feature Freeze `14.12` / защиты `19.12`.

## Варианты

1. **React 19 + TypeScript 5.9 (`strict: true`) + Vite 7 + Vanilla CSS на токенах дизайн-системы + History API роутер + нативный HTTP-клиент поверх `fetch` (`AbortController`)**: минимальный размер бандла, прямой контроль над оптимистичным редактированием/конфликтами `409`, 0 сторонних UI-фреймворков и совместимость с CSP.
2. **Next.js / SSR + Tailwind + внешние библиотеки состояния/запросов (`react-router-dom`, `framer-motion`, TanStack Query)**: избыточная сложность, лишние зависимости в сжатом графике перед Feature Freeze и риск конфликтов со строгим стилем Figma и CSP.
3. **Переписывание на Vue 3 / Nuxt**: требует полной переделки готового Stage 1 UI без практического выигрыша к защите.

## Решение

Выбран **Вариант 1**:

- **Ядро UI и сборка:** `React 19.2.8`, `TypeScript 5.9.3` (`strict: true`, запрет `any`), `Vite 7.3.7`. В [frontend/vite.config.ts](../../frontend/vite.config.ts) настроен dev-proxy `/api → http://127.0.0.1:8000` с таймаутами `90_000` мс (на продакшене проксирование и fallback `try_files ... /index.html` обеспечивает Caddy).
- **Роутинг, декомпозиция workspace и стилизационная база:** минимальный роутер на стандартном History API ([frontend/src/router.ts](../../frontend/src/router.ts): `/login`, `/register`, `/projects`, `/projects/new`, `/projects/:id/onboarding`, `/projects/:id` + обратная совместимость со старыми hash-маршрутами) без `react-router-dom`. Рабочее пространство [Workspace.tsx](../../frontend/src/workspace/Workspace.tsx) декомпозировано через [WorkspaceContext.tsx](../../frontend/src/workspace/WorkspaceContext.tsx), доменные хуки (`useWorkspaceLayout`, `useWorkspaceData`, `useWorkspaceArtifacts`, `useWorkspacePlanning`, `useWorkspaceTrainer`) и подкомпоненты (`WorkspaceSidebar`, `WorkspacePanel`, `TrainerPanel`, `ConflictBar`). Вёрстка ведётся чистым CSS поверх дизайн-токенов (`styles.css`, `workspace.css`) с локальными SVG-ассетами, GPU-переходами (`transform`/`opacity`, `@media (prefers-reduced-motion: reduce)`) и адаптацией под смартфоны (`360–767px`: slide-over overlay drawer без перезаписи серверного `sidebar_collapsed`, `viewport-fit=cover`, `env(safe-area-inset-*)`, touch-цели `>= 40–44px`, `16px` поля ввода) и планшеты (`768–1023px`) при сохранении десктопной геометрии Figma (`>= 1024px`).
- **Единый HTTP-клиент и строгие контракты:**
  - Все типы DTO зафиксированы 1-в-1 с OpenAPI в [frontend/src/api/types.ts](../../frontend/src/api/types.ts).
  - Клиент [frontend/src/api/client.ts](../../frontend/src/api/client.ts) задаёт `API_BASE = '/api/v1'`, таймаут `90_000` мс (`>= 75 с`) через `AbortController`, заголовок `Authorization: Bearer <token>`, парсинг `ErrorResponse` и `Retry-After`, глобальную очистку токена и редирект на `/login` при `401` (только для авторизованных запросов, не сбрасывая ошибку входа на `/auth/login`).
  - В `localStorage` хранится **исключительно** JWT-токен (`TOKEN_STORAGE_KEY`); доменные данные, раскладка `320:3` (`workspaceStorage.ts`) и диалоги хранятся на сервере без тихого фолбэка в `localStorage`.
- **Версионность, трекинг прогресса и ИИ-тренер:**
  - Артефакты, спринты, бэклог и встречи используют дебаунс-очередь [useSaveQueue.ts](../../frontend/src/workspace/useSaveQueue.ts) с `expected_version`, сохранением локального ввода при `409 *_VERSION_CONFLICT`, отсутствием авто-`PUT` при `version === 0`, серверной фильтрацией Волны 2 (`backlog`, `materials`, `team-reviews`) и доменной обработкой `409/422` (`SPRINT_CAPACITY_EXCEEDED`, `ACTIVE_SPRINT_EXISTS`, `PROJECT_MEMBER_LIMIT_EXCEEDED`, `OWNER_CANNOT_LEAVE`); на обзоре проекта и в модалке участников добавлена подсказка рекомендуемого размера команды `5–7` человек.
  - [workspaceStorage.ts](../../frontend/src/workspace/workspaceStorage.ts) синхронизирует `GET/PUT /projects/{id}/workspace` и `GET/PUT /users/me/preferences` с монотонными списками `trainer_seen_tools` и `theory_seen_tools`.
  - [trainer.ts](../../frontend/src/api/trainer.ts) реализует ленивый `POST /dialogs/first-message`, передачу per-turn `mode`/`active_field`/`target_id`/`material_ids` (с трекингом `active_field` по всем артефактам и чипом выбранного поля над composer, переносом источников при `quick_replies` в том же режиме, кнопкой «Анализировать с тренером» для проведённых материалов и выбором цели встречи `team_review` «Новая встреча» / «Изменить текущую встречу»), 2-секундный polling при `409 GENERATION_IN_PROGRESS`, повтор с `Retry-After` при `429 LLM_BUSY`/`RATE_LIMITED`, восстановление при `409 DIALOG_ALREADY_EXISTS` и применение/отклонение черновиков (`POST /drafts/{id}/apply|dismiss`) с показом `duplicate_warnings` / деталей цели в `ProposalCard` и обработкой `409 DRAFT_STALE`.
  - Флаги `accountCapabilities` в [account.ts](../../frontend/src/api/account.ts) изолируют неподдерживаемые в MVP операции профиля/смены пароля/удаления аккаунта; замороженная мок-версия UI сохранена в отдельной ветке `maint/frontend-mocks`.
- **Тестирование:** `21` unit-, SSR- и гигиенический тест (`node --test` + Vite `ssrLoadModule` в [frontend/tests/api-integration.test.mjs](../../frontend/tests/api-integration.test.mjs)), `tsc --noEmit && vite build` и сквозная браузерная E2E-проверка.

## Последствия

- **frontend:** работа ведётся без добавления сторонних UI/routing-библиотек, с обязательной проверкой `api-integration.test.mjs`, `npm run build` и `check-scope.ps1` перед коммитом.
- **backend:** схема `/api/v1` (`46` операций) достаточна для сквозного MVP; при расширении профиля пользователя в будущем потребуется лишь добавить ручки в `/api/v1/auth/*` или `/users/me` и включить соответствующие флаги в `accountCapabilities`.
- **design:** дизайн-токены и локальные SVG полностью соответствуют макетам `0:1` и `320:3` и не требуют пересборки при переключении на продакшен.
- **teamlead:** архитектура исключает сетевые внешние зависимости в CSP, разделяет мок-снимок (`maint/frontend-mocks`) и продовую интеграцию (`dev/frontend` / `main`) и готова к выкладке на VPS.

## Обновление (2026-12-13)

- Контракт `/api/v1` расширен до **`72` операций на `54` путях**; временный флаг `accountCapabilities` удалён после прямого подключения профиля, логина, аватара, смены/сброса пароля, почтовых кодов Resend и удаления аккаунта.
- Внедрена дизайн-система [DESIGN.md](../../DESIGN.md) (`Operate`/`Read`, composite-only 60fps, `@starting-style`/`allow-discrete`, узкий split от `340px` с возвратом фокуса через `dialogFocus.ts`, WCAG AA, `RussianDateInput` `ДД.ММ.ГГГГ`), технический SEO под РФ ([seo.ts](../../frontend/src/seo.ts), `frontend/public/`), карточка «Подтверждённый вклад» (`DecisionTrail.tsx`), серверная причина `review_trigger` на Обзоре и lazy code splitting (макс. чанк `< 500 kB`).
- Набор проверок расширен до **`68` тестов** в `9` файлах `frontend/tests/*.test.mjs`.
