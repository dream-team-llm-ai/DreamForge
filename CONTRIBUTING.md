# Как работать в DreamForge

> [!NOTE]
> Короткая памятка для людей. Задачи и бэклог команды ведутся в **Miro**; правила для ИИ-агентов — в [AGENTS.md](AGENTS.md).

## Как связаны Miro и GitHub

1. **Задачи и статусы (`К выполнению` → `В работе` → `Готово`)** — только в **Miro**.
2. **Код, документы, контракты и ADR** — в **GitHub**.
3. **При закрытии задачи** — прикрепи ссылку на файл или PR в карточке Miro (а в PR укажи название/ссылку карточки).

## Вариант 1 — Без Git и ИИ (для аналитика, дизайнера, AI, тимлида)

Тебе не нужно ставить Git, писать команды, оформлять Conventional Commits или вести `team/status/*.md`. Задачу бери с доски **Miro**, а результат сдай одним из двух способов:

1. **Через сайт GitHub:** перейди по прямой ссылке на свою папку в [README.md](README.md) (ветка `dev/docs`) → нажми карандаш у файла или «Add file → Upload files» → сохрани изменения с обычным русским описанием, выбрав **«Commit directly to the `dev/docs` branch»**. Не редактируй файлы на `main` и не создавай новую ветку `*-patch-*` — создание новых веток закрыто для всех, кроме `backend`, `frontend` и `maintainers`. Если позже нужно влить в `main` — открой Pull Request `dev/docs → main`.
2. **Через чат команды (ещё проще):** скинь текст, промпты или ссылку на Figma / Google Doc в командный чат — Денис перенесёт их в нужную папку.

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
git commit -m "feat(backend): что сделано"
git push origin <твоя_ветка>
```

### Pull Request и файлы мейнтейнера

- Когда задача из Miro готова — открой PR в `main` (мерж — обычным merge commit, без squash).
- В ветке `dev/backend` разрешено менять всё, кроме `frontend/` и `team/status/frontend.md`; в ветке `dev/frontend` — всё, кроме `backend/` и `team/status/backend.md`. Для `dev/docs` (и системных файлов от имени ролей документов) действуют строгие зоны из [team/scopes.conf](team/scopes.conf). Создание новых веток на GitHub разрешено только командам `backend`, `frontend` и мейнтейнеру (`maint/*`).
