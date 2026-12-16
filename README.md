# DreamForge

![Backend](https://img.shields.io/badge/Backend-Python_3.12%2B_%7C_FastAPI-009688?style=flat-square)
![Frontend](https://img.shields.io/badge/Frontend-React_19_%7C_TypeScript_%7C_Vite-3178C6?style=flat-square)
![DB](https://img.shields.io/badge/DB-SQLite_WAL_%E2%86%92_PostgreSQL-4479A1?style=flat-square)
![LLM](https://img.shields.io/badge/LLM-GigaChat_%E2%86%92_Cloud.ru-6366F1?style=flat-square)

**DreamForge** — AI-native PDLC-тренер и рабочее пространство для студенческих продуктовых команд (**УНЦ ИИ 5, УрФУ, ИРИТ-РТФ**). Сервис обучает агентной разработке и сопровождает команды `5–7` человек по всем 10 требованиям кейса: ИКР, исследования, SMARTER, Lean Canvas, User Story Map, бэклог (`AgentBrief`), спринты с ИИ-агентами и встречи Daily / Demo / Retro.

Принцип — **ИИ как наставник + Human-in-the-Loop (HITL)**: агент опирается на материалы с дословным цитированием (`slice`), задаёт наводящие вопросы (`teach`) и предлагает черновики с подтверждением **«✓ Применить»** (`409 DRAFT_STALE`).

## Возможности и маршрут PDLC

- Аккаунты (`ADMIN_USER_IDS`, Resend для подтверждения почты и сброса пароля), приглашения команды по ссылке, демопроект, поиск и экспорт в PDF (`pilot-2026-12`); деплой и откат — [deploy/README.md](deploy/README.md).

| Этап | Модули и инструменты | Ключевое в продукте |
|---|---|---|
| **Старт и обзор** | Аккаунты · Команды `5–7` · Онбординг · Обзор | `project_members <= 7`, `needs_review`, персональный `recap` |
| **Исследование** | ИКР · План (`6` секций) · Проведение и синтез | Эвристика ИКР 6.2, `materials`, `research_analysis` с цитатами |
| **Проектирование** | SMARTER · Lean Canvas (`9` блоков) · USM | 4-ступенчатая лестница, сборка Canvas с ИИ, `ImpactMap` |
| **Разработка** | Бэклог (`AgentBrief`) · Спринты · Daily/Demo/Retro | `result_url` + медиана `cycle_time`, ёмкость, проверка обещаний Retro |
| **Сквозные** | ИИ-тренер (`10` режимов, `3` стиля) · Поиск · Теория | Workspace `320:3` (`Ctrl+K`), экспорт решения `.md`, `5` read-tools (`0 PII`) |

## Архитектура и стек

```mermaid
flowchart LR
    UI["React 19 + TypeScript (Vite SPA)"] -->|"REST API (JSON + JWT)"| API["FastAPI Backend"]
    API --> DB[("SQLite WAL → PostgreSQL + pgvector")]
    API --> LLM["LLM Gateway (Mock / GigaChat / Cloud.ru)"]
```

| Слой | Технологии |
|---|---|
| **Frontend** | `React 19`, `TypeScript 5.9` (`strict`), `Vite 7`, `@fontsource/inter`, [DESIGN.md](DESIGN.md) |
| **Backend** | `Python 3.12+`, `FastAPI`, `Pydantic v2`, `SQLAlchemy (async)`, `SQLite WAL` + `Alembic`, `JWT` + `Argon2` |
| **ИИ-контур** | `AgentRunner`, `5` read-tools (`0 PII`), `GigaChat-2-Pro` / `mock`, [contracts/backend-ai.md](contracts/backend-ai.md) |
| **Качество** | `ruff`, `mypy --strict`, `pytest`, `Hurl`, Docker + Caddy (`deploy/`) |

## Статус к защите (19 декабря)

Контракт — `73` операции `/api/v1` на `55` путях ([contracts/openapi.json](contracts/openapi.json)), миграции `0001–0010` (`21` таблица SQLite WAL).

- **Готово (`283` `pytest`, `141` frontend-тест):** `10/10` требований кейса, `17` экранов `0:1` + `6` разделов `320:3`, дизайн-система [DESIGN.md](DESIGN.md) (60fps, WCAG AA), технический SEO под РФ, 3 стиля работы ИИ-тренера (`Авто` / `Тренер` / `Консультант`), автосборка `Lean Canvas`, живой поиск внутри проекта (`Ctrl+K`), `DecisionTrail` + экспорт карточки решения `.md`, `ImpactMap`, `recap`, `result_url` + `cycle_time`, проверка обещаний Retro и [паспорт качества ИИ-тренера](docs/product/trainer-quality-passport.md).
- **Далее (`14–18.12`) → Защита (`19.12`):** релиз в `main`, обновление VPS и учебные пилоты.
- **Post-MVP (`> 19.12`):** `PostgreSQL + asyncpg + pgvector`, `--workers > 1`, `SSE`, `FTS5`, `project_memory`.

## Локальный запуск

### Backend
1. Создай `backend/.env` из [backend/.env.example](backend/.env.example) (`JWT_SECRET >= 32` байт, `LLM_PROVIDER=mock`, `LLM_ENV=dev`).
2. Запусти из `backend/`:
   ```powershell
   python -m venv backend\.venv
   .\backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
   Push-Location backend
   .\.venv\Scripts\alembic.exe upgrade head
   .\.venv\Scripts\python.exe -m app.seed
   .\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000 --workers 1
   ```
   Swagger: `http://127.0.0.1:8000/docs` (демо: `demo@dreamforge.local` / `DemoPass123!`).

### Frontend
```powershell
cd frontend
npm ci
npm run dev
```

## Команда

`Backend` — Денис (@Gupkagrop) · `Frontend` — @adoroannegare, @shtukaturka228 · `AI` — @salkaroo · `Дизайн` — @shtukaturka228 · `Аналитика` — @kwistren · `Тимлид` — @kirillku-02 · `Наставник` — Кирилл (@geekiot-hub)

> [!NOTE]
> Процессы и ветки: [CONTRIBUTING.md](CONTRIBUTING.md) · Инструкции ИИ-агентов: [AGENTS.md](AGENTS.md)
