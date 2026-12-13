# DreamForge

![Backend](https://img.shields.io/badge/Backend-Python_3.12%2B_%7C_FastAPI-009688?style=flat-square)
![Frontend](https://img.shields.io/badge/Frontend-React_19_%7C_TypeScript_%7C_Vite-3178C6?style=flat-square)
![DB](https://img.shields.io/badge/DB-SQLite_WAL_%E2%86%92_PostgreSQL-4479A1?style=flat-square)
![LLM](https://img.shields.io/badge/LLM-GigaChat_%E2%86%92_Cloud.ru-6366F1?style=flat-square)

**DreamForge** — AI-native PDLC-тренер и рабочее пространство для студенческих продуктовых команд (**УНЦ ИИ 5, УрФУ, ИРИТ-РТФ**). Сервис обучает студентов **агентной разработке** и сопровождает команды `5–7` человек по всем 10 требованиям кейса: от идеи (ИКР) и исследования потребностей пользователей до SMARTER-целей, Lean Canvas, User Story Map, бэклога (`AgentBrief`), спринтов с ИИ-агентами и встреч Daily / Demo / Retro.

Ключевой принцип — **ИИ как наставник + Human-in-the-Loop (HITL)**: агент опирается на материалы проекта с цитированием источников (`slice`), задаёт наводящие вопросы (`teach`) и предлагает черновики с подтверждением **«✓ Применить»** и проверкой актуальности версии (`409 DRAFT_STALE`).

---

## Возможности и маршрут PDLC

- Настройки аккаунта открываются через аватар. Доступны имя, логин, почта, пароль, аватар и удаление аккаунта. Подтверждение почты и восстановление пароля по коду работают через Resend API после настройки отправителя.
- Участники могут открыть личный демопроект, искать по доступным проектам и сохранить сводку в PDF. Обзор показывает готовность разделов, историю и восстановление артефактов. Черновики материалов и сообщений тренеру сохраняются отдельно от опубликованных данных.
- Владелец управляет приглашениями по ссылке. Администратор видит статистику проектов и GigaChat, публикует объявления для центра уведомлений и управляет блокировками. Доступ в админ-панель выдаётся по UUID через `ADMIN_USER_IDS`.
- FAQ, правовые документы и страницы ошибок доступны без входа. Документы для пилота подготовлены в базовом виде. Порядок запуска и отката описан в [инструкции по деплою](deploy/README.md).

| Этап | Модули и инструменты | Назначение в продукте |
|---|---|---|
| **Старт, команды и обзор** | Регистрация/вход · Проект · Команды `5–7` · Онбординг · Обзор `7` модулей | `project_members <= 7`, контекст проекта, `needs_review` и «Рекомендованный шаг» |
| **Исследование** | ИКР · План исследования (`6` секций) · Проведение и синтез (`M01`/`R02`) | 3 уровня и воронка ИКР, `materials` (`planned\|conducted`), `research_analysis` с цитатами |
| **Проектирование** | SMARTER (`7` критериев) · Lean Canvas (`9` блоков) · User Story Map | Цель SMARTER, Canvas (`92:422`), USM (`roles → goals → tasks`, `92:632`) |
| **Агентная разработка** | Бэклог (`AgentBrief`) · Спринты (с ИИ-агентами) · Daily / Demo / Retro | `human\|agent` и `AgentBrief`, ёмкость спринтов (`hours\|sp`), `team_reviews` |
| **Сквозные инструменты** | ИИ-тренер (`10` режимов) · Теория · Workspace `320:3` | Разделяемые панели (`project_workspace`), `first-message` и шаги `5` инструментов (`0 PII`) |

---

## Архитектура и технологический стек

```mermaid
flowchart LR
    UI["React 19 + TypeScript (Vite SPA)"] -->|"REST API (JSON + JWT)"| API["FastAPI Backend"]
    API --> DB[("SQLite WAL → PostgreSQL + pgvector")]
    API --> LLM["LLM Gateway (Mock / GigaChat / Cloud.ru)"]
```

| Слой | Технологии и решения |
|---|---|
| **Frontend** | `React 19`, `TypeScript 5.9` (`strict`), `Vite 7`, `@fontsource/inter`, split-панели с DnD |
| **Backend** | `Python 3.12+`, `FastAPI`, `Pydantic v2`, `SQLAlchemy (async)`, `SQLite WAL` + `Alembic`, `JWT` + `Argon2` |
| **ИИ-контур** | `JSON-first`, `AgentRunner` (`httpx`), `5` read-tools (`0 PII`), `validate_draft`, промпты `backend/data/prompts/`, `GigaChat` / `mock` / усл. `Cloud.ru` |
| **Качество и деплой** | `ruff`, `mypy --strict`, `pytest`, `Hurl`, GitHub Actions, Docker + Caddy (`deploy/`) |

---

## Статус и дорожная карта к защите (19 декабря)

Контракт содержит 71 операцию `/api/v1`. Миграции до `0009_material_revision` включают модерацию, коды почты, приглашения, объявления и защиту параллельного редактирования материалов. Для живых запросов закреплён `GigaChat-2-Pro`.

- **Готово в `main` (`PR #62–#63`, `#67–#72` — Backend API Freeze `2b01d02`):** `16` таблиц БД (`Alembic 0001–0004`), **`46` операций `/api/v1`** ([contracts/openapi.json](contracts/openapi.json)), все `10/10` требований кейса, `AgentRunner` + `5` read-tools (`0 PII`), единый SSOT промптов `backend/data/prompts/` (открыт для правки `ai` в `dev/ai` и `backend` в `dev/backend`), `172` `pytest`, `smoke.hurl` (`20/20`), `mock evals` (`10/10 PASS`), live `GigaChat-2-Pro` (`E01–E08 PASS`, `0 repair`), дизайн `17` экранов Figma `0:1` + `6` разделов `320:3`, UI-прототип Stage 1, GitHub CI и конфиги `deploy/`.
- **В работе — Шаги `2.3–2.4` (до `14.12` Feature Freeze):**
  - `2.3` (до объединения): ревью `10` промптов в `backend/data/prompts/`, `ADR 0004` и рубрики `R1–R5` (`@salkaroo`, `dev/ai`), локальный стенд `backend`, серверный микро-PR `confirmed_ikr`;
  - `2.4` (объединение и фиксы до `14.12`): привязка Vite SPA (`dev/frontend`) ко всем `17` фреймам `0:1` и `6` разделам `320:3` к локальному `/api/v1` (строго без фолбэка в `localStorage`), локальный 12-шаговый E2E + `E01–E12` и реактивные фиксы `backend`.
- **Полировка, VPS и пилот (`14–18.12`) → Защита (`19.12`):** с `14.12` только полировка; выкат Docker+Caddy на VPS и нагрузочные прогоны (`3/7/15–21` акк.), 3 пилота по `5–7` чел. (`>= 80%`) и репетиция restore `18.12`.
- **Post-MVP (`> 19.12`):** `PostgreSQL + asyncpg + pgvector`, `--workers > 1`, потоковый `SSE`, бинарные файлы, `FTS5` / `search_materials`, отдельные таблицы трасс, `project_memory` и автозапуск внешних агентов.

---

## Локальный запуск

### Backend
1. Создай `backend/.env` из [backend/.env.example](backend/.env.example) (`JWT_SECRET >= 32` байт, `LLM_PROVIDER=mock`, `LLM_ENV=dev`).
2. Установи зависимости и запусти из `backend/`:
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

---

## Команда

`Backend` — Денис (@Gupkagrop) · `Frontend` — @adoroannegare, @shtukaturka228 · `AI` — @salkaroo · `Дизайн` — @shtukaturka228 · `Аналитика` — @kwistren · `Тимлид` — @kirillku-02 · `Наставник` — Кирилл (@geekiot-hub)

> [!NOTE]
> Процессы и ветки: [CONTRIBUTING.md](CONTRIBUTING.md) · Инструкции ИИ-агентов: [AGENTS.md](AGENTS.md)
