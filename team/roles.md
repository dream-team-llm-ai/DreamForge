# Роли команды

> [!NOTE]
> Соответствие роль ↔ ветка ↔ команда GitHub ↔ зона ↔ участник. Меняет только мейнтейнер через `maint/*` PR.

| Роль | Тип | Ветка | Команда GitHub | Зона | Участник |
|---|---|---|---|---|---|
| backend | код | `dev/backend` | `backend` | `backend/`, `contracts/`, `docs/decisions/` | Денис (@Gupkagrop) |
| frontend | код | `dev/frontend` | `frontend` | `frontend/`, `contracts/`, `docs/decisions/` | @adoroannegare |
| ai | документы | `dev/docs` (общая, опц.) | `ai` | `ai/`, `contracts/backend-ai.md`, `docs/decisions/` | @salkaroo |
| design | документы | `dev/docs` (общая, опц.) | `design` | `design/`, `contracts/ui-sitemap.md` | @shtukaturka228 |
| analytics | документы | `dev/docs` (общая, опц.) | `analytics` | `docs/product/` | @kwistren |
| teamlead | документы | `dev/docs` (общая, опц.) | `teamlead` | `docs/management/`, `docs/decisions/` | @kirillku-02 |

Мейнтейнер: Денис (@Gupkagrop, команда `maintainers`). Наставник команды: Кирилл (@geekiot-hub, внешний коллаборатор с правами `triage`). По умолчанию все команды ролей (`backend`, `frontend`, `ai`, `design`, `analytics`, `teamlead`) имеют права `write` на репозиторий — это даёт доступ к `push` в свою ветку (`dev/backend`, `dev/frontend`, `dev/docs`) и PR (задачи ведутся в Miro).
