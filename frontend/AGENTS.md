# Зона frontend (`frontend/`)

> [!NOTE]
> Правила для агента frontend-разработчика. Дополняют корневой [AGENTS.md](../AGENTS.md). Ветка: `dev/frontend`.

Можно менять: всё, кроме `backend/` и `team/status/backend.md` (см. [team/scopes.conf](../team/scopes.conf)).

## Задачи Sprint 0

| Файл | Содержимое |
|---|---|
| `docs/tools.md` | принципы создания веб-интерфейса, выбор инструментов (итог — ADR `0003`) |
| `docs/plan.md` | структура страниц, как может выглядеть продукт (вместе с дизайнером) |

Ты согласуешь `contracts/ui-sitemap.md` (редактор — design).

## Правила

- Код пишется в `frontend/` только после принятия ADR о стеке.
- Макеты бери из `design/` (чтение) и из ссылок в `design/figma-links.md`.
- Нужны данные от сервера — смотри `contracts/`, недостающее запрашивай Issue с меткой `needs:frontend`.
