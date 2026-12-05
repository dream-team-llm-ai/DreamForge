# Зона backend (`backend/`)

> [!NOTE]
> Правила для агента backend-разработчика. Дополняют корневой [AGENTS.md](../AGENTS.md). Ветка: `dev/backend`.

Можно менять: всё, кроме `frontend/` и `team/status/frontend.md` (см. [team/scopes.conf](../team/scopes.conf)).

## Актуальная спецификация и план

Единый актуальный план архитектуры и поэтапной реализации (`Stage 1 → Sprint 3`) находится в `docs/backend-architecture-and-plan.md`, пакет AI-агента — в `docs/ai-engineer-package-v2.md`.

Ты **редактор** `contracts/backend-ai.md` (согласует `ai`).

## Правила и порядок источников истины

- **Приоритет источников истины:** для HTTP DTO и схем — [contracts/openapi.json](../contracts/openapi.json); для фактического поведения Stage 1 — реализованный код `backend/app/` и тесты `backend/tests/`; для целевых этапов Sprint 1–3 — [docs/backend-architecture-and-plan.md](docs/backend-architecture-and-plan.md) и ADR.
- Код пишется в `backend/` только после принятия ADR о стеке.
- Контракт для frontend фиксируется в `contracts/` (через автогенерируемый `contracts/openapi.json` в Stage 1); изменения — отдельным коммитом и с записью в status.
- Изменения `/api/v1` сохраняют обратную совместимость; при добавлении/изменении эндпоинта первым вливается PR `dev/backend → main` с обновлённым [contracts/openapi.json](../contracts/openapi.json) (отдельный коммит `docs(contracts): ...`), чтобы `dev/frontend` мог сразу синхронизироваться и подключить UI.
- Перед коммитом прогонять детерминированные сенсоры из [backend/README.md](README.md) (`ruff format --check`, `ruff check`, `mypy backend\app`, `pytest backend\tests -q`, `hurl --test backend\tests\smoke.hurl` при правках HTTP/БД, `.\scripts\check-scope.ps1`).
- Секреты — только `.env.example`.
