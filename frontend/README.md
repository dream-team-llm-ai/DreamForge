# Frontend (`frontend/`)

> [!NOTE]
> Рабочая папка роли `frontend` (@adoroannegare, @shtukaturka228) в ветке `dev/frontend`. Правила для ИИ-агента — в [AGENTS.md](AGENTS.md).

- **Задачи:** [Доска Miro](https://miro.com/app/board/uXjVEHRi8WA=/)
- **Стек:** `React 19`, `TypeScript 5.9`, `Vite 7` (`package.json`; оформить `docs/decisions/0003-frontend-stack.md`).
- **Контракты и база (`main 2b01d02` — Backend API Freeze):**
  - Замороженный HTTP-контракт (`/api/v1`, **`46` операций на `33` путях**): [contracts/openapi.json](../contracts/openapi.json)
  - Чеклист стыковки SPA, `320:3` и `17` экранов `0:1` (Шаг `2.4` до `14.12`, далее полировка `14–18.12`): [backend/docs/backend-architecture-and-plan.md](../backend/docs/backend-architecture-and-plan.md) (§§`2.1`, `2.2`, `6.1`)
  - Макеты: [Figma `0:1` + `320:3`](https://www.figma.com/design/Wc8RsitxHTpMnLFvn39kFY/Untitled?node-id=0-1) · Контракт ИИ: [ADR 0002](../docs/decisions/0002-backend-stack.md) · [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md)

## Локальная стыковка с backend (2 терминала)

1. **Терминал 1 (`backend`, `LLM_PROVIDER=mock`, см. [backend/README.md](../backend/README.md)):** подготовь `backend/.env` (`JWT_SECRET >= 32` байт), затем из `backend/`:
   ```powershell
   Push-Location backend
   .\.venv\Scripts\alembic.exe upgrade head
   .\.venv\Scripts\python.exe -m app.seed
   .\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000 --workers 1
   ```
2. **Терминал 2 (`frontend`):** настрой dev-proxy `/api → http://127.0.0.1:8000` в `vite.config.ts` и запусти:
   ```powershell
   npm install
   npm run dev
   ```
   Перед коммитом: `npm run build` (`tsc --noEmit && vite build`) из `frontend/` и `.\scripts\check-scope.ps1` из корня.

## Старт с ИИ-агентом
1. Один раз: `.\scripts\setup.ps1 frontend` (Windows) или `bash scripts/setup.sh frontend`.
2. Запрос агенту: `Моя роль — frontend. Прочитай AGENTS.md, frontend/AGENTS.md и contracts/openapi.json, сделай синхронизацию и помоги с задачей Шага 2.4.`
