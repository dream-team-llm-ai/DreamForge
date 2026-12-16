# Контракт: сервер ↔ ИИ-тренер

> [!NOTE]
> Редактор: `backend`; согласует: `ai` (`@salkaroo`). Канон взаимодействия `AgentRunner` с провайдерами (`mock`, `GigaChat-2-Pro`, усл. `Cloud.ru`), 10 режимов PDLC, 3 стилей работы тренера, 5 read-tools (`0 PII`), JSON-конверта, HITL и eval-реестра `E01–E12`. Базовый ADR: [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md).

## 1. Провайдеры и подключение к модели

Настройки провайдеров хранятся строго в `.env` на backend:

1. **`gigachat` (прямой REST `https://api.giga.chat/v1`, без `LangChain` и `gigachat` SDK — продакшн/основной контур):**
   - OAuth 2.0: `POST https://ngw.devices.sberbank.ru:9443/api/v2/oauth` (`scope=GIGACHAT_API_PERS`, `expires_at` нормализуется из мс, refresh за 90 с под `asyncio.Lock` и при `401` без траты лимита шагов, но внутри общего дедлайна).
   - Целевая модель: `GigaChat-2-Pro` (однопоточный лимит учётных данных PERS — глобальный `asyncio.Semaphore(1)` захватывается **на каждый вызов модели**, БД/валидация выполняются вне семафора; после `asyncio.CancelledError` выдерживается `GIGACHAT_CANCEL_COOLDOWN_SEC = 2.0`).
   - TLS и устойчивость: `ssl.create_default_context(cafile=...)` с сертификатами Минцифры (`verify=False` запрещён в `prod`); `httpx.AsyncClient` с `retries=0` в транспорте + 1 ограниченный транзиентный retry в `GigaChatProvider` (`1.5 с` при `remaining > 12 с` на `502/503/504` и `ConnectError`/`ReadError`/`RemoteProtocolError`; `400/422/429` не ретраятся).
   - Tool calling: нативный гибридный цикл — Шаг 1 (`function_call="auto"`, неизменный `messages[0]` для кэша `X-Session-ID`), Шаг 2 (`functions_state_id` внутри одного хода, `role="function"` в nonce-обёртке, `function_call="none"`), при ошибке — шаги ремонта.
2. **`openai_compat` (Cloud.ru — условный План B):** `https://foundation-models.api.cloud.ru/v1`, настраиваемый `Semaphore`; переключение допускается только после полной регрессии tool calling, строгого JSON, цитат и нагрузки.
3. **`mock`:** детерминированный сценарный адаптер для локальной разработки, `pytest`, `run_evals.py` и `run_quality_passport.py`.

## 2. Промпты (SSOT) и входной контекст на ход

- **SSOT промптов v2.1:** [backend/data/prompts/](../backend/data/prompts/) (загружаются `app/llm/prompts.py`). `messages[0]` (`system-v2.1.txt`) строго неизменен для кэша `X-Session-ID`; динамические инструкции, стиль и данные передаются вне `messages[0]` внутри nonce-разделителей `<<<UNTRUSTED_DATA_<nonce> ...>>>`.
- **Общие диалоги проекта:** видны всем участникам `project_members` (`author_user_id` у каждого сообщения); «Новый диалог» создаётся лениво через `POST /projects/{id}/dialogs/first-message` (`BEGIN IMMEDIATE`); контекст принадлежит ходу (`mode`, `style`, `active_field?`, `target_id?`, `material_ids?`), завершённые сообщения в истории помечаются `[mode=...]`.
- **Стили тренера (`style`):** `"autonomous" | "coach" | "consultant"` (дефолт `"coach"`, сохраняется в `WorkspaceState.trainer_style`). `consultant` детерминированно обнуляет `draft = null`; `autonomous` сразу собирает черновик (пропускает 4-ступенчатую лестницу `SMARTER`, поддерживает полную сборку `Canvas` и `Story Map`).
- **Контекст хода:** `project`, `current_artifact`/`target_state` (`version`), `related_artifacts_summary`, лёгкий каталог `available_materials` (`code`, `title`, `kind`, `status`, `chars` — **без полных текстов**), до `12` сообщений `history` и `user_message` (`<= 4000` символов, входной бюджет `MAX_INPUT_BUDGET_CHARS = 48_000`).
- **5 read-tools (`0 PII`, nonce-обёртка):** `get_materials(source_ids, max_chars_per_source)` (с фиксацией точного текстового среза `slice`), `get_artifact(stage)`, `get_project_overview()`, `list_backlog()`, `get_sprint(sprint_id?)`.

## 3. Единый JSON-конверт и правила валидации

Модель возвращает ровно один JSON-объект вида:

```json
{
  "mode": "smarter",
  "reply": "Предлагаю два показателя: точность и скорость обработки.",
  "questions": ["На скольких тестовых выписках проверите точность до защиты?"],
  "quick_replies": ["Уточнить значения", "Перейти к критерию A"],
  "cited_source_ids": [],
  "evidence_quotes": [],
  "draft": {
    "artifact_type": "smarter",
    "target_kind": "artifact",
    "target_id": null,
    "scope": "field",
    "target_field": "measurable",
    "target_label": "M — Измеримость",
    "summary": "Два измеримых показателя качества MVP",
    "patch": { "measurable": "Точность >= 90%, обработка <= 1 мин." }
  }
}
```

- **Инварианты ответа:** `mode` совпадает с запросом (`general` всегда `draft: null`); `questions <= 3`, `quick_replies <= 3`; внешние невалидированные поля/URL/утечки `turn_nonce` или `functions_state_id` блокируются Output Guard (`422 LLM_REFUSED` / `502 OUTPUT_SECURITY_VIOLATION`), включая битые/trailing/многоблочные ответы в `parser.py`.
- **Цитаты и источники (`slice`):** каждый `cited_source_id` обязан быть прочитан в этом ходе (`400 SOURCE_NOT_IN_PROJECT` иначе); `evidence_quotes[].quote` проверяется строго как подстрока фактически переданного модели текстового среза (Unicode NFC + нормализация пробелов/переносов, **без** нечёткого матчинга и `ё↔е`).
- **Парсер и мягкое лечение (`parser.py`):** извлекает единый корневой JSON, убирает висячие запятые вне строк, дозакрывает `1–2` пропущенных `}` на EOF и перед запятой при сбое `Expecting property name` (`_decode_with_healing`), а для `research_analysis` узко нормализует `hypothesis_verdicts[].evidence` (`[]` → `""`, `list`/`dict`) и `next_actions` из простого `dict` без ослабления схемы и slice-проверок.
- **Multi-target HITL (`POST /drafts/{id}/apply`):**
  - `artifact`: `base_revisions_json = {"artifact": N}`; diff-гард сохранности соседних элементов в списках; канон `story_map` = `roles -> goals -> tasks`; `scope="full"` задаёт `target_field/target_label = null` (исключения: `canvas` с `target_label="Lean Canvas (все 9 блоков)"`, `story_map` с `target_label="User Story Map"`).
  - `backlog`: `scope="full"`, `operation="upsert_items"`, `base_revisions_json = {"backlog_version": V, "items": {id: ver}}`, предупреждения о дублях `title`, `executor: "human"|"agent"`.
  - `sprint`: `base_revisions_json = {"sprint": V, "backlog_version": B}`, проверка ёмкости `SPRINT_CAPACITY_EXCEEDED`.
  - `team_review`: `base_revisions_json = {"team_review": V}` (`daily | demo | retro`, улучшения с `status`/`outcome_note`/`verified_in_review_id`).
  - Конфликты версий на любом типе черновика возвращают унифицированный `409 DRAFT_STALE` (`details: {base_revisions, current_revisions}`) в транзакции `BEGIN IMMEDIATE` с повторной проверкой `project_members`.
- **Наблюдаемость:** `agent_runs` и безопасные `agent_steps` (`label_ru`, `tool_name`, `source_codes`, `duration_ms`, `status`, `draft_id`) в `messages.meta_json`.

## 4. 10 режимов тренера (`mode`)

| Режим | Назначение |
|---|---|
| `general` | Стартовый чат: идея, PDLC, ответы по методикам (`draft: null`) |
| `ikr` | 3 уровня ИКР + воронка ИКР (Figma `1:708`) |
| `research_plan` | 6 секций плана исследования (`confirmed_ikr` передаётся с сервера; Figma `92:212`) |
| `research_analysis` | Материалы (`Mxx`/`Rxx`) + синтез выводов, вердиктов гипотез и следующих шагов |
| `smarter` | 7 критериев `S, M, A, R, T, E, R` + `final_statement` (Figma `124:2`) |
| `canvas` | 9 блоков Lean Canvas как списки `{id, text}` (Figma `92:422`) |
| `story_map` | User Story Map: `roles -> goals -> tasks` (Figma `92:632`) |
| `backlog` | Бэклог: задачи `human|agent`, `AgentBrief`, `upsert_items` (Figma `92:842`) |
| `sprint` | Спринты: цели, доступность команды, `sprint_items`, план с ИИ-агентами, DoD (Figma `92:1052`) |
| `team_review` | Daily, Demo, Retro: прогресс, блокеры, обратная связь, шаги улучшения |

## 5. Таймауты, лимиты и eval-контур

- **Таймауты и бюджет:** `LLM_TURN_DEADLINE_S = 60`, `LLM_MAX_TOKENS = 2200`, `MAX_MODEL_REQUESTS = 4`, `MAX_JSON_REPAIR_ATTEMPTS = 2` (`MIN_NEXT_CALL_REMAINING_S = 20.0` для tool-вызова, `MIN_REPAIR_REMAINING_S = 10.0` для ремонта; в ремонте выводятся `loc (err_type)` и подсказки `string_type`/`extra_forbidden`; при нехватке бюджета в первую очередь сжимаются длинные прошлые ответы ассистента до усечения срезов цитат). Клиент `frontend` ждёт `>= 75 с`, Caddy `>= 90 с`.
- **Защита от гонок:** ключ идемпотентности `(dialog_id, author_user_id, client_message_id)` (`409 CLIENT_MESSAGE_ID_CONFLICT`); не более `1 running` на `dialog_id` (`409 GENERATION_IN_PROGRESS` → polling 2 с; конкурирующий ход → `429 LLM_BUSY` с `Retry-After`).
- **Оценка качества:** [backend/scripts/run_evals.py](../backend/scripts/run_evals.py) (`E01–E12`: все 10 режимов, переключение контекста и конкурентность команды 5–7 чел.), [backend/scripts/run_quality_passport.py](../backend/scripts/run_quality_passport.py) (паспорт качества 3×3 → [trainer-quality-passport.md](../docs/product/trainer-quality-passport.md)) и рубрики [ai/rubrics-r1-r5.md](../ai/rubrics-r1-r5.md). Post-MVP: SSE, `PostgreSQL + pgvector`, `FTS5`/`search_materials`, `project_memory`.
