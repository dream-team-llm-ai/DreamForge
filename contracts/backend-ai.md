# Контракт: сервер ↔ ИИ-тренер

> [!NOTE]
> Редактор: `backend`; Согласует: `ai` (`@salkaroo`). Статус: **согласован `backend` и `ai` (`@salkaroo`) 05.12.2026 и обновлён под полный объём защиты MVP `19.12.2026`** (**все 10 требований со слайда УрФУ**, **все 17 экранов Figma `0:1` «К разработке»** и **все 6 разделов Figma `320:2` → `320:3` «Функциональная спецификация»**, включая команды из `5–7` человек): `AgentRunner` поверх `httpx 0.29.0`, ленивый каталог `available_materials`, 5 read-tools + `validate_draft`, slice-проверка цитат, `max_model_requests=4` (`MAX_JSON_REPAIR_ATTEMPTS=2`), единый дедлайн `60 с`, `agent_runs` + `agent_steps` в `messages.meta_json` с Redaction, стили работы агента (`autonomous | coach | consultant`, дефолт `coach`) и единый реестр `E01–E12`. Базовый документ: [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md).

## Провайдеры и подключение к модели

Настройки провайдеров хранятся строго в `.env` на backend (никогда не попадают на frontend и в Git). На **Stage 1** (`main`) работает `mock`-провайдер; в **Волне 1 (`6–9.12`)** подключается **`gigachat` (прямой Sber PERS)**, а `openai_compat` (Cloud.ru) остаётся **условным Планом B с решением на гейте `9.12`**:

1. **`gigachat` (прямой REST `https://api.giga.chat/v1`, без `LangChain` и `gigachat` SDK — базовый контур Волны 1):**
   - OAuth 2.0: `POST https://ngw.devices.sberbank.ru:9443/api/v2/oauth` (`Authorization: Basic <GIGACHAT_AUTH_KEY>`, `RqUID`, `scope=GIGACHAT_API_PERS`, 10 req/s, токен 30 мин; в `PERS-spike` подтверждено: `200 OK`, `356 мс`, `expires_at` = 13 цифр в **миллисекундах**, обновление за 90 с под `asyncio.Lock` + штатный `401` refresh без траты лимита 3 шагов, **но с вхождением в общий дедлайн `60 с`**).
   - Хост и модели: только `https://api.giga.chat/v1` отдаёт линейку `GigaChat-3-*` (`GigaChat-2`, `GigaChat-2-Pro`, `GigaChat-2-Max`, `GigaChat-3-Lightning`, `GigaChat-3-Pro`, `GigaChat-3-Ultra`). По кабинету Freemium (до 06.09.2027) доступно ~365 млн токенов (`Ultra` 50M, `Max` ~25M, `Pro` ~40M, `Lite` ~250M), но строго **1 одновременный поток на учётные данные**. Перед выбором модели до `9.12` замеряются `GigaChat-2-Pro` (baseline) и один кандидат (`GigaChat-3-Ultra` или `GigaChat-2-Max`).
   - TLS: `ssl.create_default_context(cafile=...)` с цепочкой Минцифры (`Root` + `Sub CA`); `verify=False` запрещён при `LLM_ENV=prod`.
   - Конкурентность, гранулярность и команды `5–7` человек: `httpx.AsyncClient(0.29.0)` с `retries=0` в транспорте + 1 ограниченный транзиентный retry в `GigaChatProvider` (backoff `1.5 с` строго при `remaining > 12 с` на HTTP `502/503/504` и `ConnectError`/`ReadError`/`RemoteProtocolError`; `400/422/429` никогда не ретраятся, для `401` сохранён single-flight refresh); глобальный `asyncio.Semaphore(1)` захватывается **на каждый отдельный модельный вызов** (при каждом захвате заново проверяется остаток единого `60 с` дедлайна хода; чтения/записи БД и `validate_draft` выполняются строго **вне** семафора); после `asyncio.CancelledError` выдерживается **`GIGACHAT_CANCEL_COOLDOWN_SEC = 2.0`** (по замерам `429` на `0.51 с` → `200` на `2.02 с`). Поскольку 3 пилотные команды по `5–7` человек дают `15–21` учётных записей приложения, План A использует разнесённые слоты пилота (и очередь ИИ-ходов внутри команды, пока остальные редактируют артефакты) + отложенные на этап перед пилотом нагрузочные VPS-прогоны на `3` (smoke), `7` (1 команда) и `15–21` (телеметрия перегрузки) аккаунтах.
   - Протокол Tool Calling (**подтверждён в `PERS-spike`**): нативный **гибридный протокол** поверх `https://api.giga.chat/v1/chat/completions` (`messages[0]` строго неизменный `system`, `X-Session-ID` даёт до 94.5% кэша `precached_prompt_tokens`): Шаг 1 (`function_call="auto"`, плоский массив `functions`, `arguments` приходит как `dict`), Шаг 2 (`functions_state_id`, `role="function"` с JSON-объектом в строке и nonce-обёрткой, `function_call="none"` с тем же массивом `functions`, поддерживается `response_format: json_schema` `strict=true` под флагом `200 OK`), Шаг 3 резервный repair. Запасной fallback — JSON-роутер без смены ядра.
2. **`openai_compat` (Cloud.ru Evolution Foundation Models — условный План B на гейте `9.12`):**
   - `https://foundation-models.api.cloud.ru/v1` (`ai-sage/GigaChat3-10B-A1.8B`, `ai-sage/GigaChat3.5-432B-A28B`, `deepseek-ai/DeepSeek-V4-Flash`), лимит `Semaphore(16)` (настраиваемый предел DreamForge, согласуемый с **подтверждёнными лимитами конкретного ключа и модели Cloud.ru**).
   - Переключение на План B допускается на гейте `9.12`, если нагрузочный замер `7` / `15–21` аккаунтов покажет блокирующую очередь однопоточного PERS, и **только после** полной регрессии адаптера (tool calling, строгий JSON, slice-проверка цитат, HITL, таймаут/отмена и живой прогон под нагрузкой).
3. **`mock` (Stage 1 `main`, CI/автотесты `pytest` и обозначенный резервный локальный стенд):**
   - Сценарный адаптер (подставляет `project_title`, поддерживает сценарии всех 10 режимов, `validate_draft`, сохранение, `apply` и `agent_steps`).

## Входной контекст на ход агента

- **Единый источник промптов (SSOT):** канон промптов v2.1 ведётся и редактируется напрямую в [`backend/data/prompts/`](../backend/data/prompts/) (права открыты для `ai` на `dev/ai` `.txt/.json/.md` и `backend` на `dev/backend`, загружается `app/llm/prompts.py`).
- **Системное сообщение (у GigaChat — строго `messages[0]` и неизменное для кэша):** инструкция базового педагогического стиля `teach` (1 логический шаг за ход, починка пробела до движения дальше, без мета-болтовни про методику), правила вызова инструментов, JSON-схема ответа и правило изоляции данных внутри per-turn nonce-разделителей `<<<UNTRUSTED_DATA_<nonce> ...>>>`. Динамические инструкции шага и смены инструмента передаются **вне** `messages[0]`, чтобы не сбрасывать кэш `X-Session-ID`.
- **Общие диалоги проекта, `first-message` и смена контекста по `320:3` (§04–05):**
  - диалоги принадлежат проекту и видны всем участникам (`project_members`, авторство `author_user_id` каждого сообщения отображается в UI); список диалогов сортируется по `last_activity_at DESC, id DESC`;
  - «Новый диалог» создаётся только при приёме первого сообщения через `POST /projects/{id}/dialogs/first-message` (атомарное создание диалога с клиентским UUID + первого сообщения в одной транзакции `BEGIN IMMEDIATE`; прежние `POST /dialogs` и `GET /modules/{module}/dialog` сохранены для обратной совместимости);
  - **контекст принадлежит ходу:** запрос содержит `mode`, `active_field?`, `target_id?` (идентификатор целевого спринта или встречи `team_review`) и `material_ids?`. При переключении вкладок инструментов переписка сохраняется в том же диалоге, в `history` завершённые пары помечаются своим `mode`, а `functions_state_id` действует строго внутри одного хода.
- **Контекст пользователя (ленивая загрузка без инжекта полных текстов):**
  - `mode`: один из **10 активных режимов к 19.12** (`general`, `ikr`, `research_plan`, `research_analysis`, `smarter`, `canvas`, `story_map`, `backlog`, `sprint`, `team_review`);
  - `style`: опциональный стиль работы тренера (`"autonomous" | "coach" | "consultant"`, дефолт `"coach"`, сохраняется в `WorkspaceState.trainer_style`, передаётся вне `messages[0]`: `consultant` детерминированно обнуляет `draft = null`, `autonomous` сразу формирует полный черновик без 4-ступенчатой лестницы `SMARTER`);
  - `active_field`: открытое в UI поле/раздел (опционально);
  - `target_id`: ID целевого `sprint` или `team_review` (опционально для соответствующих режимов);
  - `project`: `id`, `title`, `description`, `onboarding` (`idea_summary`, `needs_idea_help`, `team_info`, `experience_level`), `members_count`;
  - `current_artifact` / `target_state`: текущее состояние активного артефакта/сущности и её ревизия (`version` / `backlog_version`);
  - `related_artifacts_summary`: краткие выжимки заполненных этапов проекта (подгружаются детально инструментами по мере необходимости);
  - `available_materials`: **лёгкий каталог** доступных материалов (`{"code": "M01", "title": "...", "kind": "note|interview", "status": "planned|conducted", "chars": 2410}`) **без полных текстов** — фрагменты загружаются агентом через `get_materials(source_ids, max_chars_per_source)`. Полнотекстовый `search_materials` (FTS5/pgvector) и `project_memory` остаются в Post-MVP после 19.12;
  - `history`: последние до `12` завершённых сообщений диалога с метками `mode` и `author_user_id`;
  - `user_message`: текущее сообщение пользователя (до `4000` символов).
- **Инструменты агента к защите 19.12 (`max_model_requests = 4`, все выходы данных в nonce-обёртках):**
  - `get_materials(source_ids, max_chars_per_source)` — чтение фрагментов материалов по коду с фиксацией точного среза (`slice`);
  - `get_artifact(stage)` — чтение JSON-артефакта (`ikr | research_plan | research_analysis | smarter | canvas | story_map`);
  - `get_project_overview()` — сводка прогресса проекта и состава команды;
  - `list_backlog()` — актуальный список задач `backlog_items` с ID, приоритетами, статусами, оценками и `executor`;
  - `get_sprint(sprint_id?)` — активный или указанный спринт, привязанные задачи, ёмкость команды и последние записи `team_reviews`.

## Единый JSON-ответ модели

В **Stage 1** (`mock`) используется протокол **JSON-first** (1 вызов провайдера с догрузкой материалов); в **Волне 1–2 (`6–11.12`)** реализован живой цикл `AgentRunner` (до **`max_model_requests = 4`** вызовов модели на ход и до **`MAX_JSON_REPAIR_ATTEMPTS = 2`** попыток ремонта). Потоковый SSE (`AgentStreamEvent`) вынесен в **Post-MVP (после 19.12)**:

```json
{
  "mode": "smarter",
  "reply": "Предлагаю два показателя: точность определения подписок и скорость обработки выписки.",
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
    "patch": {
      "measurable": "Точность определения подписок >= 90%, обработка выписки <= 1 мин."
    }
  }
}
```

Правила валидации и разграничение слоёв (модельный JSON vs HTTP DTO vs серверные метаданные):
- `mode` в ответе модели обязан совпадать с запрошенным на текущем ходу режимом (`general | ikr | research_plan | research_analysis | smarter | canvas | story_map | backlog | sprint | team_review`); это не педагогический стиль (`teach`);
- при `mode == "general"` поле `draft` **всегда `null`**;
- `questions` <= `3` шт., `quick_replies` <= `3` шт.;
- **типизированный multi-target HITL (`target_kind`, `target_id`, `base_revisions_json`):**
  - для артефактов (`target_kind="artifact"`, по умолчанию для совместимости Stage 1): `base_revisions_json = {"artifact": N}`; `scope="field"` разрешён для любого top-level ключа (для списков и блоков `canvas` / `story_map` модель возвращает **обновлённый список целиком**, а `validate_draft` применяет **diff-гард сохранности соседних элементов**; для `story_map` канон `92:632` = `roles -> goals -> tasks{title, short_description, description, expected_result}`, черновой `294:684` исключён); при `scope="full"` поля `target_field` и `target_label` задаются как `null` (исключение — `canvas` `scope="full"`, где допускается `target_label="Lean Canvas (все 9 блоков)"` для полной сборки всех 9 блоков);
  - для `backlog` (`target_kind="backlog"`): используется `scope="full"` с `operation="upsert_items"`, обновление строго по существующему `id` задачи + проверка ревизии (`base_revisions_json = {"backlog_version": V, "items": {id: item_ver}}`), при `id: null` создаётся новая задача (при совпадении `title` сервер/агент выдаёт предупреждение о дубле вместо молчаливой перезаписи), поддерживаются `executor: "human" | "agent"` и `executor_reason`;
  - для `sprint` (`target_kind="sprint"`, `target_id = sprint_id?`): `base_revisions_json = {"sprint": V, "backlog_version": B}`, модель передаёт только существующие ID из `backlog_item_ids` и `implementation_plan` (вкл. задачи для ИИ-агентов); сервер детерминированно проверяет сумму оценок против ёмкости и ревизии при `apply` (`SPRINT_CAPACITY_EXCEEDED`);
  - для `team_review` (`target_kind="team_review"`, `target_id = review_id?`): `base_revisions_json = {"team_review": V}`, структурированный итог `daily | demo | retro`, блокеры/обратная связь и следующие шаги с ответственным и сроком;
  - при подтверждении `POST /drafts/{id}/apply` сервер проверяет права членства (`project_members`), ревизии в `base_revisions_json` и применяет пакет через типизированный обработчик в одной транзакции `BEGIN IMMEDIATE` (прежнее поведение вызова без тела / `{}` и формат ответа Stage 1 полностью сохраняются);
- **цитаты и источники (`cited_source_ids`, `evidence_quotes`):** для советов без опоры на материалы возвращается `[]`; каждый `source_id` обязан принадлежать материалу, **фактически прочитанному в этом ходе** (`SOURCE_NOT_IN_PROJECT`). На **Волне 1–2** действует программная проверка непустого `evidence_quotes[].quote` строго по **точному текстовому снимку (slice)**, фактически переданному модели в этом ходе (нормализация `Unicode NFC`, переводов строк и пробелов; **без** приравнивания `ё`↔`е`, **без** отбрасывания пунктуации и **без** нечёткого матчинга). При провале проверки цитаты черновик не сохраняется как применимый;
- **наблюдаемость (`agent_runs`, `agent_steps`, Redaction):** безопасные шаги `agent_steps` сохраняются в `messages.meta_json` и отдаются в `assistant_message` вместе с `agent_runs` и структурированным логом задержек/ошибок (отдельные таблицы трассировки — в Post-MVP). Redaction пропускает только `label_ru`, `tool_name`, `source_codes`, `duration_ms`, `status`, `draft_id`.

## Режимы тренера (`mode`) и этапы к 19.12

| Режим | Этап | Назначение |
|---|---|---|
| `general` | **Stage 1 (`mock`, готово) → Волна 1 (PERS)** | Стартовый чат: идея, маршрут PDLC, ответы по методикам (`draft: null`) |
| `ikr` | **Stage 1 (`mock`, готово) → Волна 1 (PERS)** | 3 уровня ИКР + воронка ИКР (требование 1, Figma `1:708`) |
| `research_plan` | **Stage 1 (`mock`, готово) → Волна 1 (PERS)** | 6 разделов плана исследования (требование 2, Figma `92:212`; `hypotheses` — необязательный раздел для статуса `done`, `methods` и `status` опциональны) |
| `smarter` | **Stage 1 (`mock`, готово) → Волна 1 (PERS)** | 7 критериев (`S, M, A, R, T, E, R`; `final_statement` опционально; требование 3, Figma `124:2`) |
| `canvas` | **Волна 2 (до `13.12`)** | 9 блоков Lean Canvas как списки `{id, text}` без `open_questions` (требование 4, Figma `92:422`) |
| `research_analysis` | **Волна 2 (до `13.12`)** | Организация/проведение исследований (`materials`) + синтез выводов, вердиктов гипотез и следующих шагов (требование 5) |
| `story_map` | **Волна 2 (до `13.12`)** | User Story Map: `roles -> goals -> tasks` с детальной панелью по канону Figma `92:632` (требование 6; `294:684` исключён) |
| `backlog` | **Волна 2 (до `13.12`)** | Бэклог продукта: CRUD, поиск/фильтры, перестановка, `executor: human\|agent`, `AgentBrief`, AI `upsert_items` (требование 7, Figma `92:842`) |
| `sprint` | **Волна 2 (до `13.12`)** | Спринты: цели, сроки, численная доступность команды, `sprint_items`, план с ИИ-агентами, DoD, старт/ёмкость (требование 8, Figma `92:1052`) |
| `team_review` | **Волна 2 (до `13.12`)** | Проведение Daily, Demo и Retro: прогресс, блокеры, обратная связь, шаги улучшения команды (требование 9) |

*(Включая требование 10 — **команды `5–7` человек** (`project_members`), реализуемое в Волне 1 (`6–9.12`) с миграцией Alembic. Подробные JSON-схемы `draft.patch` по всем 17 фреймам Figma `0:1` и спецификация 6 разделов `320:3` зафиксированы в [backend/docs/ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md) и [backend/docs/backend-architecture-and-plan.md](../backend/docs/backend-architecture-and-plan.md), единый канон промптов v2.1 ведётся напрямую в [backend/data/prompts/](../backend/data/prompts/).)*

## Ошибки, таймауты и лимиты

- **Единый дедлайн хода (`LLM_TURN_DEADLINE_S=60`) и бюджет шагов (`max_model_requests = 4`, `MAX_JSON_REPAIR_ATTEMPTS = 2`):** ограничивает всё время выполнения хода (включая OAuth `:9443`, `401` refresh, ожидание очереди `Semaphore(1)` на каждый вызов, до 4 логических вызовов модели: до `1` tool-шага + синтез + до `2` попыток ремонта; tool-шаг требует остатка `>= 20` с (`MIN_NEXT_CALL_REMAINING_S`), чистый repair-шаг — `>= 10` с (`MIN_REPAIR_REMAINING_S`)). Клиентский таймаут React + Vite **`>= 75` с**, прокси Caddy **`>= 90` с**. `401` refresh под `asyncio.Lock` и до `1` ограниченного транзиентного retry (`1.5 с` при `remaining > 12 с`) логируются отдельно, **не расходуют** логический лимит шагов, **но входят в дедлайн `60 с`**. При `finish_reason="error"` на шаге синтеза `none` также используется оставшаяся repair-попытка; при `finish_reason="length"` запрашивается короткий JSON целиком; при `blacklist` сразу возвращается `LLM_REFUSED`.
- **Защита от дублей, гонок 5–7 участников и сбоев:**
  - ключ идемпотентности при совместной работе 5–7 участников переносится на **`(dialog_id, author_user_id, client_message_id)`** (с согласованным обновлением таблиц `messages` и `agent_runs` в Alembic); тот же ключ с другим payload → `409 CLIENT_MESSAGE_ID_CONFLICT`;
  - частичный уникальный индекс ограничивает **максимум `1` активный ход `running` на `dialog_id`**: повтор собственного активного хода (после F5) → `409 GENERATION_IN_PROGRESS` (React поллит `GET /dialogs/{id}` каждые `2` с по `TurnOut.run_status`), а новый конкурирующий ход этого же пользователя или другого участника проекта в занятом диалоге → `429 LLM_BUSY` с заголовком `Retry-After` (без polling);
  - право доступа `project_members` повторно проверяется перед сохранением ответа модели и внутри транзакции `apply_draft` (`404 NOT_FOUND` при удалении участника во время генерации);
  - `base_revisions_json` снимается строго **при сборке контекста**, а захват `pending → applying` и запись новой версии/сущности (вкл. опциональный `rationale` при передаче тела в Волне 2; повтор `apply` не перезаписывает первую версию) выполняются в **одной транзакции (`BEGIN IMMEDIATE`)** (`409 DRAFT_STALE` при конфликте).
- **Конкурентность, контекст и единый eval-реестр `E01–E12`:**
  - per-user `asyncio.Lock` + на уровне `dialog_id` (`<= 1 running`) + глобальный `asyncio.Semaphore(1)` для `gigachat` (`<= min(10 с, остаток)` на каждый вызов модели → `429 LLM_BUSY` с `Retry-After`; Cloud.ru План B допускает повышение слотов только после гейта `9.12`); после `asyncio.CancelledError` выдерживается `GIGACHAT_CANCEL_COOLDOWN_SEC = 2.0`;
  - вход `<= 4000` символов (бюджет контекста `MAX_INPUT_BUDGET_CHARS = 48_000`), история `<= 12` сообщений, промпт `<= 8k` токенов, `LLM_MAX_TOKENS = 2200`;
  - единый согласованный реестр **`E01–E12`** (подробнее в [ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md) §§2.7 и 6) покрывает **все 10 режимов** (`general`, `ikr`, `research_plan`, `research_analysis`, `smarter`, `canvas`, `story_map`, `backlog`, `sprint`, `team_review`), переключение контекста внутри одного диалога (`320:3` §04–05), `pytest`-проверки (`E09`, `E10`) и конкурентную работу команды 5–7 человек (`E12`); за пределы `19.12` (Post-MVP) вынесены только `search_materials` (FTS5/pgvector) и `project_memory` (память отклонённых черновиков). В PR и приёмке фиксируется фактический наблюдаемый счёт (например `3/3` или `>= 9/10` на 10 прогонах без экстраполяции).
