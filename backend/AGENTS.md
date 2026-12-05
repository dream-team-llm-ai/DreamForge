# Зона backend (`backend/`)

> [!NOTE]
> Правила для агента backend-разработчика. Дополняют корневой [AGENTS.md](../AGENTS.md). Ветка: `dev/backend`.

Можно менять: всё, кроме `frontend/` и `team/status/frontend.md` (см. [team/scopes.conf](../team/scopes.conf)).

## Актуальная спецификация и план

Единый актуальный план архитектуры и поэтапной реализации (`Stage 1 → Sprint 3`) находится в `docs/backend-architecture-and-plan.md`, пакет AI-агента — в `docs/ai-engineer-package-v2.md`.

Ты **редактор** `contracts/backend-ai.md` (согласует `ai`).

## Правила

- Код пишется в `backend/` только после принятия ADR о стеке.
- Контракт для frontend фиксируется в `contracts/` (через автогенерируемый `contracts/openapi.json` в Stage 1); изменения — отдельным коммитом и с записью в status.
- Секреты — только `.env.example`.
