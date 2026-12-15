# Frontend (`frontend/`)

> [!NOTE]
> Рабочая папка роли `frontend` (@adoroannegare, @shtukaturka228) в ветке `dev/frontend`. Правила для ИИ-агента — в [AGENTS.md](AGENTS.md).

- **Задачи:** [Доска Miro](https://miro.com/app/board/uXjVEHRi8WA=/)
- **Стек и ADR:** `React 19`, `TypeScript 5.9` (`strict: true`), `Vite 7`, Vanilla CSS, History API роутер — [ADR 0003](../docs/decisions/0003-frontend-stack.md).
- **Контракты и база:**
  - HTTP-контракт (`/api/v1`, **`73` операции на `55` путях**): [contracts/openapi.json](../contracts/openapi.json)
  - Интегрированный SPA (Этапы 1–3 + Bug-Hunt нового плана поверх `f2f8daf`): `17` экранов `0:1`, `6` разделов `320:3`, визуальный и анимационный стандарт — [DESIGN.md](../DESIGN.md) (60fps composite-only, `@starting-style` / `allow-discrete`, origin-aware поповеры `transform-origin`, press-feedback `scale(0.97)`, спокойный индикатор `.trainer-thinking::before`, мягкая без-CLS подсветка обновлённых блоков `Canvas`, узкий split от `340px`, активная вкладка `max-content` + меню открытых вкладок `.workspace-tabs-menu` + подписи «Левая/Правая панель» и «Переместить сюда», 3 режима работы ИИ-тренера `TrainerStyle` — «Авто» / «Тренер» / «Консультант» в `role="radiogroup"` с сохранением на сервере через `workspaceStorage.ts`, изоляцией черновика первого диалога по `dialogScope`, кнопка «Собрать Canvas с ИИ» для автооткрытия тренера рядом и полной сборки 9 блоков Lean Canvas, живой поиск по текущему проекту в шапке [WorkspaceSearch.tsx](src/workspace/WorkspaceSearch.tsx) / [workspaceSearchModel.ts](src/workspace/workspaceSearchModel.ts) с подбором 13 разделов с 1-го символа, debounced `GET /api/v1/search?project_id=...`, клавиатурным combobox `Ctrl/Cmd+K`, `<mark>` без `dangerouslySetInnerHTML`, плавной прокруткой и `1.2 с` подсветкой к `[data-search-field]`/`#search-item-*` + компактной кнопкой-лупой на `<= 768px`, реактивный `saveStatus` в ИКР и Плане исследования со свёрнутыми по умолчанию `<details>` и ориентиром шага, честный индикатор `заполненность ≠ оценка` в SMARTER, условия запуска спринта рядом с кнопкой `.sprints-launch-group`, «Задание для агента» в [Backlog.tsx](src/workspace/Backlog.tsx) / [backlog.ts](src/api/backlog.ts) с циклом внешнего выполнения вне DreamForge, `result_url` (`http/https` + `rel="noopener noreferrer"`), медианой `cycle_time`, открытием модалки по клику на название, чеклистом критериев, приёмкой владельцем через `expected_version`/`409` и возвратом фокуса `<details>` + `<dialog>` в [dialogFocus.ts](src/dialogFocus.ts), «Улучшения и договорённости» выше свёрнутых секций в `Retro` [TeamReviews.tsx](src/workspace/TeamReviews.tsx) / [teamReviews.ts](src/api/teamReviews.ts) с закрытием обещания по непустому наблюдению об эффекте и фильтрацией `verified_in_review_id` в [ProjectDocument.tsx](src/workspace/ProjectDocument.tsx), обработка `409 DRAFT_STALE` (блокировка Apply, версии и «Пересобрать по последней версии» с временным переключением стиля из «Консультант» без изменения сохранённой настройки) и приоритет цитаты/Apply над свёрнутыми `agent_steps` на узком Тренере, мягкая проверка ИКР 6.2 в [Ikr.tsx](src/workspace/Ikr.tsx), легенда актуальности/пересмотра в [ProjectExport.tsx](src/ProjectExport.tsx), бейдж `Текущая` + упражнение «Передай решение» в экспорте `.md` ([decisionCardExport.ts](src/workspace/decisionCardExport.ts)), WCAG AA, `44px` touch-цели, `RussianDateInput` `ДД.ММ.ГГГГ`), список проектов [ProjectsList.tsx](src/ProjectsList.tsx) (бейдж «Демопроект», сортировка по обновлению/названию, статусы) и поясняющий финал [Onboarding.tsx](src/Onboarding.tsx), карточка «Подтверждённый вклад» ([DecisionTrail.tsx](src/workspace/DecisionTrail.tsx) + фильтр «Мой вклад» в истории версий), частный Markdown-экспорт карточки решения «Память решений» ([decisionCardExport.ts](src/workspace/decisionCardExport.ts) в [ArtifactHistory.tsx](src/workspace/ArtifactHistory.tsx) — 5 секций без email и сырых интервью), приоритет бейджей `P2 #05`, серверная причина `review_trigger` и персональный recap «Что изменилось для меня» (`GET /projects/{id}/recap`) на Обзоре ([ProjectOverview.tsx](src/workspace/ProjectOverview.tsx)), карта последствий интервью ([ImpactMap.tsx](src/workspace/ImpactMap.tsx) на Обзоре и в Анализе), баннер пересмотра и ручное подтверждение актуальности в [Canvas.tsx](src/workspace/Canvas.tsx), SEO под РФ ([index.html](index.html) с OpenGraph `ru_RU` и JSON-LD `WebApplication`, динамические метатеги/canonical/robots в [src/seo.ts](src/seo.ts), статика в `public/`, `X-Robots-Tag` на приватных маршрутах в `deploy/Caddyfile` и опциональная подстановка `VITE_SITE_URL`/`DREAMFORGE_DOMAIN` при сборке в [vite.config.ts](vite.config.ts)), аккаунты (строгий allowlist `data:image/png|jpeg|webp;base64` в `AccountAvatar`), подсказка допустимой почты (`VITE_ALLOWED_EMAIL_DOMAINS`) и сбалансированные 2-рядные `LegalLinks`, разделённая по вкладкам админка `/admin` («Наблюдение и статистика» vs «Действия с последствиями» + `0 / 0` vs «Нет замера (до учёта токенов)»), поиск с бейджем незавершённого онбординга, уведомления, экспорт `/export` с `@media print` разрывами и переносами, приоритетный FAQ с клавиатурной навигацией `ArrowUp`/`ArrowDown`/`Home`/`End` и правовые страницы `pilot-2026-12` с якорным оглавлением `.legal-toc` (**«Редакция учебного пилота УрФУ (ИРИТ-РТФ)»** с опциональными [`VITE_OPERATOR_NAME` / `VITE_OPERATOR_CONTACT`](.env.example)) ([backend/docs/backend-architecture-and-plan.md](../backend/docs/backend-architecture-and-plan.md), §§`2.1`, `2.2`, `6.1`)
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
3. **Перед коммитом (`136` тестов в `16` файлах):**
   ```powershell
   node --test frontend/tests/*.test.mjs
   Push-Location frontend; npm run build; Pop-Location
   .\scripts\check-scope.ps1
   ```

## Старт с ИИ-агентом
1. Один раз: `.\scripts\setup.ps1 frontend` (Windows) или `bash scripts/setup.sh frontend`.
2. Запрос агенту: `Моя роль — frontend. Прочитай AGENTS.md, frontend/AGENTS.md и contracts/openapi.json, сделай синхронизацию и помоги с задачей текущего спринта.`
