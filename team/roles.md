# Роли команды

> [!NOTE]
> Соответствие роль ↔ ветка ↔ команда GitHub ↔ зона ↔ участник. Меняет только мейнтейнер через `maint/*` PR.

| Роль | Тип | Ветка | Команда GitHub | Зона | Участник |
|---|---|---|---|---|---|
| backend | код | `dev/backend` | `backend` | `backend/`, `contracts/`, `docs/decisions/` | Денис (@Gupkagrop) |
| frontend | код | `dev/frontend` | `frontend` | `frontend/`, `contracts/`, `docs/decisions/` | TBD |
| ai | документы | `dev/docs` (общая, опц.) | `ai` | `ai/`, `contracts/backend-ai.md`, `docs/decisions/` | TBD |
| design | документы | `dev/docs` (общая, опц.) | `design` | `design/`, `contracts/ui-sitemap.md` | TBD |
| analytics | документы | `dev/docs` (общая, опц.) | `analytics` | `docs/product/` | TBD |

Мейнтейнер: Денис (@Gupkagrop, команда `maintainers`). Если некодовый участник (`ai`, `design`, `analytics`) работает только через комментарии к Issue и не пользуется веткой, мейнтейнер может понизить его права на репозиторий с `push` до `triage`.
