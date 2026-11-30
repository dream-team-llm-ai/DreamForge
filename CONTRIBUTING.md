# Как работать с git в DreamForge

> [!NOTE]
> Процесс для людей. ИИ-агент выполняет те же шаги по [AGENTS.md](AGENTS.md). Команды выполняются в Git Bash. В Windows PowerShell команда `bash` может запускать WSL и не работать — используй Git Bash (`C:\Program Files\Git\bin\bash.exe`).

## Правила

- Работаешь **только** в своей ветке `dev/<роль>` и только в своей зоне (см. `team/scopes.conf`).
- В `main` и в чужие ветки напрямую пушить нельзя — это заблокировано настройками репозитория.
- В `main` изменения попадают через Pull Request (PR) с одобрением (approve) минимум одного другого участника.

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
