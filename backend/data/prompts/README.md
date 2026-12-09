# Промпты ИИ-тренера (`backend/data/prompts/` — единый SSOT)

> [!NOTE]
> Единый канонический каталог промптов v2.1 (все **10 режимов** MVP) и кейсов `T01–T09` (`json-first-v2.json`) для `backend/app/llm/prompts.py`. Редактируется напрямую ролями `ai` (`dev/docs`, **только `.txt/.json/.md`**) и `backend` (`dev/backend`).

## Состав (`v2.1`, Волны 1–2)

- `system-v2.1.txt` — системный промпт в кэшируемом `messages[0]` (`X-Session-ID`, без `nonce`): стиль `teach`, каталог `available_materials`, `5` read-инструментов (`get_materials`, `get_artifact`, `get_project_overview()`, `list_backlog()`, `get_sprint()`), `0 PII`, правила `target_kind`/`target_id` и конверт `AIEnvelope` для всех **10** режимов.
- `general-v2.txt`, `ikr-v2.txt`, `research_plan-v2.txt`, `research_analysis-v2.txt`, `smarter-v2.txt`, `canvas-v2.txt`, `story_map-v2.txt`, `backlog-v2.txt`, `sprint-v2.txt`, `team_review-v2.txt` — режимные инструкции v2 для всех 10 режимов PDLC.
- `json-first-v2.json` — синтетические кейсы `T01–T09`.

## Проверка изменений
- `.\scripts\check-scope.ps1` (в `dev/docs` разрешены только `.txt/.json/.md`).
- `.\backend\.venv\Scripts\pytest.exe backend\tests\test_parser.py -q` и `.\backend\.venv\Scripts\python.exe backend\scripts\run_evals.py --provider mock --cases E01,E02,E03,E04,E05,E06,E07,E08,E11,E12`.
