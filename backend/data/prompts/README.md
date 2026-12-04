# Рабочая копия промптов v2 и тестов JSON-first для backend

> [!NOTE]
> Рабочая копия пакета промптов v2 и синтетических тест-кейсов `T01–T09` (`json-first-v2.json`) от AI-инженера (`@salkaroo`) для подключения в `backend/app/llm/prompts.py`.

## Отличия от исходного пакета (`DreamForge-prompts-v2`)

- `research_plan-v2.txt` адаптирован под актуальный 6-раздельный экран Figma `92:212` (`goals`, `research_questions`, `hypotheses`, `target_audience` строкой, `action_plan`, `expected_results`; старые поля `methods`, `hypotheses[].status`, `action_plan[].method/status` оставлены опциональными на случай совместимости).
- `smarter-v2.txt` помечает `final_statement` как опциональное поле (на экране Figma `124:2` блок итоговой цели убран).

## Синхронизация

- Канонический источник промптов и тестов команды ведёт AI-инженер (`@salkaroo`) в папке `ai/prompts/` на ветке `dev/docs`.
- При обновлении `ai/prompts/` изменения переносятся сюда на `dev/backend` и проверяются на `T01–T09` (порог Экватора ≥ 20/21).
