# Инструкции для GitHub Copilot в DreamForge

Перед любой задачей обязательно прочитай [AGENTS.md](../AGENTS.md) и `AGENTS.md` своей зоны (`backend/`, `frontend/`, `ai/`, `design/`, `docs/product/`, `docs/management/`).

Главные правила:
- Определи роль человека и проверь текущую ветку (`dev/backend`, `dev/frontend` или `dev/docs`). На `main` ничего не коммить.
- Меняй файлы **только** в зоне своей роли (`team/scopes.conf`) и свой файл в `team/status/<роль>.md`.
- В `dev/docs` код запрещён — только документы, промпты и макеты.
- Никогда не добавляй секреты и ключи (`.env`, `*.key`, `credentials*.json`) и не выдумывай ответы респондентов.
- Коммиты и общение — на русском языке, с номером Issue (`#N`) и строкой `Agent: copilot` в конце сообщения коммита.
