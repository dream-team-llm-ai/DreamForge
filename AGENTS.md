# DreamForge — инструкции для ИИ-агентов

> [!NOTE]
> Карта правил проекта. Агент определяет свою роль, работает в своей ветке/зоне и учитывает результаты других ролей. Источник истины зон: [team/scopes.conf](team/scopes.conf).

## 1. Роли, ветки и зоны

| Роль | Ветка | Код | Можно менять (`team/status/<роль>.md` — тоже) |
|---|---|---|---|
| `backend` | `dev/backend` | да | всё, кроме `frontend/` и `team/status/frontend.md` |
| `frontend` | `dev/frontend` | да | всё, кроме `backend/` и `team/status/backend.md` |
| `fullstack` | `dev/fullstack` | да | всё (`*`, общая ветка полировки `backend` + `frontend`) |
| `ai` | `dev/ai` | нет | `ai/`, `backend/data/prompts/` (`.txt/.json/.md`), `contracts/backend-ai.md`, `docs/decisions/` |
| `design` | `dev/docs` | нет | `design/` |
| `analytics` | `dev/docs` | нет | `docs/product/` |
| `teamlead` | `dev/docs` | нет | `docs/management/`, `docs/decisions/` |

- Если ветка не совпадает с ролью — **остановись и спроси человека** (из `main` без изменений переключись на ветку роли).
- Чужую работу читай через `git show origin/<ветка>:<путь>` или `git diff origin/main...origin/<ветка>`, без переключения веток.
- На Windows запускай `.\scripts\team-sync.ps1` и `.\scripts\check-scope.ps1`; на macOS/Linux — `bash scripts/<имя>.sh`.

## 2. Старт и конец сессии

**Старт:**
1. `git fetch --all --prune` → `git merge origin/main --no-edit` (в `dev/fullstack`, `dev/docs` и `dev/ai` также `git merge origin/<ветка> --no-edit`).
2. Запусти `.\scripts\team-sync.ps1`, прочитай свежие `team/status/*.md`, `contracts/`, `docs/decisions/` и `AGENTS.md` своей зоны.
3. Задачи команды ведутся в **Miro**. Кратко доложи человеку, что нового.

**Конец:**
1. Запусти `.\scripts\check-scope.ps1` (должен вывести `OK`).
2. Допиши в конец `team/status/<роль>.md` (`Сделано`, `Контракты/решения`, `Нужно от других`, `Дальше`).
3. Закоммить (`docs(ai): ...` + строка `Agent: <имя>`), сделай `git push origin <ветка>` и открой PR в `main`.

## 3. Запрещено и правила работы

- **Запрещено:** пушить в `main` и чужие `dev/*`; `push --force`, `rebase`/`reset` общей истории (`dev/fullstack`, `dev/ai`, `dev/docs`, исключение: `--force-with-lease` в свою `dev/backend` / `dev/frontend`); создавать ветки на GitHub всем, кроме `backend`, `frontend`, `fullstack` и `maintainers` (`maint/*`); менять чужие зоны и системные файлы (`AGENTS.md`, `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `.github/`, `.githooks/`, `scripts/`, `team/roles.md`, `team/scopes.conf`); коммитить секреты (`.env`, ключи, `*.sqlite`, ПДн); выдумывать данные респондентов; ослаблять тесты и документы.
- **Участники без ИИ:** от них **не требуются** Conventional Commits, `team/status/*.md` и скрипты — учитывай их правки в вебе, чате или Miro.
- **GitHub CLI (`gh`):** опционален для PR (если не установлен — выдай готовый текст PR человеку).
- **Совместные файлы и код:** `contracts/` правит указанный редактор; `docs/decisions/` по `0000-template.md`; код — в `backend/` и `frontend/`.

## 4. Протокол интеграции (`backend ↔ frontend ↔ ai`)

- **Contract-first (`/api/v1`):** HTTP DTO — [contracts/openapi.json](contracts/openapi.json) (`docs(contracts): ...`); агент — [contracts/backend-ai.md](contracts/backend-ai.md).
- **Порядок PR и локальная стыковка:** правки `/api/v1` обратно совместимы (сначала `dev/backend → main`, затем `dev/frontend` делает merge). Frontend подключается к локальному backend (`LLM_PROVIDER=mock`, `seed.py`, `uvicorn --workers 1`, Vite proxy `/api → 127.0.0.1:8000`, таймаут `>= 75 с`) **без тихого фолбэка в `localStorage`**.
- **Приёмка к `19.12`:** **10 требований кейса**, **17 экранов Figma `0:1`**, **6 разделов `320:3`**, команды `5–7` чел. ([backend/docs/backend-architecture-and-plan.md](backend/docs/backend-architecture-and-plan.md)).

## 5. Стек и текущий этап

- **Backend (`PR #62–#63`, `#67–#72`, `main 2b01d02` — Backend API Freeze):** `Python 3.12+`, `FastAPI`, `Pydantic v2`, `SQLAlchemy 2.x async`, `SQLite WAL`, `Alembic` (`16` табл. `0001–0004`, `46` API, `10` режимов, `5` read-tools `0 PII`, `172` pytest, `smoke.hurl 20/20`, `mock 10/10`, live `GigaChat-2-Pro E01–E08 PASS`); далее Шаг `2.3` (до объединения) и Шаг `2.4` до `14.12` (стыковка + фиксы) → полировка/VPS/пилот `14–18.12`; `PostgreSQL`/`SSE`/`FTS5`/`project_memory` — Post-MVP.
- **Frontend (`Stage 1` UI готов):** `React 19`, `TypeScript 5.9`, `Vite 7` (`ADR 0003`); в Шаге `2.4` (до `14.12`) на `dev/frontend` привязка `17` экранов + `320:3` к локальному `/api/v1`.
- **AI:** единый SSOT промптов `v2.1` — [backend/data/prompts/](backend/data/prompts/) (`10` режимов, правят `ai` + `backend`); в Шаге `2.3` (`dev/ai`, до `14.12`) — ревью промптов, `ADR 0004` и рубрики `R1–R5` ([backend/docs/ai-engineer-package-v2.md](backend/docs/ai-engineer-package-v2.md)).
