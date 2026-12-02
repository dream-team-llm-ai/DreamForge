# Как работать в DreamForge

> [!NOTE]
> Короткая памятка для людей. Правила для ИИ-агентов — в [AGENTS.md](AGENTS.md).

## Вариант 1 — Без Git и ИИ (для аналитика, дизайнера, AI, тимлида)

Тебе не нужно ставить Git, писать команды, оформлять Conventional Commits или вести `team/status/*.md`. Достаточно одного из двух способов:

1. **Через Issue (проще всего):** открой свою задачу в [Issues](https://github.com/dream-team-llm-ai/DreamForge/issues) и напиши ответ или прикрепи ссылку на Figma / Google Doc прямо в комментарии.
2. **Через сайт GitHub:** перейди по прямой ссылке на свою папку в [README.md](README.md) (ветка `dev/docs`) → нажми карандаш у файла или «Add file → Upload files» → сохрани изменения с обычным русским описанием. Если сайт предложит «Propose changes» и открыть Pull Request — смело нажимай, это нормально.

**Единственное строгое правило:** не загружай в репозиторий `.env`, API-ключи, пароли, личные данные респондентов и файлы тяжелее 10 МБ — автоматическая проверка `scope-guard` заблокирует их.

---

## Вариант 2 — С Git / ИИ-агентом (`dev/backend`, `dev/frontend`, `dev/docs`)

- Код пишется **только** в `dev/backend` (`backend/`) и `dev/frontend` (`frontend/`). В `dev/docs` разрешены только документы, промпты и макеты.
- В `main` напрямую пушить нельзя — изменения попадают туда через Pull Request.

### Настройка один раз (после `git clone`)

```powershell
.\scripts\setup.ps1 <роль>      # Windows PowerShell
# bash scripts/setup.sh <роль>  # macOS / Linux / Git Bash
```

### Ежедневный цикл

```bash
git switch <твоя_ветка>          # dev/backend, dev/frontend или dev/docs
git fetch --all --prune
git merge origin/main            # если dev/docs — также: git merge origin/dev/docs --no-edit
.\scripts\team-sync.ps1          # или bash scripts/team-sync.sh
# ... работа ...
.\scripts\check-scope.ps1        # проверка перед коммитом (или bash scripts/check-scope.sh)
git add -A
git commit -m "feat(backend): что сделано (#номер_issue)"
git push origin <твоя_ветка>
```

### Pull Request и файлы мейнтейнера

- Когда задача готова — открой PR в `main` (`Closes #номер`). Мерж — только обычным merge commit (без squash).
- `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `.github/`, `.githooks/`, `scripts/`, `team/roles.md`, `team/scopes.conf`, `team/sprints/` меняет мейнтейнер (Денис) через ветку `maint/<тема>`.
