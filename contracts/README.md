# Контракты между ролями

> [!NOTE]
> Здесь лежат договорённости между ролями. В шапке каждого файла указаны редактор (кто правит) и согласующий. Остальные предлагают изменения через Issue или комментарий в PR.

- [openapi.json](openapi.json) — канонический HTTP-контракт `backend ↔ frontend` (`/api/v1`, автогенерируется через `backend/app/export_openapi.py`; редактор — `backend`, потребитель — `frontend`)
- [backend-ai.md](backend-ai.md) — обмен между сервером и ИИ-тренером (редактор — `backend`, согласующий — `ai`)
- [ui-sitemap.md](ui-sitemap.md) — разделы меню и страницы (редактор — `design`, согласующий — `frontend`)

## Правила

- Изменение любого файла в `contracts/` — **отдельным коммитом** (`docs(contracts): ...`), с записью в `team/status/<роль>.md` и согласованием потребителя в PR.
- Изменения `/api/v1` сохраняют обратную совместимость (сначала сервер поддерживает новый формат, затем мигрирует клиент).
- Для содержимого `ArtifactResponse.data` (описанного в OpenAPI как `object`) канон схем задан в [backend/app/schemas/artifact.py](../backend/app/schemas/artifact.py) и [backend/docs/backend-architecture-and-plan.md](../backend/docs/backend-architecture-and-plan.md) (раздел `6.1`).
