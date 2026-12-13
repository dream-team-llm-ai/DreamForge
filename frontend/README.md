# Frontend (`frontend/`)

> [!NOTE]
> Рабочая папка роли `frontend` (@adoroannegare, @shtukaturka228) в ветке `dev/frontend`. Правила для ИИ-агента — в [AGENTS.md](AGENTS.md).

- **Задачи:** [Доска Miro](https://miro.com/app/board/uXjVEHRi8WA=/)
- **Стек и ADR:** `React 19`, `TypeScript 5.9` (`strict: true`), `Vite 7`, Vanilla CSS, History API роутер — [ADR 0003](../docs/decisions/0003-frontend-stack.md).
- **Контракты и база:**
  - HTTP-контракт (`/api/v1`, **`72` операции на `54` путях**): [contracts/openapi.json](../contracts/openapi.json)
  - Интегрированный SPA: `17` экранов `0:1`, `6` разделов `320:3`, визуальный и анимационный стандарт — [DESIGN.md](../DESIGN.md) (60fps composite-only, `@starting-style` / `allow-discrete`, узкий split от `340px`, WCAG AA, `44px` touch-цели, `RussianDateInput` `ДД.ММ.ГГГГ`), карточка «Подтверждённый вклад» ([DecisionTrail.tsx](src/workspace/DecisionTrail.tsx) + фильтр «Мой вклад» в истории версий), серверная причина `review_trigger` на Обзоре ([ProjectOverview.tsx](src/workspace/ProjectOverview.tsx)), SEO под РФ ([index.html](index.html) с OpenGraph `ru_RU` и JSON-LD `WebApplication`, динамические метатеги/canonical/robots в [src/seo.ts](src/seo.ts), статика в `public/`, `X-Robots-Tag` на приватных маршрутах в `deploy/Caddyfile` и опциональная подстановка `VITE_SITE_URL`/`DREAMFORGE_DOMAIN` при сборке в [vite.config.ts](vite.config.ts)), аккаунты (строгий allowlist `data:image/png|jpeg|webp;base64` в `AccountAvatar`), модерация `/admin`, поиск, уведомления, экспорт `/export`, FAQ и правовые страницы `pilot-2026-12` (**«Редакция учебного пилота УрФУ (ИРИТ-РТФ)»** с опциональными [`VITE_OPERATOR_NAME` / `VITE_OPERATOR_CONTACT`](.env.example)) ([backend/docs/backend-architecture-and-plan.md](../backend/docs/backend-architecture-and-plan.md), §§`2.1`, `2.2`, `6.1`)
  - Макеты: [Figma `0:1` + `320:3`](https://www.figma.com/design/Wc8RsitxHTpMnLFvn39kFY/Untitled?node-id=0-1) · Контракт ИИ: [ADR 0002](../docs/decisions/0002-backend-stack.md) · [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md)

## Архитектура интеграции (`/api/v1`)

- **Роутинг и прокси:** [src/router.ts](src/router.ts) (`/login`, `/register`, `/projects`, `/projects/new`, `/projects/:id/onboarding`, `/projects/:id`; на продакшене fallback в `deploy/Caddyfile`); в [vite.config.ts](vite.config.ts) настроен dev-proxy `/api → http://127.0.0.1:8000` (таймауты `90 с`).
- **HTTP-клиент и доменные модули:** [src/api/client.ts](src/api/client.ts) (`API_TIMEOUT_MS = 90_000`, `Authorization: Bearer <token>`, парсинг `ErrorResponse` + `Retry-After`, глобальный `401`, хранение в `localStorage` только JWT `TOKEN_STORAGE_KEY`, без тихого фолбэка) и строго типизированные модули [account.ts](src/api/account.ts), [projects.ts](src/api/projects.ts), [members.ts](src/api/members.ts), [artifacts.ts](src/api/artifacts.ts), [backlog.ts](src/api/backlog.ts), [sprints.ts](src/api/sprints.ts), [teamReviews.ts](src/api/teamReviews.ts), [trainer.ts](src/api/trainer.ts), [types.ts](src/api/types.ts).
- **Снимок с моками:** историческая мок-версия интерфейса без бэкенда сохранена в отдельной ветке `maint/frontend-mocks`.

## Локальный запуск (2 сервера) и проверки

1. **Backend (`127.0.0.1:8000`, `LLM_PROVIDER=mock`, см. [backend/README.md](../backend/README.md)):** подготовь `backend/.env` (`JWT_SECRET >= 32` байт), затем из `backend/`:
   ```powershell
   Push-Location backend
   .\.venv\Scripts\alembic.exe upgrade head
   .\.venv\Scripts\python.exe -m app.seed
   .\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000 --workers 1
   Pop-Location
   ```
   Демо-аккаунт сида («Сканер подписок»): `demo@dreamforge.local` / `DemoPass123!`.
2. **Frontend (`http://127.0.0.1:5173`):**
   ```powershell
   Push-Location frontend
   npm ci
   npm run dev -- --host 127.0.0.1 --port 5173
   Pop-Location
   ```
3. **Перед коммитом (`68` тестов):**
   ```powershell
   node --test frontend/tests/*.test.mjs
   Push-Location frontend; npm run build; Pop-Location
   .\scripts\check-scope.ps1
   ```

## Старт с ИИ-агентом
1. Один раз: `.\scripts\setup.ps1 frontend` (Windows) или `bash scripts/setup.sh frontend`.
2. Запрос агенту: `Моя роль — frontend. Прочитай AGENTS.md, frontend/AGENTS.md и contracts/openapi.json, сделай синхронизацию и помоги с задачей текущего спринта.`
