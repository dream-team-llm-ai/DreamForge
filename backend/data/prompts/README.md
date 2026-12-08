# Рабочая копия промптов v2 / v2.1 и тестов JSON-first для backend

> [!NOTE]
> Рабочая копия пакета промптов (`system-v2.1.txt` + режимные инструкции `v2`) и синтетических тест-кейсов `T01–T09` (`json-first-v2.json`) для подключения в `backend/app/llm/prompts.py` *(Волна 1, Шаг 1.2)*.

## Состав и изменения (`v2.1` в Шаге 1.2)

- `system-v2.1.txt` — канонический системный промпт для кэшируемого `messages[0]` (`X-Session-ID`, без per-turn `nonce`): стиль `teach` (1 логический шаг за ход, починка пробела без мета-болтовни), работа с лёгким каталогом `available_materials` и инструментами `get_materials` / `get_artifact` / `get_project_overview()`, изоляция недоверенных данных в `<<<UNTRUSTED_DATA_<nonce> ...>>>`, обязательные дословные `evidence_quotes` и строгий JSON-конверт `AIEnvelope` для всех 6 типов артефактов.
- `research_plan-v2.txt` адаптирован под актуальный 6-раздельный экран Figma `92:212` (`goals`, `research_questions`, `hypotheses`, `target_audience` строкой, `action_plan`, `expected_results`; старые поля `methods`, `hypotheses[].status`, `action_plan[].method/status` оставлены опциональными на случай совместимости).
- `smarter-v2.txt` помечает `final_statement` как опциональное поле (на экране Figma `124:2` блок итоговой цели убран).
- `canvas-v2.txt` — инструкция режима `canvas` (Figma `92:422`, 9 блоков `[{id, text}]`, без `open_questions`).
- `story_map-v2.txt` — инструкция режима `story_map` (Figma `92:632`, иерархия `roles[] -> goals[] -> tasks[]` со стабильными `id`).
- `research_analysis-v2.txt` — инструкция режима `research_analysis` (`summary`, `findings`, `hypothesis_verdicts`, `next_actions`, обязательное чтение `conducted`-материалов через `get_materials` и дословные NFC-цитаты).

## Синхронизация

- Канонический источник промптов и тестов команды ведёт AI-инженер (`@salkaroo`) в папке `ai/prompts/` на ветке `dev/docs`.
- При обновлении `ai/prompts/` *(v2.1 для всех 10 режимов к `19.12`)* изменения переносятся сюда на `dev/backend` и проверяются на `T01–T09` (`>= 20/21`) и едином реестре `E01–E12` через `backend/scripts/run_evals.py`.
