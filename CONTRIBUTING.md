# Как работать в DreamForge

> [!NOTE]
> Командный гайд по процессам, ролям, веткам и сдаче задач. Задачи ведутся в **Miro**; правила ИИ-агентов — в [AGENTS.md](AGENTS.md).

---

## Роли и рабочие папки

| Твоя роль | Твоя папка на сайте | Ветка | Участник |
|---|---|---|---|
| **Аналитик** | [`docs/product/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/docs/product) | `dev/docs` | @kwistren |
| **Дизайнер** | [`design/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/design) | `dev/docs` | @shtukaturka228 |
| **AI-инженер** | [`ai/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/ai/ai) и [`backend/data/prompts/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/ai/backend/data/prompts) (`.txt/.json/.md`) | `dev/ai` | @salkaroo |
| **Тимлид** | [`docs/management/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/docs/management) | `dev/docs` | @kirillku-02 |
| **Frontend** | [`frontend/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/frontend/frontend) | `dev/frontend` | @adoroannegare, @shtukaturka228 |
| **Backend** | [`backend/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/backend/backend) | `dev/backend` | @Gupkagrop |
| **Fullstack (полировка)** | `backend/` + `frontend/` | `dev/fullstack` | @Gupkagrop, @adoroannegare, @shtukaturka228 |

Наставник: Кирилл (@geekiot-hub). Подробные права — в [team/roles.md](team/roles.md).

---

## Miro и GitHub

1. Задачи (`К выполнению` → `В работе` → `Готово`) — на [доске Miro](https://miro.com/app/board/uXjVEHRi8WA=/).
2. Код, промпты, документы, контракты и ADR — в GitHub (в PR укажи карточку Miro и перенеси её в «Готово» после мержа).

---

## Вариант 1 — Через сайт GitHub или чат (для `dev/ai` и `dev/docs`)

1. Открой свою папку в своей ветке (`dev/ai` для AI-инженера — в том числе прямая правка `backend/data/prompts/`, только `.txt`, `.json`, `.md`; `dev/docs` для аналитика, дизайнера и тимлида) → карандаш / Upload → **Commit directly to the `dev/ai` / `dev/docs` branch** (новые ветки `*-patch-*` не создавать). Когда готово — открой PR в `main`.
2. Или отправь текст/промпты/ссылку Figma в чат команды — Денис перенесёт в репозиторий.
3. **Запрет секретов и размера:** не загружай `.env`, ключи, пароли, ПДн респондентов и файлы `> 10 МБ` ([SECURITY.md](SECURITY.md)); `scope-guard` блокирует нарушения автоматически.

---

## Вариант 2 — С Git / ИИ-агентом

- Код пишется только в `dev/backend` (`backend/`), `dev/frontend` (`frontend/`) и общей ветке полировки `dev/fullstack` (`backend/` + `frontend/`). В `dev/ai` и `dev/docs` разрешены документы, макеты и промпты (`backend/data/prompts/` — строго `.txt/.json/.md`).
- Настройка один раз после `git clone`:
  ```powershell
  .\scripts\setup.ps1 <backend|frontend|fullstack|ai|design|analytics|teamlead>
  # bash scripts/setup.sh <роль>
  ```
- Ежедневный цикл:
  ```powershell
  git switch <твоя_ветка>; git fetch --all --prune; git merge origin/main
  # если dev/fullstack, dev/ai или dev/docs: git merge origin/<твоя_ветка> --no-edit
  .\scripts\team-sync.ps1
  # ... работа ...
  .\scripts\check-scope.ps1
  git add -A; git commit -m "feat(backend): ..."; git push origin <твоя_ветка>
  ```

### Pull Request, права и зоны
- Мерж в `main` — обычным merge commit (не squash).
- `backend`, `frontend` и `fullstack` имеют права `maintain` (исключение `--force-with-lease` строго в свою `dev/backend` или `dev/frontend`; `dev/fullstack` защищена от `force-push`, удаления и прямых пушей не-кодовых ролей); взаимные запреты `frontend/` vs `backend/` проверяет `scope-guard` по [team/scopes.conf](team/scopes.conf) и `ACTOR_LOGIN`.
- Для ролей `dev/ai` и `dev/docs` действуют строгие зоны из [team/scopes.conf](team/scopes.conf).

---

## Связанные документы

[README.md](README.md) · [AGENTS.md](AGENTS.md) · [team/roles.md](team/roles.md) · [team/scopes.conf](team/scopes.conf) · [SECURITY.md](SECURITY.md)
