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
- FAQ, правовые документы и страницы ошибок доступны без входа. Базовые правовые документы (`pilot-2026-12`) приняты для учебного хакатонного пилота. Порядок запуска и отката описан в [инструкции по деплою](deploy/README.md).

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

Контракт содержит 73 операции `/api/v1` на 55 путях ([contracts/openapi.json](contracts/openapi.json)). Миграции до `0010_backlog_result_and_cycle_time` (`21` таблица SQLite WAL) включают модерацию, коды почты, приглашения, объявления, ревизию материалов, ссылку на результат задачи (`result_url`) и честный расчёт медианы цикла `in_progress → done`. Для живых запросов закреплён `GigaChat-2-Pro`.

- **Готово в `main`:** все `10/10` требований кейса, `AgentRunner` + `5` read-tools (`0 PII`), единый SSOT промптов [backend/data/prompts/](backend/data/prompts/), базовый пакет `pytest` + `mock evals 10/10 PASS`, live-проверки `GigaChat-2-Pro`, интегрированный Vite SPA (`17` экранов Figma `0:1` + `6` разделов `320:3` + аккаунты, админка, почтовые коды, приглашения, поиск, экспорт, FAQ и правовые документы `pilot-2026-12`), GitHub Actions CI и конфиги `deploy/`.
- **Подготовлено в `dev/fullstack` к защите (`268` `pytest`, `127` frontend-тестов):** сфокусированный `security-audit` (`0` Critical/High, `5` Medium закрыто), дизайн-система [DESIGN.md](DESIGN.md) (`360–1920px`, 60fps, WCAG AA), технический SEO под РФ (`robots.txt`, `sitemap.xml`, `og-cover.png`, `JSON-LD`), 4-ступенчатая лестница `SMARTER`, «Подтверждённый вклад» (`DecisionTrail`), `review_trigger` и «Карта последствий», «Задание для агента» (`result_url` + медиана `cycle_time`), проверка обещаний Retro, персональный `recap`, живой поиск внутри проекта, экспорт карточки решения `.md` с упражнением «Передай решение», унифицированный `409 DRAFT_STALE` с пересборкой, мягкая проверка ИКР 6.2 и воспроизводимый [паспорт качества ИИ-тренера](docs/product/trainer-quality-passport.md) (`run_quality_passport.py`).
- **Далее (`14–18.12`) → Защита (`19.12`):** выкладка актуального `main` на VPS (Docker + Caddy + HTTPS), live-проверки на стенде, пилоты (`>= 3` команд по `5–7` чел.) и репетиция восстановления БД `18.12`.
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
