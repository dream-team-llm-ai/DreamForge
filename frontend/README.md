# Frontend (`frontend/`)

> [!NOTE]
> Рабочая папка SPA (`React 19`, `TypeScript 5.9 strict`, `Vite 7`, Vanilla CSS). Правила для ИИ-агента — в [AGENTS.md](AGENTS.md).

- **Задачи и контракты:** [Доска Miro](https://miro.com/app/board/uXjVEHRi8WA=/) · [DESIGN.md](../DESIGN.md) · [ADR 0003](../docs/decisions/0003-frontend-stack.md) · [contracts/openapi.json](../contracts/openapi.json) (`73` операции на `55` путях)

## Интеграция `/api/v1`

- Роутер History API ([src/router.ts](src/router.ts)), dev-proxy `/api -> http://127.0.0.1:8000` (`90 с`, [vite.config.ts](vite.config.ts)).
- HTTP-клиент [src/api/client.ts](src/api/client.ts) (`Bearer JWT` в `localStorage`, без доменного фолбэка) и модули [account.ts](src/api/account.ts), [projects.ts](src/api/projects.ts), [members.ts](src/api/members.ts), [artifacts.ts](src/api/artifacts.ts), [backlog.ts](src/api/backlog.ts), [sprints.ts](src/api/sprints.ts), [teamReviews.ts](src/api/teamReviews.ts), [trainer.ts](src/api/trainer.ts), [types.ts](src/api/types.ts).
- Снимок на моках заморожен в `maint/frontend-mocks`.

## Локальный запуск и проверки

1. **Backend (`127.0.0.1:8000`, `LLM_PROVIDER=mock`, см. [backend/README.md](../backend/README.md)):**
   ```powershell
   Push-Location backend; .\.venv\Scripts\alembic.exe upgrade head; .\.venv\Scripts\python.exe -m app.seed; .\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000 --workers 1; Pop-Location
   ```
   Демо-аккаунт сида («Сканер подписок»): `demo@dreamforge.local` / `DemoPass123!`.
2. **Frontend (`http://127.0.0.1:5173`):**
   ```powershell
   Push-Location frontend; npm ci; npm run dev -- --host 127.0.0.1 --port 5173; Pop-Location
   ```
3. **Перед коммитом (`141` тест):**
   ```powershell
   Push-Location frontend; npx tsc --noEmit; node --test tests/*.test.mjs; npm run build; Pop-Location
   .\scripts\check-scope.ps1
   ```
