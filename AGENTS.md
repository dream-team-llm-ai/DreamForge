# DreamForge — инструкции для ИИ-агентов

> [!NOTE]
> Карта правил проекта. Агент определяет свою роль, работает только в своей ветке/зоне и учитывает результаты других ролей. Источник истины зон: `team/scopes.conf`.

## 1. Роли, ветки и зоны

| Роль | Ветка | Код | Можно менять (`team/status/<роль>.md` — тоже) |
|---|---|---|---|
| `backend` | `dev/backend` | да | всё, кроме `frontend/` и `team/status/frontend.md` |
| `frontend` | `dev/frontend` | да | всё, кроме `backend/` и `team/status/backend.md` |
| `ai` | `dev/docs` | нет | `ai/`, `contracts/backend-ai.md`, `docs/decisions/` |
| `design` | `dev/docs` | нет | `design/`, `contracts/ui-sitemap.md` |
| `analytics` | `dev/docs` | нет | `docs/product/` |
| `teamlead` | `dev/docs` | нет | `docs/management/`, `docs/decisions/` |

- Если ветка не совпадает с ролью — **остановись и спроси человека** (из `main` без изменений переключись на ветку роли).
- Чужую работу читай через `git show origin/<ветка>:<путь>` или `git diff origin/main...origin/<ветка>`, без переключения веток.
- На Windows запускай `.\scripts\team-sync.ps1` и `.\scripts\check-scope.ps1`; на macOS/Linux — `bash scripts/<имя>.sh`.

## 2. Старт и конец сессии

**Старт:**
1. `git fetch --all --prune` → `git merge origin/main --no-edit` (в `dev/docs` также `git merge origin/dev/docs --no-edit`).
2. Запусти `.\scripts\team-sync.ps1`, прочитай свежие `team/status/*.md`, `contracts/`, `docs/decisions/` и `AGENTS.md` своей зоны.
3. Задачи и бэклог команды ведутся в **Miro** (базовый список старта — в `team/sprints/sprint-0.md`). Кратко доложи человеку, что нового у команды.

**Конец:**
1. Запусти `.\scripts\check-scope.ps1` (должен вывести `OK`).
2. Допиши в конец `team/status/<роль>.md` (`Сделано`, `Контракты/решения`, `Нужно от других`, `Дальше`).
3. Закоммить (`docs(ai): ...` + строка `Agent: <имя>`), сделай `git push origin <ветка>` и открой PR в `main`.

## 3. Запрещено и правила работы

- **Запрещено:** пушить в `main` и чужие `dev/*`; `push --force`, `rebase`/`reset` общей истории (исключение: `--force-with-lease` в свою ветку `dev/backend` для `backend` и `dev/frontend` для `frontend`/`design`); создавать новые ветки на GitHub всем, кроме `backend`, `frontend` и `maintainers` (`maint/<тема>` для мейнтейнера); менять `frontend/` и `team/status/frontend.md` из `dev/backend`, менять `backend/` и `team/status/backend.md` из `dev/frontend`; для ролей в `dev/docs` — менять чужие зоны и системные файлы (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `.github/`, `.githooks/`, `.cursor/`, `.vscode/`, `scripts/`, `team/roles.md`, `team/scopes.conf`, `team/sprints/`); коммитить секреты (`.env`, ключи, `*.sqlite`, ПДн); выдумывать данные респондентов; ослаблять чужие документы и тесты.
- **Участники без ИИ:** от них **не требуются** Conventional Commits, `team/status/*.md` и скрипты — учитывай их работу в веб-правках или перенесённую из чата/Miro наравне с агентской.
- **GitHub CLI (`gh`):** используется опционально для PR (если не установлен — выдай человеку готовый текст PR для создания на сайте).
- **Совместные файлы:** `contracts/` правит только указанный в шапке редактор (отдельным коммитом), остальные предлагают через PR/чат. `docs/decisions/` оформляются по `0000-template.md` через PR.
- **Код:** пишется в `backend/` и `frontend/` по стеку из §5; новые ADR оформляются в `docs/decisions/` по `0000-template.md`.

## 4. Протокол интеграции (`backend ↔ frontend ↔ ai`)

- **Contract-first (`/api/v1`):** канон HTTP DTO — [contracts/openapi.json](contracts/openapi.json) (`backend` экспортирует из кода отдельным коммитом `docs(contracts): ...`); контракт агента — [contracts/backend-ai.md](contracts/backend-ai.md); карта экранов — [contracts/ui-sitemap.md](contracts/ui-sitemap.md).
- **Обратная совместимость и порядок PR:** правки в `/api/v1` обратно совместимы (сначала сервер поддерживает новый формат, потом мигрирует клиент). Если задача `frontend` зависит от нового API — первым вливается совместимый PR `dev/backend → main`, затем `dev/frontend` делает `git merge origin/main` и вливает UI-PR (до мерджа API экран можно верстать на временной фикстуре).
- **Локальная стыковка без тихого фолбэка:** для повседневной работы `frontend` подключается к локальному `backend` в режиме `LLM_PROVIDER=mock` (`seed.py` + `uvicorn --workers 1`, см. [backend/README.md](backend/README.md)) через Vite proxy `/api → http://127.0.0.1:8000` (таймаут клиента `>= 75 с`, сервер `60 с`, Caddy `>= 90 с`). **Запрещён** автоматический откат на `localStorage` при ошибке API; локальные моки — только для изолированной вёрстки ещё не выпущенных модулей.
- **Приёмка и календарь до 19.12:** к заморозке `13.12` и защите **`19.12`** `main` должен закрывать **все 10 требований слайда кейса**, **17 экранов Figma `0:1`**, **6 разделов `320:3`** и команды `5–7` человек через реальный API на VPS (календарь Волн 1–3 — в [backend/docs/backend-architecture-and-plan.md](backend/docs/backend-architecture-and-plan.md)).

## 5. Стек и текущий этап

- **Backend (`PR #62–#63`, `PR #67` Волна `1.1` в `main`; Шаг `1.2` готов на `dev/backend`):** [ADR 0002](docs/decisions/0002-backend-stack.md) + [ADR 0005](docs/decisions/0005-llm-json-contract-and-providers.md) — `Python 3.12+`, `FastAPI`, `Pydantic v2`, `SQLAlchemy 2.x (async)`, `SQLite WAL`, `Alembic` (`12` таблиц, `29` маршрутов, `AgentRunner`/`LLMGateway`/`GigaChatProvider`/`S4` ч.2/`run_evals.py`, `129 pytest`, live `GigaChat-2-Pro` `4/4 PASS`, `deploy/docker-compose.yml` под `GigaChat-2-Pro`); **чисто Backend `6–11.12`**: остались VPS-доказательства №2–№3 гейта `9.12` → `10–11.12` все `10` требований и API Freeze `openapi.json` → `11–13.12` стыковка с UI → пилот `14–18.12`; `PostgreSQL`, `SSE`, `FTS5`, `project_memory` — Post-MVP.
- **Frontend (`Stage 1` UI готов):** `React 19`, `TypeScript 5.9`, `Vite 7` (`frontend/package.json`; оформить `ADR 0003`); привязка всех `17` фреймов + `320:3` к `/api/v1` отложена на середину–конец Волны 2 (`11–13.12`, до заморозки `13.12`) после готовности полного backend API и `contracts/openapi.json` (§6.1 плана backend).
- **AI:** `ADR 0004`, канон `v2.1` в `ai/prompts/` → `backend/data/prompts/` для **всех 10 режимов** (`general`, `ikr`, `research_plan`, `research_analysis`, `smarter`, `canvas`, `story_map`, `backlog`, `sprint`, `team_review`) и единый реестр `E01–E12` ([backend/docs/ai-engineer-package-v2.md](backend/docs/ai-engineer-package-v2.md)).
