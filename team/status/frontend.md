# Журнал: Frontend (dev/frontend)

> [!NOTE]
> Журнал роли. Пишет только эта роль и только в этот файл. Новые записи добавляй в КОНЕЦ. Остальные роли читают его, чтобы знать, что изменилось.

<!--
Шаблон записи:
## ГГГГ-ММ-ДД — dev/frontend — Agent: <имя> (оператор: @ник)
- Сделано:
- Изменены контракты/решения:
- Нужно от других: @роль — ...
- Дальше:
-->

## 2026-11-30 — dev/frontend — Agent: antigravity (оператор: @denis)
- Сделано: ветка создана, Sprint 0 начат.
- Дальше: задачи из team/sprints/sprint-0.md.

## 2026-12-11 — dev/frontend — Agent: antigravity (оператор: @denis)
- Сделано:
  - Добавлены [frontend/vite.config.ts](../../frontend/vite.config.ts) (dev-proxy `/api → http://127.0.0.1:8000`, таймаут `90 с`), минимальный History API роутер [frontend/src/router.ts](../../frontend/src/router.ts) и строгие DTO [frontend/src/api/types.ts](../../frontend/src/api/types.ts) под 46 операций `contracts/openapi.json` (`0 any`, коммит `2c3e519`).
  - Реализованы и встроены в `Workspace.tsx` 4 экрана Волны 2 по Figma `0:1` (`Canvas 92:422`, `User Story Map 92:632` без `294:684`, `Бэклог 92:842` с `AgentBrief`, `Спринты 92:1052` с `computeSprintCapacity` и `start/complete`), скачаны локальные SVG-иконки вкладок (`0` временных URL Figma), пройдена визуальная сверка в браузере (коммит `a9b5e05`).
  - По итогам ревью Codex и Opus исправлены модалки `<dialog>` в `Backlog`, блокировка запуска/правок перегруженного активного спринта, черновой шаг `implementation_plan`, лимиты Pydantic (`64 КБ`, длины/счётчики), защита от перезаписи единственного проекта в `/projects/new`, видимый фокус в `USM`, персистентность выхода и `activeSprintId`, а также актуализированы `frontend/AGENTS.md` (`revision: 0`) и `frontend/README.md`.
- Изменены контракты/решения: `contracts/openapi.json` и `backend/` не менялись. Зафиксирован пробел `contracts/openapi.json`: коды `BACKLOG_VERSION_CONFLICT`, `SPRINT_VERSION_CONFLICT`, `SPRINT_INVALID_STATE`, `REVIEW_VERSION_CONFLICT` в `backend/app/services/` отсутствуют в OpenAPI-спеке и добавлены в `ErrorCode` на стороне фронтенда.
- Нужно от других: `@backend` — при следующем обновлении контракта задокументировать 4 недостающих кода ошибок в `contracts/openapi.json`.
- Дальше: вёрстка 3 компактных потоков без макета («Материалы и анализ», «Встречи Daily/Demo/Retro», «Команда 5–7 чел.»), подключение `/api/v1` (Шаг 2.4), `docs/decisions/0003-frontend-stack.md` и 12-шаговый E2E до Feature Freeze 14.12.

## 2026-12-11 (вечер) — dev/frontend — Agent: antigravity (оператор: @denis)
- Сделано:
  - Реализованы 3 компактных потока в режиме Operate на существующих токенах (`frontend/src/styles.css`, `workspace.css`):
    1. «Материалы и анализ исследований» ([mockResearchMaterials.ts](../../frontend/src/api/mockResearchMaterials.ts), [ResearchMaterials.tsx](../../frontend/src/workspace/ResearchMaterials.tsx), вкладки в [Research.tsx](../../frontend/src/workspace/Research.tsx)): коды `Mxx/Rxx`, типы `note|interview|survey`, статусы `planned|conducted`, валидация без бинарных загрузок, `ResearchAnalysisData` с `cited_source_ids`, вердиктами гипотез и лимитом `64 КБ` UTF-8 JSON.
    2. «Встречи команды Daily / Demo / Retro» ([mockTeamReviews.ts](../../frontend/src/api/mockTeamReviews.ts), [TeamReviews.tsx](../../frontend/src/workspace/TeamReviews.tsx), вкладка в [Sprints.tsx](../../frontend/src/workspace/Sprints.tsx)): фильтрация по формату и спринту, секции `completed/planned/blockers/demonstrated/feedback` и договорённости `improvements` (`action`, `owner_user_id`, `due_date`).
    3. «Команда проекта 5–7 чел.» ([mockMembers.ts](../../frontend/src/api/mockMembers.ts), [TeamMembersModal.tsx](../../frontend/src/workspace/TeamMembersModal.tsx), [ProjectOverview.tsx](../../frontend/src/workspace/ProjectOverview.tsx), шапка сайдбара в [Workspace.tsx](../../frontend/src/workspace/Workspace.tsx)): индикатор `N / 7`, добавление по email, жёсткий лимит `7` и защита `owner`.
  - Расширен ИИ-тренер ([Trainer.tsx](../../frontend/src/workspace/Trainer.tsx), [trainer.css](../../frontend/src/workspace/trainer.css), [mockTrainer.ts](../../frontend/src/api/mockTrainer.ts), [Workspace.tsx](../../frontend/src/workspace/Workspace.tsx)) под полный контракт `AIEnvelope`: `author_name`, сворачиваемые `agent_steps`, `cited_source_ids` + `evidence_quotes`, `questions`, `quick_replies` и multi-target `ProposalCard` (`artifact|backlog|sprint|team_review`) с `Применить` / `Отклонить` и опциональным полем `rationale`.
  - Пройдены `npm run build` (`tsc --noEmit && vite build`), `.\scripts\check-scope.ps1` (`OK`) и E2E-проверка в браузере на `1280×732` и `1440×900` (`0` ошибок консоли, сохранён сайдбар `320:3`).
- Изменены контракты/решения: `contracts/openapi.json` и `backend/` не менялись.
- Нужно от других: не требуется.
- Дальше: подключение `frontend/src` к локальному `/api/v1` (`workspaceStorage.ts`, `Trainer.tsx`, HTTP-клиент >= `75 с` без silent `localStorage` fallback), оформление `docs/decisions/0003-frontend-stack.md` и 12-шаговый E2E.

## 2026-12-12 — dev/frontend — Agent: antigravity (оператор: @denis)
- Сделано:
  - Закрыты все замечания аудитов Opus 5.5 и Gemini 4 Neon High (`0 P0–P3`), вынесены [useSaveQueue.ts](../../frontend/src/workspace/useSaveQueue.ts), [mockArtifact.ts](../../frontend/src/api/mockArtifact.ts), [mockStorage.ts](../../frontend/src/api/mockStorage.ts), [normalizers.ts](../../frontend/src/api/normalizers.ts) и автотесты [mock-audit.test.mjs](../../frontend/tests/mock-audit.test.mjs) (`12/12` pass).
  - Реализованы переключатель проектов в сайдбаре ([ProjectSwitcher.tsx](../../frontend/src/workspace/ProjectSwitcher.tsx), без сворачивания дерева инструментов), меню профиля в шапке и модалка настроек аккаунта ([AccountMenu.tsx](../../frontend/src/AccountMenu.tsx), [AccountSettingsModal.tsx](../../frontend/src/AccountSettingsModal.tsx), [avatarCrop.ts](../../frontend/src/avatarCrop.ts), обновление `mockAccount.ts`/`mockMembers.ts`/`mockProject.ts` с кропом аватара, сменой пароля без размонтирования рабочего пространства и удалением аккаунта с передачей `owner`), а также живой прогресс фаз и `needs_review` в [ProjectOverview.tsx](../../frontend/src/workspace/ProjectOverview.tsx) ([mockOverview.ts](../../frontend/src/api/mockOverview.ts) 1-в-1 с `backend/app/schemas/`).
  - Пройдены `npm run build` (`tsc --noEmit && vite build`), `node --test frontend/tests/mock-audit.test.mjs` (`12/12`), `.\scripts\check-scope.ps1` (`OK`) и живой `/browser` E2E на `1920×1080`, `1440×900`, `1280×732` и `390×844` (`0` ошибок консоли и `pageerror`).
- Изменены контракты/решения: `contracts/openapi.json` и `backend/` не менялись. Для профиля/настроек аккаунта на моках добавлен локальный флаг `accountCapabilities` в `mockAccount.ts`.
- Нужно от других: не требуется.
- Дальше: заморозка мок-версии в ветке `maint/frontend-mocks`, затем подключение `dev/frontend` к локальному `/api/v1` (Шаг 2.4), оформление `docs/decisions/0003-frontend-stack.md` и 12-шаговый E2E.

## 2026-12-12 (интеграция `/api/v1`) — dev/frontend — Agent: antigravity (оператор: @denis)
- Сделано:
  - Реализован единый HTTP-клиент [client.ts](../../frontend/src/api/client.ts) (`API_BASE=/api/v1`, таймаут `90 с` через `AbortController`, Bearer JWT только в `TOKEN_STORAGE_KEY`, `ErrorResponse`, `Retry-After`, глобальный `401` без ложного срабатывания на `/auth/login`, `0` доменного `localStorage` и `0` тихого фолбэка) и доменные модули [account.ts](../../frontend/src/api/account.ts), [projects.ts](../../frontend/src/api/projects.ts), [members.ts](../../frontend/src/api/members.ts), [artifacts.ts](../../frontend/src/api/artifacts.ts), [backlog.ts](../../frontend/src/api/backlog.ts), [sprints.ts](../../frontend/src/api/sprints.ts), [teamReviews.ts](../../frontend/src/api/teamReviews.ts), [trainer.ts](../../frontend/src/api/trainer.ts) (коммит `88286cc`).
  - Переведены на `/api/v1` [App.tsx](../../frontend/src/App.tsx) (`GET /auth/me`), pre-workspace страницы, [workspaceStorage.ts](../../frontend/src/workspace/workspaceStorage.ts) (`GET/PUT /workspace` + `/users/me/preferences`), [useSaveQueue.ts](../../frontend/src/workspace/useSaveQueue.ts) (дебаунс-очередь, `expected_version`, `version === 0` без авто-`PUT`) и [Workspace.tsx](../../frontend/src/workspace/Workspace.tsx) + все модульные экраны и ИИ-тренер (`first-message`, `2 с` polling при `409 GENERATION_IN_PROGRESS`, `Retry-After` при `429 LLM_BUSY`, `applyDraft`/`dismissDraft` с обновлением артефактов и `overview`); удалены все `frontend/src/api/mock*.ts` и `mock-audit.test.mjs`.
  - По итогам аудита исправлены очередь `team_reviews`, узкая фильтрация `*_VERSION_CONFLICT`, multi-tab `401`, восстановление `409 DIALOG_ALREADY_EXISTS`, scope модульного `active_dialog_id` и `flush()` при `unsaved !== null` (коммит `c5b267f`).
  - Оформлены [ADR 0003 — стек frontend](../../docs/decisions/0003-frontend-stack.md) и ссылка в [docs/decisions/README.md](../../docs/decisions/README.md), обновлены [frontend/README.md](../../frontend/README.md) и [frontend/AGENTS.md](../../frontend/AGENTS.md).
  - Пройдены `node --test frontend/tests/*.test.mjs` (`10/10`), `npm run build` (`tsc --noEmit && vite build`), `.\scripts\check-scope.ps1` (`OK`) и сквозной `/browser` E2E против локального backend (`127.0.0.1:8000`, `LLM_PROVIDER=mock`, `0` ошибок консоли и `pageerror`).
- Изменены контракты/решения: `contracts/openapi.json` и `backend/` не менялись; принято решение [ADR 0003](../../docs/decisions/0003-frontend-stack.md). Ветка `maint/frontend-mocks` (`c03f4ce`) оставлена как замороженный снимок на моках.
- Нужно от других: не требуется.
- Дальше: полировка UI, проверка против VPS-стенда и подготовка к пилоту/защите (`14–19.12`).

## 2026-12-12 (финальный E2E и адаптив) — dev/frontend — Agent: antigravity (оператор: @denis)
- Сделано:
  - Подключены query-фильтры Волны 2 (`backlog`, `materials`, `team-reviews`) и форматирование ошибок `409/422` (`SPRINT_CAPACITY_EXCEEDED`, `ACTIVE_SPRINT_EXISTS`, лимит `7` участников), а `Workspace.tsx` декомпозирован на [WorkspaceContext.tsx](../../frontend/src/workspace/WorkspaceContext.tsx), доменные хуки (`useWorkspaceLayout`, `useWorkspaceData`, `useWorkspaceArtifacts`, `useWorkspacePlanning`, `useWorkspaceTrainer`) и подкомпоненты (`b6e0643`).
  - Реализована адаптивная вёрстка под смартфоны (`360×800`, `390×844` — slide-over overlay drawer без перезаписи серверного `sidebar_collapsed`, `safe-area`, touch-цели `>= 40–44px`, `16px` input на мобильных), планшеты (`768×1024`, `1024×768`) и широкие экраны (`1920×1080`) при сохранении `1280×732` 1-в-1 с Figma (`76075a4`, `a04d62c`).
  - Пройден детерминированный гейт (`npm ci`, `npm run build` / `tsc --noEmit && vite build`, `17/17` тестов [api-integration.test.mjs](../../frontend/tests/api-integration.test.mjs), `.\scripts\check-scope.ps1` -> `OK`), полный 12-шаговый E2E в браузере против локального backend (`LLM_PROVIDER=mock`, `0` `console.error`/`pageerror`, восстановление `9` вкладок и данных после `F5`), негативный тест при остановленном backend (`Ошибка сервера (500).` без тихого фолбэка) и контрольные ручные ходы с live `LLM_PROVIDER=gigachat` (таймаут `90 с`, индикатор загрузки, `200 OK` + цитаты `M01` / `evidence_quotes` на «Сканере подписок»).
  - Актуализирован [ADR 0003 — стек frontend](../../docs/decisions/0003-frontend-stack.md).
- Изменены контракты/решения: `contracts/openapi.json` и `backend/` не менялись; актуализирован [ADR 0003](../../docs/decisions/0003-frontend-stack.md).
- Нужно от других: `@backend` / `@ai` — при контрольном ручном ходе с live `GigaChat-2-Pro` воспроизведены 2 бэкенд/AI-проблемы: (1) `mode=research_analysis` на новом материале `R01` вернул `502 LLM_INVALID_JSON` (`EVIDENCE_QUOTE_MISMATCH`); (2) на эталонном «Сканер подписок» (`M01`, `mode=research_analysis` и `mode=ikr`) модель вернула `200 OK` с текстом черновика в `reply`, но с `draft: null` (без `ProposalCard`). Также зафиксировано, что `backend` автоматически присваивает новому материалу код `R01` (без поля ручного кода в UI-форме).
- Дальше: выкладка на VPS и пилот на 3 командах (`14–18.12`) к защите `19.12`.

## 2026-12-12 (dev/fullstack: доработка требований 1 и 5, UX) — dev/fullstack — Agent: antigravity (оператор: @denis)
- Сделано: выбранное поле артефакта (`active_field`) теперь отправляется для ИКР, плана, анализа, Canvas, USM и SMARTER, виден в чипе над полем ввода тренера и входит в ключ идемпотентности; быстрый ответ тренера переносит источники прошлого хода в том же режиме; в «Материалах» добавлены подсказка про автокоды `Mxx/Rxx`, уведомление о создании, кнопка «Анализировать с тренером», защита несохранённого текста; в карточке тренера показаны предупреждения о дубликатах бэклога, цель встречи и резерв спринта; на обзоре проекта добавлена подсказка про команду 5–7 человек.
- Проверки: `npm run build` без ошибок, `node --test` 21/21, `check-scope.ps1` OK. Браузерная проверка этих изменений на live GigaChat выполнена только частично (субагент браузера исчерпал квоту), остальное проверено через API и тесты.
- Изменены контракты/решения: `contracts/openapi.json` не менялся.
- Нужно от других: не требуется.
- Дальше: ручная проверка UI на live GigaChat.

## 2026-12-12 (dev/fullstack: полная UI-проверка на живом GigaChat и актуализация ADR 0003) — dev/fullstack — Agent: antigravity (оператор: @denis)
- Сделано:
  - выполнена полная браузерная проверка новых доработок на `1280×732` против живого backend (`LLM_PROVIDER=gigachat`, проект «Сканер подписок»): подсказка команды `5–7` в Обзоре и модалке «Участники», клик по «Уровень 1» ИКР -> чип поля над composer -> live-ответ с `ProposalCard` -> «Применить» (`200`), «Анализировать с тренером» у `R02` -> подхват источника -> live-ответ с дословной цитатой и «Применить» -> обновление вкладки «Анализ» + появление quick-reply, переключатель «Новая встреча» / «Изменить текущую встречу» в «Спринты → Встречи»; `0` ошибок консоли и `0` горизонтальных переполнений;
  - актуализирован [ADR 0003](../../docs/decisions/0003-frontend-stack.md) (`21` тест, трекинг `active_field`, перенос источников, `duplicate_warnings`, переключатель `team_review` и подсказка команды `5–7`).
- Проверки: `npm run build` (`tsc --noEmit && vite build`), `node --test tests/*.test.mjs` `21/21`, `.\scripts\check-scope.ps1` (`OK`).
- Изменены контракты/решения: `contracts/openapi.json` не менялся, обновлён [ADR 0003](../../docs/decisions/0003-frontend-stack.md).
- Дальше: push/PR `dev/fullstack -> main` по команде, выкладка на VPS (`deploy/`) и пилот на 3 командах 5–7 чел. (`14–18.12`).
