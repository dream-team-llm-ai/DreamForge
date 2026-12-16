# 0004. Выбор языковой модели DreamForge

- **Статус:** принято
- **Дата:** 2026-12-10
- **Затронутые роли:** AI, backend, teamlead

## Контекст

Агенту нужно вести диалог на русском, вызывать read-tools и возвращать валидный JSON-черновик с дословными цитатами по [контракту](../../contracts/backend-ai.md).

## Решение

Выбран **План A — `GigaChat-2-Pro`** через прямой REST Sber PERS (`https://api.giga.chat/v1`) поверх `AgentRunner`:
- на базовом срезе `E01/E02/E04/E08` модель `GigaChat-2-Pro` показала лучший результат (`4/4` без repair против `3/4` у `GigaChat-3-Ultra`) и подтвердила tool calling (`auto -> none`), `X-Session-ID` кэш и стабильный cooldown после отмены (`2.0 с`);
- `mock` используется для детерминированных тестов и CI; `openai_compat` (Cloud.ru) остаётся резервным Планом B после полной регрессии и замеров.

## Последствия

- Обязателен глобальный `asyncio.Semaphore(1)` на один вызов модели и цепочка сертификатов Минцифры в `prod`.
- Качество модели контролируется через `run_evals.py`, [rubrics-r1-r5.md](../../ai/rubrics-r1-r5.md) и [trainer-quality-passport.md](../product/trainer-quality-passport.md).
