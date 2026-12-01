# Как работать с git в DreamForge

> [!NOTE]
> Процесс для людей. ИИ-агент выполняет те же шаги по [AGENTS.md](AGENTS.md). В Windows PowerShell используй готовые обёртки `.\scripts\setup.ps1`, `.\scripts\team-sync.ps1` и `.\scripts\check-scope.ps1` (они сами находят Git Bash и не натыкаются на WSL). На macOS/Linux и в Git Bash запускай `bash scripts/<имя>.sh`.

## Правила

- Работаешь **только** в своей ветке `dev/<роль>` и только в своей зоне (см. `team/scopes.conf`).
- В `main` и в чужие ветки напрямую пушить нельзя — это заблокировано настройками репозитория.
- В `main` изменения попадают через Pull Request (PR) с одобрением (approve) минимум одного другого участника.

## Работа без ИИ-агента

Не все работают с агентами и ветками — это нормально. Код пишется **только** в `dev/backend` и `dev/frontend`; в общей ветке `dev/docs` (для `ai`, `design`, `analytics`, `teamlead`) разрешены только документы, промпты и дизайн-ассеты (`scope-guard` проверяет это автоматически, как и лимит 10 МБ и запрет секретных файлов).

**Самый простой способ (для аналитика, дизайнера, AI, тимлида — вообще без git и веток):**
Просто пиши результат, текст, промпты или прикрепляй ссылки на Figma/документы в комментарии к своему Issue на GitHub. Разработчик или мейнтейнер перенесёт это в репозиторий.

**Вариант A — сайт GitHub (документы, макеты, без установки git):**
1. Открой сразу свою папку в ветке `dev/docs` (для некодовых ролей — без лишних папок кода):
   - AI: [`tree/dev/docs/ai`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/ai)
   - Дизайн: [`tree/dev/docs/design`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/design)
   - Аналитика: [`tree/dev/docs/docs/product`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/docs/product)
   - Тимлид: [`tree/dev/docs/docs/management`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/docs/management)
   (Для `backend` и `frontend` — выбери ветку `dev/backend` или `dev/frontend` в переключателе веток.)
2. Открой готовый шаблон и нажми карандаш (править) или «Add file» (создать/загрузить).
3. При сохранении выбирай **«Commit directly to the `dev/docs` branch»** (или своей ветки). Не выбирай `main` и не создавай новую ветку (это заблокировано).
4. Картинки и экспорты — «Add file → Upload files» в папку своей роли.

**Вариант B — GitHub Desktop:** клонируй репозиторий → Current branch → `dev/docs` (или `dev/backend` / `dev/frontend`) → «Fetch origin» → Branch → «Update from main» → коммит → «Push origin». В `dev/docs` работают четыре роли, поэтому перед пушем делай «Fetch origin» / pull.

**Вариант C — терминал:** ежедневный цикл ниже.

**Как узнать, что сделали другие, без скриптов:** читай `team/status/*.md` на сайте (в переключателе веток выбери `dev/<другая роль>` — там самое свежее) и страницу сравнения `https://github.com/dream-team-llm-ai/DreamForge/compare/main...dev/<роль>`.

**Страховка:** после каждого пуша GitHub Action `scope-guard` проверяет зону. Красный ✗ на коммите или во вкладке Actions — ты изменил файлы вне своей зоны: верни их.

**Журнал:** в записи status пиши `Agent: нет (вручную)`.

**PR:** на сайте «Contribute → Open pull request» из `dev/<роль>` в `main`, заполни шаблон.
## Первичная настройка (один раз после `git clone`)

```powershell
.\scripts\setup.ps1 <роль>    # Windows PowerShell (backend | frontend | ai | design | analytics | teamlead)
# или в Git Bash / macOS / Linux:
bash scripts/setup.sh <роль>
```

Скрипт переключит на нужную ветку, подключит локальный предохранитель `.githooks/pre-commit` (не даст случайно закоммитить `.env` или файл чужой зоны), для ролей `dev/docs` скроет локально папки программистов (`backend/`, `frontend/`, `.github/`, `.vscode/` через `git sparse-checkout`) и покажет статус команды. Оставить только папку своей роли: `.\scripts\setup.ps1 <роль> --only-me`; вернуть все папки: `--full`.

### GitHub CLI (`gh`) для агентов и PR (опционально)

Чтобы `team-sync` показывал открытые PR/Issues, а твой ИИ-агент мог сам заводить Issues и открывать PR:

1. Установи `gh`: `winget install --id GitHub.cli -e --source winget` (Windows) или `brew install gh` (macOS). Агент с доступом к терминалу может выполнить установку сам.
2. Войди в аккаунт (подтверждается **только человеком** в браузере, 1 раз):
   `gh auth login -h github.com -s repo`
   *(Участникам команды достаточно права `repo` — выбирать `admin:org` не нужно.)*
3. Если `gh` не ставить — работа не блокируется: задачи лежат в [team/sprints/sprint-0.md](team/sprints/sprint-0.md), а агент просто подготовит готовый текст Issue/PR для создания на сайте GitHub.

## Ежедневный цикл

```bash
git switch <твоя_ветка>          # dev/backend, dev/frontend или dev/docs
git fetch --all --prune
git merge origin/main            # подтянуть свежее из main
# (если ты в dev/docs — также: git merge origin/dev/docs --no-edit)
.\scripts\team-sync.ps1          # или bash scripts/team-sync.sh
# ... работа (сам или с агентом) ...
.\scripts\check-scope.ps1        # проверка до коммита: зона, секреты, 10 МБ
git add -A
git commit -m "docs(<роль>): что сделано (#номер_issue)"
git push origin <твоя_ветка>
```

> **Если `git push` отклонён (`non-fast-forward`, часто бывает в общей ветке `dev/docs`):** кто-то успел запушить раньше тебя. Подтяни его коммиты и повтори пуш:
> `git pull --no-edit origin dev/docs && git push origin dev/docs` (при конфликте остановись и проверь файлы).

## Формат коммитов

Conventional Commits на русском, в скобках — роль, в конце — номер Issue: `feat(backend): эндпоинт сессий (#12)`. Типы: `feat`, `fix`, `docs`, `chore`, `refactor`, `test`. Агент добавляет строку `Agent: <имя агента>`.

## Pull Request

Когда результат задачи готов: PR `dev/<роль>` → `main` (на сайте GitHub или `gh pr create --base main --head dev/<роль>`), заполни шаблон, укажи `Closes #номер`. Мерж — только merge commit (squash отключён, чтобы ветки оставались синхронными).

## Файлы мейнтейнера

`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `.github/`, `.githooks/`, `.cursor/`, `.vscode/`, `scripts/`, `team/roles.md`, `team/scopes.conf`, `team/sprints/` меняет только мейнтейнер (Денис) из ветки `maint/<тема>` через PR. Остальным — предложение через Issue.
