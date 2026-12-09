# Рабочая копия промптов v2 / v2.1 и тестов JSON-first для backend

> [!NOTE]
> Рабочая копия пакета промптов (`system-v2.1.txt` + режимные инструкции `v2` для всех **10** режимов MVP) и синтетических тест-кейсов `T01–T09` (`json-first-v2.json`) для `backend/app/llm/prompts.py`.

## Состав и изменения (`v2.1`, Волны 1–2)

- `system-v2.1.txt` — канонический системный промпт для кэшируемого `messages[0]` (`X-Session-ID`, без per-turn `nonce`): стиль `teach`, каталог `available_materials`, 5 read-инструментов (`get_materials`, `get_artifact`, `get_project_overview()`, `list_backlog()`, `get_sprint()`), строгий запрет PII (`0 PII`), правила `target_kind`/`target_id` и строгий JSON-конверт `AIEnvelope` для всех **10** режимов (`general` + 6 артефактов + `backlog`, `sprint`, `team_review`).
- `research_plan-v2.txt` — Figma `92:212` (`goals`, `research_questions`, `hypotheses`, `target_audience` строкой, `action_plan`, `expected_results`).
- `research_analysis-v2.txt` — синтез исследования (`summary`, `findings`, `hypothesis_verdicts`, `next_actions`, дословные NFC-цитаты).
- `smarter-v2.txt` — цель SMARTER (Figma `124:2`, `final_statement` опционально).
- `canvas-v2.txt` — Lean Canvas (Figma `92:422`, 9 блоков `[{id, text}]`, без `open_questions`).
- `story_map-v2.txt` — User Story Map (Figma `92:632`, `roles[] -> goals[] -> tasks[]` со стабильными `id`).
- `backlog-v2.txt` — бэклог продукта (Figma `92:842`, `operation="upsert_items"`, 0 PII `assignee_user_id: null`, без перезаписи по названию).
- `sprint-v2.txt` — планирование спринта (Figma `92:1052`, `hours`/`sp`, `members: []`, `<= capacity_limit`).
- `team_review-v2.txt` — встречи команды (`daily`/`demo`/`retro`, `owner_user_id: null`).

## Синхронизация

- Канонический источник промптов команды ведёт AI-инженер (`@salkaroo`) в `ai/prompts/` на ветке `dev/docs`.
- Проверка на едином реестре `E01–E08, E11–E12` запускается через `backend/scripts/run_evals.py`.
