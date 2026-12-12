# Роли команды

> [!NOTE]
> Соответствие роль ↔ ветка ↔ команда GitHub ↔ зона ↔ участник. Меняет только мейнтейнер через `maint/*` PR.

| Роль | Тип | Ветка | Команда GitHub | Зона | Участник |
|---|---|---|---|---|---|
| backend | код | `dev/backend` | `backend` | всё, кроме `frontend/` и `team/status/frontend.md` | Денис (@Gupkagrop) |
| frontend | код | `dev/frontend` | `frontend` | всё, кроме `backend/` и `team/status/backend.md` | @adoroannegare, @shtukaturka228 |
| fullstack | код | `dev/fullstack` | `fullstack` | всё (`*`, общая ветка полировки `backend` + `frontend`) | Денис (@Gupkagrop), @adoroannegare, @shtukaturka228 |
| ai | документы | `dev/ai` | `ai` | `ai/`, `backend/data/prompts/` (`.txt/.json/.md`), `contracts/backend-ai.md`, `docs/decisions/` | @salkaroo |
| design | документы | `dev/docs` (общая, опц.) | `design` | `design/` | @shtukaturka228 |
| analytics | документы | `dev/docs` (общая, опц.) | `analytics` | `docs/product/` | @kwistren |
| teamlead | документы | `dev/docs` (общая, опц.) | `teamlead` | `docs/management/`, `docs/decisions/` | @kirillku-02 |

Мейнтейнер: Денис (@Gupkagrop, команда `maintainers`). Наставник команды: Кирилл (@geekiot-hub, внешний коллаборатор с правами `triage`). Команды `backend`, `frontend` и `fullstack` имеют права **`maintain`** (максимальные права разработчика: PR и merge, создание/удаление feature-веток, `--force-with-lease` в свою `dev/backend` / `dev/frontend`, Actions, релизы, деплои — при жёстком запрете менять чужую зону `frontend/` / `backend/` в профильных ветках через `scope-guard`; общая `dev/fullstack` защищена от удаления, force-push и прямых пушей не-кодовых ролей через rulesets); роль `ai` работает в отдельной ветке `dev/ai` (`write` / `push`), остальные команды документов (`design`, `analytics`, `teamlead`) имеют `write` (`push`) и работают в `dev/docs` (создание веток закрыто ruleset `restrict-branch-creation`). Задачи команды ведутся в Miro.
