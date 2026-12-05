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

- **Запрещено:** пушить в `main` и чужие `dev/*`; `push --force`, `rebase`/`reset` общей истории (исключение: `--force-with-lease` на `dev/frontend` для `design` / `@shtukaturka228` по ruleset `dev-frontend-force-push`); создавать новые ветки на GitHub всем, кроме `backend`, `frontend` и `maintainers` (`maint/<тема>` для мейнтейнера); менять `frontend/` и `team/status/frontend.md` из `dev/backend`, менять `backend/` и `team/status/backend.md` из `dev/frontend`; для ролей в `dev/docs` — менять чужие зоны и системные файлы (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `.github/`, `.githooks/`, `.cursor/`, `.vscode/`, `scripts/`, `team/roles.md`, `team/scopes.conf`, `team/sprints/`); коммитить секреты (`.env`, ключи, `*.sqlite`, ПДн); выдумывать данные респондентов; ослаблять чужие документы и тесты.
- **Участники без ИИ:** от них **не требуются** Conventional Commits, `team/status/*.md` и скрипты — учитывай их работу в веб-правках или перенесённую из чата/Miro наравне с агентской.
- **GitHub CLI (`gh`):** используется опционально для PR (если не установлен — выдай человеку готовый текст PR для создания на сайте).
- **Совместные файлы:** `contracts/` правит только указанный в шапке редактор (отдельным коммитом), остальные предлагают через PR/чат. `docs/decisions/` оформляются по `0000-template.md` через PR.
- **Код:** пишется только после принятия ADR о стеке соответствующей роли.

## 4. Стек

- **Backend:** принят [ADR 0002](docs/decisions/0002-backend-stack.md) — `Python 3.12+`, `FastAPI`, `Pydantic v2`, `SQLAlchemy`, `SQLite (WAL)`, `pwdlib[argon2]`, `PyJWT`, `REST + SSE`, `OpenAI-compatible API`.
- **Frontend и AI-модель:** выбираются в Sprint 0 (ADR `0003` и ADR `0004`).
