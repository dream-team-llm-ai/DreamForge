# Инструкции для GitHub Copilot в DreamForge

Перед любой задачей обязательно прочитай [AGENTS.md](../AGENTS.md) и `AGENTS.md` своей зоны (`backend/`, `frontend/`, `ai/`, `design/`, `docs/product/`, `docs/management/`).

Главные правила:
- Определи роль человека и проверь текущую ветку (`dev/backend`, `dev/frontend` или `dev/docs`). На `main` ничего не коммить.
- Меняй файлы по `team/scopes.conf`: для `dev/backend` — всё кроме `frontend/` и `team/status/frontend.md`; для `dev/frontend` — всё кроме `backend/` и `team/status/backend.md`; для ролей в `dev/docs` — только свою папку и свой файл в `team/status/<роль>.md`. Создавать новые ветки на GitHub можно только командам `backend`, `frontend` и `maintainers`.
- В `dev/docs` код запрещён — только документы, промпты и макеты.
- Никогда не добавляй секреты и ключи (`.env`, `*.key`, `credentials*.json`) и не выдумывай ответы респондентов.
- Коммиты и общение — на русском языке, с номером Issue (`#N`) и строкой `Agent: copilot` в конце сообщения коммита.
