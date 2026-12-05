# Frontend (`frontend/`)

> [!NOTE]
> Рабочая папка роли `frontend` (@adoroannegare, @shtukaturka228) в ветке `dev/frontend`. Правила для ИИ-агента — в [AGENTS.md](AGENTS.md).

- **Задачи:** [Доска Miro (задачи команды)](https://miro.com/app/board/uXjVEHRi8WA=/)
- **Стек (`Stage 1` UI готов):** `React 19`, `TypeScript 5.9`, `Vite 7` (`package.json`; оформить `docs/decisions/0003-frontend-stack.md`, исторические заметки Sprint 0 лежат в `docs/tools.md` и `docs/plan.md`).
- **Контракты и стык с backend:**
  - Канонический HTTP-контракт (`/api/v1`, `21` операция): [contracts/openapi.json](../contracts/openapi.json)
  - Протокол агента (`JSON-first` + polling к защите **19 декабря**; потоковый SSE — в Post-MVP): [ADR 0002](../docs/decisions/0002-backend-stack.md) и проект [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md)
  - Чеклист маппинга текущего прототипа на REST API и календарь Волн 1–3 до `19.12` *(целевая стыковка UI с API перенесена на конец Волны 2 до заморозки `13.12`)*: [backend/docs/backend-architecture-and-plan.md](../backend/docs/backend-architecture-and-plan.md) (разделы `6.1` и `8`)

## Локальная стыковка с backend (2 терминала)

1. **Терминал 1 (`backend` в режиме `mock`, см. [backend/README.md](../backend/README.md)):** подготовь `backend/.env` (`LLM_PROVIDER=mock`, `JWT_SECRET >= 32B`), затем из `backend/`:
   ```powershell
   .\.venv\Scripts\python.exe -m app.seed
   .\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000 --workers 1
   ```
2. **Терминал 2 (`frontend`):** из `frontend/` настрой dev-proxy `/api → http://127.0.0.1:8000` в `vite.config.ts` и запусти:
   ```powershell
   npm install
   npm run dev
   ```
   Перед коммитом проверь сборку и зону из `frontend/` и корня: `npm run build` (`tsc --noEmit && vite build`) и `.\scripts\check-scope.ps1`.

## Старт с ИИ-агентом / Git
1. Один раз: `.\scripts\setup.ps1 frontend` (Windows) или `bash scripts/setup.sh frontend`.
2. Запрос агенту: `Моя роль — frontend. Прочитай AGENTS.md, frontend/AGENTS.md и contracts/openapi.json, сделай синхронизацию и помоги с задачей.`
