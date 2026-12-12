# Frontend (`frontend/`)

> [!NOTE]
> Рабочая папка роли `frontend` (@adoroannegare, @shtukaturka228) в ветке `dev/frontend`. Правила для ИИ-агента — в [AGENTS.md](AGENTS.md).

- **Задачи:** [Доска Miro](https://miro.com/app/board/uXjVEHRi8WA=/)
- **Стек:** `React 19`, `TypeScript 5.9`, `Vite 7` (`package.json`; оформить `docs/decisions/0003-frontend-stack.md`).
- **Контракты и база (`main 2b01d02` — Backend API Freeze):**
  - Замороженный HTTP-контракт (`/api/v1`, **`46` операций на `33` путях**): [contracts/openapi.json](../contracts/openapi.json)
  - Чеклист стыковки SPA, `320:3` и `17` экранов `0:1` (Шаг `2.4` до `14.12`, далее полировка `14–18.12`): [backend/docs/backend-architecture-and-plan.md](../backend/docs/backend-architecture-and-plan.md) (§§`2.1`, `2.2`, `6.1`)
  - Макеты: [Figma `0:1` + `320:3`](https://www.figma.com/design/Wc8RsitxHTpMnLFvn39kFY/Untitled?node-id=0-1) · Контракт ИИ: [ADR 0002](../docs/decisions/0002-backend-stack.md) · [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md)

## Локальный запуск UI и стыковка с backend

1. **Текущий UI-режим (на моках `localStorage`, до интеграции с `/api/v1`):**
   ```powershell
   Push-Location frontend
   npm ci
   npm run dev
   ```
   SPA работает на `http://127.0.0.1:5173` (History API роутинг `/login`, `/register`, `/projects`, `/projects/new`, `/projects/:id/onboarding`, `/projects/:id`; для F5 на продакшене в `deploy/Caddyfile` настроен fallback `try_files ... /index.html`). В [vite.config.ts](vite.config.ts) уже настроен dev-proxy `/api → http://127.0.0.1:8000` (таймауты `90 с`).
2. **Локальный стенд backend для Шага 2.4 (`LLM_PROVIDER=mock`, см. [backend/README.md](../backend/README.md)):** подготовь `backend/.env` (`JWT_SECRET >= 32` байт), затем из `backend/`:
   ```powershell
   Push-Location backend
   .\.venv\Scripts\alembic.exe upgrade head
   .\.venv\Scripts\python.exe -m app.seed
   .\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000 --workers 1
   ```
   Перед коммитом: `npm run build` (`tsc --noEmit && vite build`) из `frontend/` и `.\scripts\check-scope.ps1` из корня.

## Старт с ИИ-агентом
1. Один раз: `.\scripts\setup.ps1 frontend` (Windows) или `bash scripts/setup.sh frontend`.
2. Запрос агенту: `Моя роль — frontend. Прочитай AGENTS.md, frontend/AGENTS.md и contracts/openapi.json, сделай синхронизацию и помоги с задачей Шага 2.4.`
