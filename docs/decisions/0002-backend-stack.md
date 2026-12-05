# 0002. Выбор стека backend

> [!NOTE]
> ADR по задаче #14 (`area:backend`, `area:decisions`). Затрагивает команды `backend`, `frontend` и `ai`. Протокол взаимодействия с ИИ (`JSON-first + AgentRunner` на `httpx==0.29.0`), миграции **Alembic** в Волне 1 (`6–7.12`), одноворкерный режим SQLite WAL (`--workers 1` к защите `19.12`) и пин `sqlalchemy[asyncio]==2.1.9` уточнены в [ADR 0005](0005-llm-json-contract-and-providers.md) и [backend-architecture-and-plan.md](../../backend/docs/backend-architecture-and-plan.md).

- **Статус:** принято
- **Дата:** 2026-12-02
- **Затронутые роли:** backend, frontend, ai

## Контекст

Для DreamForge нужен backend-сервис (модульный монолит), который за короткий срок до предзащиты (05.12.2026) и к финалу обеспечит:
- регистрацию и авторизацию по JWT;
- хранение пользователей, сессий PDLC, истории диалога и артефактов;
- потоковую выдачу ответов ИИ-тренера по SSE и отдельный структурированный JSON-запрос для сохранения артефактов PDLC через внешний LLM API по ключу;
- удобную интеграцию с `frontend` и `ai`.

## Варианты

1. **Python 3.12+ + FastAPI + Pydantic v2 + SQLAlchemy + SQLite (WAL)**
   - *Плюсы:* максимальная скорость разработки; нативный `async` для SSE и LLM API; автогенерация OpenAPI/Swagger (`/docs`) для frontend; родная экосистема для AI/LLM (общий язык с AI-инженером); уже установлен в локальном окружении (`Python 3.14`).
   - *Минусы:* при работе с SQLite нужен 1 воркер Uvicorn (`--workers 1`) и режим WAL; на Python 3.13+ нельзя использовать устаревшие `passlib` и `python-jose` (требуются `pwdlib[argon2]` и `PyJWT`).
2. **TypeScript (Node.js) + Fastify / Hono**
   - *Плюсы:* единый язык с frontend, быстрый HTTP/SSE.
   - *Минусы:* менее удобный стык с Python-инструментами AI-инженера, нет такой же встроенной связки OpenAPI + Pydantic из коробки.
3. **Go (Gin / Chi)**
   - *Плюсы:* один бинарник, высокая производительность.
   - *Минусы:* беднее экосистема для работы с LLM и быстрых экспериментов со схемами.
4. **Rust (Axum + Tokio + SQLx)**
   - *Плюсы:* строгая типизация и производительность.
   - *Минусы:* заметно выше порог и время на правку схем/трейтов в темпе хакатона; для I/O-bound сервиса ожидания LLM прирост скорости не даёт продуктового эффекта.

## Решение

Выбран стек **Python 3.12+ + FastAPI + Pydantic v2 + SQLAlchemy + SQLite (WAL)**.

Ключевые библиотеки:
- API и сервер: `fastapi`, `uvicorn[standard]` (`--workers 1` для SQLite), `pydantic>=2`, `pydantic-settings`
- Хранилище: `sqlalchemy>=2`, `aiosqlite` (SQLite с `journal_mode=WAL`, `busy_timeout=5000`, `foreign_keys=ON`)
- Безопасность: `pwdlib[argon2]` (хэширование паролей), `PyJWT` (JWT-токены)
- LLM и тесты: `openai` (`AsyncOpenAI` для OpenAI-compatible API), `httpx`, `pytest`, `pytest-asyncio`

## Последствия

- **Для `backend`:** единая архитектура модульного монолита, быстрый старт кода сразу после принятия этого ADR, простая отладка и автотесты с `mock`-адаптером LLM. Переход на PostgreSQL возможен в будущем через `DATABASE_URL` без переписывания логики.
- **Для `frontend`:** доступ к актуальной спецификации `/docs` (Swagger/OpenAPI), настроенный CORS и обязательная передача JWT в заголовке `Authorization: Bearer <token>` (для SSE используется `fetch` + `ReadableStream`).
- **Для `ai`:** общий язык (Python) для промптов, схем и тестов, а также унифицированный OpenAI-compatible контракт в [contracts/backend-ai.md](../../contracts/backend-ai.md).
