# Как работать с git в DreamForge

> [!NOTE]
> Процесс для людей. ИИ-агент выполняет те же шаги по [AGENTS.md](AGENTS.md). Команды выполняются в Git Bash. В Windows PowerShell команда `bash` может запускать WSL и не работать — используй Git Bash (`C:\Program Files\Git\bin\bash.exe`).

## Правила

- Работаешь **только** в своей ветке `dev/<роль>` и только в своей зоне (см. `team/scopes.conf`).
- В `main` и в чужие ветки напрямую пушить нельзя — это заблокировано настройками репозитория.
- В `main` изменения попадают через Pull Request (PR) с одобрением (approve) минимум одного другого участника.

## Работа без ИИ-агента

Не все работают с агентами и ветками — это нормально. Код пишется **только** в `dev/backend` и `dev/frontend`; в общей ветке `dev/docs` (для `ai`, `design`, `analytics`) разрешены только документы, промпты и дизайн-ассеты (`scope-guard` проверяет это автоматически, как и лимит 10 МБ и запрет секретных файлов).

**Самый простой способ (для аналитика, дизайнера, AI — вообще без git и веток):**
Просто пиши результат, текст, промпты или прикрепляй ссылки на Figma/документы в комментарии к своему Issue на GitHub. Разработчик или мейнтейнер перенесёт это в репозиторий.

**Вариант A — сайт GitHub (документы, макеты, без установки git):**
1. Открой репозиторий → переключатель веток → выбери `dev/docs` (для `ai`, `design`, `analytics`) или `dev/backend` / `dev/frontend`.
2. Зайди в папку своей роли (`ai/`, `design/`, `docs/product/` и т.д.) → «Add file» (создать/загрузить файл) или карандаш (править).
3. При сохранении выбирай **«Commit directly to the `dev/docs` branch»** (или своей ветки). Не выбирай `main` и не создавай новую ветку (это заблокировано).
4. Картинки и экспорты — «Add file → Upload files» в папку своей роли.

**Вариант B — GitHub Desktop:** клонируй репозиторий → Current branch → `dev/docs` (или `dev/backend` / `dev/frontend`) → «Fetch origin» → Branch → «Update from main» → коммит → «Push origin». В `dev/docs` работают три роли, поэтому перед пушем делай «Fetch origin» / pull.

**Вариант C — терминал:** ежедневный цикл ниже.

**Как узнать, что сделали другие, без скриптов:** читай `team/status/*.md` на сайте (в переключателе веток выбери `dev/<другая роль>` — там самое свежее) и страницу сравнения `https://github.com/dream-team-llm-ai/DreamForge/compare/main...dev/<роль>`.

**Страховка:** после каждого пуша GitHub Action `scope-guard` проверяет зону. Красный ✗ на коммите или во вкладке Actions — ты изменил файлы вне своей зоны: верни их.

**Журнал:** в записи status пиши `Agent: нет (вручную)`.

**PR:** на сайте «Contribute → Open pull request» из `dev/<роль>` в `main`, заполни шаблон.
## Ежедневный цикл

```bash
git switch dev/<роль>
git fetch --all --prune
git merge origin/main            # подтянуть свежее из main
bash scripts/team-sync.sh        # что сделали другие роли
# ... работа (сам или с агентом) ...
bash scripts/check-scope.sh      # проверка: изменения только в твоей зоне
git add -A
git commit -m "docs(<роль>): что сделано (#номер_issue)"
git push origin dev/<роль>
```

## Формат коммитов

Conventional Commits на русском, в скобках — роль, в конце — номер Issue: `feat(backend): эндпоинт сессий (#12)`. Типы: `feat`, `fix`, `docs`, `chore`, `refactor`, `test`. Агент добавляет строку `Agent: <имя агента>`.

## Pull Request

Когда результат задачи готов: PR `dev/<роль>` → `main` (на сайте GitHub или `gh pr create --base main --head dev/<роль>`), заполни шаблон, укажи `Closes #номер`. Мерж — только merge commit (squash отключён, чтобы ветки оставались синхронными).

## Файлы мейнтейнера

`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `README.md`, `CONTRIBUTING.md`, `.github/`, `scripts/`, `team/roles.md`, `team/scopes.conf`, `team/sprints/` меняет только мейнтейнер (Денис) из ветки `maint/<тема>` через PR. Остальным — предложение через Issue.
