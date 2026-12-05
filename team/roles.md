# Роли команды

> [!NOTE]
> Соответствие роль ↔ ветка ↔ команда GitHub ↔ зона ↔ участник. Меняет только мейнтейнер через `maint/*` PR.

| Роль | Тип | Ветка | Команда GitHub | Зона | Участник |
|---|---|---|---|---|---|
| backend | код | `dev/backend` | `backend` | всё, кроме `frontend/` и `team/status/frontend.md` | Денис (@Gupkagrop) |
| frontend | код | `dev/frontend` | `frontend` | всё, кроме `backend/` и `team/status/backend.md` | @adoroannegare, @shtukaturka228 |
| ai | документы | `dev/docs` (общая, опц.) | `ai` | `ai/`, `contracts/backend-ai.md`, `docs/decisions/` | @salkaroo |
| design | документы | `dev/docs` (общая, опц.) | `design` | `design/`, `contracts/ui-sitemap.md` | @shtukaturka228 |
| analytics | документы | `dev/docs` (общая, опц.) | `analytics` | `docs/product/` | @kwistren |
| teamlead | документы | `dev/docs` (общая, опц.) | `teamlead` | `docs/management/`, `docs/decisions/` | @kirillku-02 |

Мейнтейнер: Денис (@Gupkagrop, команда `maintainers`). Наставник команды: Кирилл (@geekiot-hub, внешний коллаборатор с правами `triage`). Все команды ролей имеют доступ `write` (`push` в свою ветку и PR), но **создавать новые ветки на GitHub** разрешено только командам `backend`, `frontend` и `maintainers` (ruleset `restrict-branch-creation`); роли документов (`ai`, `design`, `analytics`, `teamlead`) работают напрямую в `dev/docs`. Задачи команды ведутся в Miro.
