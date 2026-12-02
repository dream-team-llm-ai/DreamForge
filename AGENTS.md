# DreamForge — инструкции для ИИ-агентов

> [!NOTE]
> Главный файл правил для всех ИИ-агентов проекта (Codex, Antigravity, Claude Code, Cursor и др.). Каждым агентом управляет свой человек. Агент обязан определить свою роль, работать только в своей ветке и своей зоне и учитывать то, что сделали другие роли.

## 0. Определи свою роль

1. Человек называет роль («Моя роль — backend»). Проверь ветку: `git branch --show-current`.
2. Роль, ветка и зона:

| Роль | Ветка | Код? | Можно менять | Остальное |
|---|---|---|---|---|
| backend | `dev/backend` | да | `backend/`, `contracts/`, `docs/decisions/`, `team/status/backend.md` | только чтение |
| frontend | `dev/frontend` | да | `frontend/`, `contracts/`, `docs/decisions/`, `team/status/frontend.md` | только чтение |
| ai | `dev/docs` (общая) | нет (документы/промпты) | `ai/`, `contracts/backend-ai.md`, `docs/decisions/`, `team/status/ai.md` | только чтение |
| design | `dev/docs` (общая) | нет (документы/макеты) | `design/`, `contracts/ui-sitemap.md`, `team/status/design.md` | только чтение |
| analytics | `dev/docs` (общая) | нет (документы) | `docs/product/`, `team/status/analytics.md` | только чтение |
| teamlead | `dev/docs` (общая) | нет (документы) | `docs/management/`, `docs/decisions/`, `team/status/teamlead.md` | только чтение |

> Код пишется **только** в `dev/backend` и `dev/frontend`. Роли `ai`, `design`, `analytics` и `teamlead` работают в общей ветке `dev/docs` (у каждой роли своя папка, чужие не трогай). Проверка `scope-guard` автоматически блокирует файлы кода в `dev/docs`, а также секретные файлы (`.env`, `*.key` и т.п.) и файлы больше 10 МБ во всех ветках `dev/*`.

Источник истины для проверок — `team/scopes.conf`. Проверка: `bash scripts/check-scope.sh`.

3. Если ты в `main` и нет изменений — переключись на ветку своей роли (`git switch dev/backend`, `dev/frontend` или `dev/docs` для `ai`/`design`/`analytics`/`teamlead`).
4. Если названная роль не совпадает с веткой — **остановись и спроси человека**.
5. Никогда не переключайся в чужую ветку для правок. Чужую работу читай только так: `git show origin/<ветка>:<путь>`, `git diff origin/main...origin/<ветка>`.

> На Windows PowerShell запускай удобные обёртки `.\scripts\team-sync.ps1` и `.\scripts\check-scope.ps1` (они сами находят Git Bash, чтобы не запускался сломанный WSL). На macOS/Linux или в Git Bash — `bash scripts/<имя>.sh`.

## 1. Старт сессии (обязательно)

1. `git fetch --all --prune`
2. `git merge origin/main --no-edit` (если ты в общей ветке `dev/docs`, выполни также `git merge origin/dev/docs --no-edit`; при конфликте вне твоей зоны — остановись и спроси человека).
3. `.\scripts\team-sync.ps1` (Windows) или `bash scripts/team-sync.sh` — что сделали другие роли (в `main` и в их ветках), открытые PR/Issues.
4. Прочитай последние записи `team/status/*.md`, файлы в `contracts/` и `docs/decisions/`.
5. Прочитай `AGENTS.md` своей зоны (`backend/AGENTS.md`, `frontend/AGENTS.md`, `ai/AGENTS.md`, `design/AGENTS.md`, `docs/product/AGENTS.md`, `docs/management/AGENTS.md`).
6. Найди свои задачи: GitHub Issues с меткой `area:<роль>` и текущим milestone (если `gh` недоступен — смотри `team/sprints/sprint-0.md`).
7. Кратко скажи человеку, что нового сделали другие и что влияет на его работу.

## 2. Запрещено

- Пушить в `main` и в чужие ветки `dev/*`.
- `git push --force`, `rebase`/`reset` уже отправленной истории.
- Создавать другие ветки (кроме `maint/<тема>` по явной просьбе мейнтейнера).
- Менять файлы вне своей зоны (кроме собственного `team/status/<роль>.md`).
- Менять файлы мейнтейнера: `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `.github/`, `.githooks/`, `.cursor/`, `.vscode/`, `scripts/`, `team/roles.md`, `team/scopes.conf`, `team/sprints/`. Нужна правка — создай Issue.
- Коммитить секреты, ключи (`.env`, токены ИИ-провайдеров, `*.key`, `credentials*.json`, локальные БД `*.sqlite`) и персональные данные респондентов. Репозиторий публичный — при случайном попадании ключа немедленно отзови его (см. `SECURITY.md`). Только `.env.example`.
- Выдумывать ответы респондентов и данные исследований: используй только реальные данные, которые дал человек.
- Удалять или ослаблять чужие документы и тесты.

## 3. Как работать

- Задачи — это GitHub Issues. Номер задачи указывай в коммитах (`#12`).
- **GitHub CLI (`gh`) и Issues/PR:** чтобы напрямую читать/создавать Issues и открывать PR, используй `gh` CLI (или GitHub MCP). Если `gh` не установлен, агент с правами терминала может поставить его сам (`winget install --id GitHub.cli -e --source winget` / `brew install gh`), но вход (`gh auth login -h github.com -s repo`) **всегда подтверждает человек** в браузере (для участников достаточно `repo`, без `admin:org`). Если `gh` нет или он не авторизован — **не блокируй работу**: бери задачи из `team/sprints/sprint-0.md`, а для нового Issue/PR выдай человеку готовый текст (заголовок, описание, метки) для создания на сайте.
- Коммиты: Conventional Commits на русском, в скобках роль: `docs(ai): сравнение моделей (#9)`. В конце сообщения строка `Agent: <codex|antigravity|claude|cursor|other>`.
- Нужно что-то от другой роли: создай Issue с метками `area:<их роль>`, `needs:<твоя роль>` и `agent-generated` (если создаёт агент) и запиши в свой status раздел «Нужно от других».
- Коммить небольшими частями и часто.
- Часть участников работает без ИИ-агента (через комментарии к Issue или сайт GitHub) — от них **не требуются** Conventional Commits, обновление `team/status/*.md` и запуск скриптов. Некодовые роли (`ai`, `design`, `analytics`, `teamlead`) могут сдавать результаты прямо в комментариях к своим Issue или через редактирование файлов на сайте (в `dev/docs` или через PR). Учитывай всю эту работу так же, как работу агентов.
- Пока стек не выбран (см. раздел 8), код не пиши: Sprint 0 — исследование и документы.

## 4. Совместные документы

- `contracts/` — договорённости между ролями. В шапке каждого файла: «Редактор: <роль>; Согласует: <роль>». Правит только редактор; остальные предлагают изменения через Issue или комментарий в PR. Изменение контракта — отдельным коммитом и с записью в status.
- `docs/decisions/` — решения (ADR), влияющие на несколько ролей (стек, модель, форма продукта). Шаблон: `docs/decisions/0000-template.md`. Принимается через PR с одобрением затронутых ролей.

## 5. Конец сессии

1. Запусти `.\scripts\check-scope.ps1` (или `bash scripts/check-scope.sh`) — скрипт проверяет и текущие правки, и коммиты ветки; должен вывести `OK`.
2. Допиши запись **в конец** `team/status/<роль>.md`:

```
## ГГГГ-ММ-ДД — dev/<роль> — Agent: <имя> (оператор: @ник)
- Сделано:
- Изменены контракты/решения:
- Нужно от других: @роль — ...
- Дальше:
```

3. Коммит (`git commit`), затем `git push origin <ветка>` (`dev/backend`, `dev/frontend` или `dev/docs`; в `dev/docs` при необходимости сначала сделай `git pull --no-edit origin dev/docs`).
4. Результат задачи готов — открой PR `<ветка>` → `main` по шаблону, с `Closes #N`.

## 6. Структура репозитория

```
AGENTS.md CLAUDE.md GEMINI.md   правила для агентов (+ .cursor/, .github/copilot-instructions.md)
README.md CONTRIBUTING.md       для людей (плюс SECURITY.md)
backend/        зона backend
frontend/       зона frontend
ai/             зона AI-инженера: промпты, модель, тесты диалогов
design/         зона дизайнера: стиль, макеты, наброски
docs/product/   зона аналитика: аудитория, конкуренты, требования
docs/management/ зона тимлида: планы, встречи, риски
docs/decisions/ решения (ADR)
contracts/      договорённости между ролями
team/           roles.md, scopes.conf, status/*, sprints/*
scripts/        setup.*, check-scope.*, team-sync.*
.githooks/      локальный pre-commit предохранитель
.github/        CODEOWNERS, шаблоны, workflows, dependabot
```

## 7. Глоссарий

- **PDLC** — жизненный цикл продукта от идеи до запуска и улучшения.
- **ИКР** — идеальный конечный результат для пользователя.
- **SMARTER** — подход к постановке целей: конкретные, измеримые, достижимые, значимые, ограниченные по времени, регулярно оцениваемые и пересматриваемые.
- **Canvas** — схема с основной информацией о продукте.
- **User Story Map** — карта действий пользователя и нужных ему функций.
- **Бэклог** — упорядоченный список задач по продукту.
- **Спринт** — короткий период работы над частью бэклога.
- **Daily / Demo / Retro** — ежедневная встреча, показ результата, обсуждение улучшений.

## 8. Стек

Не выбран. Выбирается в Sprint 0 через ADR (`docs/decisions/`). После выбора раздел дополняется командами сборки, тестов и линтера.
