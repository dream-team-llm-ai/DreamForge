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
- **Приёмка и календарь до 19.12:** к заморозке `13.12` и защите **`19.12`** `main` должен проходить сквозной сценарий через реальный HTTP API на VPS (календарь Волн 1–3 — в [backend/docs/backend-architecture-and-plan.md](backend/docs/backend-architecture-and-plan.md)).

## 5. Стек и текущий этап

- **Backend (`Stage 1` готов):** [ADR 0002](docs/decisions/0002-backend-stack.md) + проект [ADR 0005](docs/decisions/0005-llm-json-contract-and-providers.md) — `Python 3.12+`, `FastAPI`, `Pydantic v2`, `SQLAlchemy 2.x (async)`, `SQLite WAL`, `pwdlib[argon2]`, `PyJWT`, `JSON-first + AgentRunner` (`httpx==0.29.0`; CI, VPS guardrails и Docker/Caddy `deploy/` готовы (`PR #62`–`#63`); `GigaChat PERS` в Волне 1 `6–9.12` → `Alembic`/пилот `10–18.12`; `SSE`, `Cloud.ru` и `PostgreSQL` — в Post-MVP после `19.12`).
- **Frontend (`Stage 1` UI готов):** `React 19`, `TypeScript 5.9`, `Vite 7` (`frontend/package.json`; оформить `ADR 0003`); чеклист стыковки с `/api/v1` (конец Волны 2, до заморозки `13.12`) — [backend/docs/backend-architecture-and-plan.md](backend/docs/backend-architecture-and-plan.md) (раздел `6.1`).
- **AI:** `ADR 0004`, канон промптов `v2.1` ведётся в `ai/prompts/` с синхронизацией в `backend/data/prompts/` и проверками `E01–E10` ([backend/docs/ai-engineer-package-v2.md](backend/docs/ai-engineer-package-v2.md)).
