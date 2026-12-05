# Как работать в DreamForge

> [!NOTE]
> Командный гайд по процессам, ролям, веткам и сдаче задач. Задачи и бэклог ведутся в **Miro**; правила для ИИ-агентов — в [AGENTS.md](AGENTS.md).

---

## Роли и рабочие папки

| Твоя роль | Твоя папка на сайте | Ветка | Участник |
|---|---|---|---|
| **Аналитик** | [`docs/product/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/docs/product) | `dev/docs` | @kwistren |
| **Дизайнер** | [`design/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/design) | `dev/docs` | @shtukaturka228 |
| **AI-инженер** | [`ai/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/ai) | `dev/docs` | @salkaroo |
| **Тимлид** | [`docs/management/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/docs/management) | `dev/docs` | @kirillku-02 |
| **Frontend** | [`frontend/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/frontend/frontend) | `dev/frontend` | @adoroannegare, @shtukaturka228 |
| **Backend** | [`backend/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/backend/backend) | `dev/backend` | @Gupkagrop |

Наставник команды: Кирилл (@geekiot-hub, доступ `triage`). Подробная матрица ролей и прав — в [team/roles.md](team/roles.md).

---

## Как связаны Miro и GitHub

1. **Задачи и статусы (`К выполнению` → `В работе` → `Готово`)** — на **[доске Miro](https://miro.com/app/board/uXjVEHRi8WA=/)**.
2. **Код, документы, контракты и ADR** — в **GitHub**.
3. **При закрытии задачи** — прикрепи ссылку на файл или PR в карточке Miro (а в PR укажи название/ссылку карточки) и перенеси карточку в «Готово».

---

## Вариант 1 — Без Git и ИИ (для аналитика, дизайнера, AI, тимлида)

Тебе **не нужен терминал, Git, Conventional Commits или `team/status/*.md`**, если ты делаешь документы, макеты, промпты или планирование. Возьми задачу в Miro и сдай результат любым из двух способов:

1. **Через сайт GitHub (3 клика):** открой свою папку из таблицы выше (ветка `dev/docs`) → нажми на нужный `.md`-файл и карандаш (или «Add file → Upload files» для картинок/макетов до 10 МБ) → сохрани изменения с обычным русским описанием, выбрав **«Commit directly to the `dev/docs` branch»**. Не редактируй файлы на `main` и не создавай новую ветку `*-patch-*` — создание новых веток закрыто для всех, кроме `backend`, `frontend` и `maintainers`. Когда понадобится влить в `main` — открой Pull Request `dev/docs → main`.
2. **Через командный чат (вообще без GitHub):** скинь готовый текст, промпты или ссылку на Figma / Google Doc в чат команды — Денис перенесёт их в нужную папку.

**Единственное строгое правило:** репозиторий публичный — не загружай `.env`, API-ключи, пароли, личные данные респондентов и файлы тяжелее 10 МБ (подробнее — в [SECURITY.md](SECURITY.md)); автоматическая проверка `scope-guard` в CI блокирует запрещённые файлы (`.env`, ключи, `*.sqlite`, `*.db`) и файлы больше 10 МБ, а отсутствие секретов и ПДн внутри текстов дополнительно контролируется ревью команды.

---

## Вариант 2 — С Git / ИИ-агентом (`dev/backend`, `dev/frontend`, `dev/docs`)

- Код пишется **только** в `dev/backend` (`backend/`) и `dev/frontend` (`frontend/`). В `dev/docs` разрешены только документы, промпты и макеты.
- Напрямую в `main` пушить нельзя — изменения попадают туда через Pull Request.

### Настройка один раз (после `git clone`)

1. Прими приглашение в организацию `dream-team-llm-ai`.
2. Клонируй репозиторий и выполни первичную настройку (подключит `.githooks/pre-commit` и переключит на ветку роли):
   ```powershell
   git clone https://github.com/dream-team-llm-ai/DreamForge.git
   cd DreamForge
   .\scripts\setup.ps1 <твоя_роль>    # Windows PowerShell (backend | frontend | ai | design | analytics | teamlead)
   # bash scripts/setup.sh <твоя_роль> # macOS / Linux / Git Bash
   ```
3. *(Опционально)* Для работы агента с PR установи `gh` CLI (`winget install --id GitHub.cli -e --source winget` / `brew install gh`) и выполни `gh auth login -h github.com -s repo`.

<details>
<summary>Готовые запросы для ИИ-агента (Antigravity, Codex, Claude Code, Cursor)</summary>

- **Начать работу:**
  > `Моя роль — <роль>. Прочитай AGENTS.md и AGENTS.md моей зоны, выполни стартовую синхронизацию и покажи, что сейчас актуально.`
- **Узнать, что сделали другие:**
  > `Запусти team-sync и кратко расскажи, что нового у команды и что влияет на мою роль.`
- **Сдать задачу и открыть PR:**
  > `Проверь изменения через check-scope, обнови team/status/<роль>.md, закоммить, запушь и помоги открыть PR в main.`

</details>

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

### Pull Request, права и зоны

- Когда задача из Miro готова — открой PR в `main` (мерж — обычным merge commit, без squash).
- Команды `backend` и `frontend` имеют права **`maintain`**: в `dev/backend` разрешено менять всё, кроме `frontend/` и `team/status/frontend.md`; в `dev/frontend` — всё, кроме `backend/` и `team/status/backend.md`. Для неслужебных feature-веток (кроме `maint/*` и `dependabot/*`) в PR в `main` проверка `scope-guard` определяет роль по `ACTOR_LOGIN` и применяет те же запреты; для нераспознанных авторов скрипт проверяет только имена файлов (секреты) и размер до 10 МБ без проверки зоны.
- Исключение на перезапись истории: разрешён аккуратный `git push --force-with-lease` **только в свою рабочую ветку** (`dev/backend` для `backend`, `dev/frontend` для `frontend`/`design`), не затрагивая `main` и `dev/docs`.
- Для ролей документов (`ai`, `design`, `analytics`, `teamlead`) действуют строгие зоны из [team/scopes.conf](team/scopes.conf); создание новых веток на GitHub разрешено только командам `backend`, `frontend` и мейнтейнеру (`maint/*`).

---

## Связанные документы

- [README.md](README.md) — витрина и архитектура продукта
- [AGENTS.md](AGENTS.md) — единые правила для ИИ-агентов
- [team/roles.md](team/roles.md) — матрица ролей, веток и прав
- [team/scopes.conf](team/scopes.conf) — правила проверки зон в `scope-guard`
- [team/sprints/sprint-0.md](team/sprints/sprint-0.md) — задачи старта команды
- [SECURITY.md](SECURITY.md) — политика безопасности (секреты, ПДн, уязвимости)
