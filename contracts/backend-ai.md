# Контракт: сервер ↔ ИИ-тренер

> [!NOTE]
> Редактор: `backend`; Согласует: `ai` (`@salkaroo`). Статус: **согласован `backend` и `ai` (`@salkaroo`) 05.12.2026 и подтверждён живым 6-пробным `PERS-spike` (`Python 3.14.7` + `httpx 0.29.0`)** под агентный runtime (`AgentRunner`, ленивый каталог `available_materials`, `get_materials` / `search_materials` / `get_artifact`, локальный `validate_draft`, `max_model_requests=3`, единый дедлайн `60 с`, `agent_steps` с Redaction) и React + TypeScript + Vite SPA ([ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md)).

## Провайдеры и подключение к модели

Настройки провайдеров хранятся строго в `.env` на backend (никогда не попадают на frontend и в Git). На **Stage 1 (`mock`-база к Экватору)** активен только `mock`-провайдер (`LLM_PROVIDER=gigachat` отклоняется на старте); в **Sprint 1** подключается живой **`gigachat` (прямой Sber PERS)**, а `openai_compat` (Cloud.ru) подключается заменой одного адаптера `LLMProvider` к Финалу:

1. **`gigachat` (прямой REST `https://api.giga.chat/v1`, без `LangChain` и `gigachat` SDK):**
   - OAuth 2.0: `POST https://ngw.devices.sberbank.ru:9443/api/v2/oauth` (`Authorization: Basic <GIGACHAT_AUTH_KEY>`, `RqUID`, `scope=GIGACHAT_API_PERS`, 10 req/s, токен 30 мин; в `PERS-spike` подтверждено: `200 OK`, `356 мс`, `expires_at` = 13 цифр в **миллисекундах**, обновление за 90 с под `asyncio.Lock` + штатный `401` refresh без траты лимита 3 шагов, **но с вхождением в общий дедлайн `60 с`**).
   - Хост и модели (подтверждено `PERS-spike`): только `https://api.giga.chat/v1` отдаёт линейку `GigaChat-3-*` (`GigaChat-2`, `GigaChat-2-Pro`, `GigaChat-2-Max`, `GigaChat-3-Lightning`, `GigaChat-3-Pro`, `GigaChat-3-Ultra`; на legacy `gigachat.devices.sberbank.ru` моделей 3-й серии нет).
   - TLS: `ssl.create_default_context(cafile=...)` с цепочкой Минцифры (`Root` + `Sub CA`); `verify=False` запрещён при `LLM_ENV=prod`.
   - Конкурентность и отмена: `httpx.AsyncClient(0.29.0)` с `retries=0` в транспорте, глобальный `asyncio.Semaphore(1)` (1 поток на `PERS`); локальные чтения БД и `validate_draft` выполняются вне семафора; после `asyncio.CancelledError` выдерживается **`GIGACHAT_CANCEL_COOLDOWN_SEC = 2.0`** (по замерам `429` на `0.51 с` → `200` на `2.02 с`).
   - Протокол Tool Calling (**подтверждён в `PERS-spike`**): нативный **гибридный протокол** поверх `https://api.giga.chat/v1/chat/completions` (`messages[0]` строго неизменный `system`, `X-Session-ID` даёт до 94% кэша `precached_prompt_tokens`): Шаг 1 (`function_call="auto"`, плоский массив `functions`, `arguments` приходит как `dict`), Шаг 2 (`functions_state_id`, `role="function"` с JSON-объектом в строке и nonce-обёрткой, `function_call="none"` с тем же массивом `functions`, поддерживается `response_format: json_schema` `strict=true` под флагом `200 OK`), Шаг 3 резервный repair. Запасной fallback — JSON-роутер без смены ядра.
2. **`openai_compat` (Cloud.ru Evolution Foundation Models — Этап 2 / Финал):**
   - `https://foundation-models.api.cloud.ru/v1`, реальные ID каталога: внутренние `ai-sage/GigaChat3-10B-A1.8B`, `ai-sage/GigaChat3.5-432B-A28B` (262k) и внешняя `deepseek-ai/DeepSeek-V4-Flash` (1M), до **20 параллельных запросов на орг.** (`Semaphore(16)`). Обязательный A/B-eval по `E01–E10` и `R1–R5` перед переключением.
3. **`mock` (Stage 1 `main`, автотесты `pytest` и локальное демо):**
   - Сценарный адаптер (подставляет `project_title`, исполняется в Stage 1 через `services/trainer.py` + `llm/parser.py` + callback `load_materials` до подключения полного `AgentRunner` в Sprint 1; поддерживает `validate_draft`, сохранение, `apply` и `agent_steps`).

## Входной контекст на ход агента

- **Системное сообщение (у GigaChat — строго `messages[0]` и неизменное для кэша):** инструкция выбранного режима `mode`, правила вызова инструментов, JSON-схема ответа и правило изоляции данных внутри per-turn nonce-разделителей `<<<UNTRUSTED_DATA_<nonce> ...>>>`.
- **Контекст пользователя (ленивая загрузка без инжекта текстов):**
  - `mode`: текущий режим тренера;
  - `active_field`: открытое в UI поле/раздел (опционально);
  - `project`: `id`, `title`, `description`, `onboarding` (`idea_summary`, `needs_idea_help`, `team_info`, `experience_level`);
  - `current_artifact`: текущее состояние открытого артефакта и `version`;
  - `backlog_items` *(Sprint 1)*: текущие задачи бэклога (передаётся для `backlog` и `sprint`);
  - `related_artifacts_summary` *(Sprint 1)*: краткие выжимки заполненных этапов проекта;
  - `available_materials`: **лёгкий каталог** доступных материалов (`{"code": "M01", "title": "...", "kind": "note", "chars": 2410}` на Stage 1; в Sprint 1 добавляются `id`/`tags`) **без полных текстов** — тексты загружаются только по решению агента через `get_materials` / `search_materials` (живой цикл с per-turn nonce-обёртками подключается в Sprint 1);
  - `history`: последние до `12` завершённых сообщений диалога;
  - `user_message`: текущее сообщение пользователя (до `4000` символов).

## Единый JSON-ответ модели

В **Stage 1** (`mock`) используется протокол **JSON-first** (1 вызов провайдера с догрузкой материалов через `load_materials`); в **Sprint 1** подключается живой цикл `AgentRunner` (до **`max_model_requests = 3`** вызовов модели на ход), а в **Sprint 2** — потоковый SSE поверх тех же событий `AgentStreamEvent`:

```json
{
  "mode": "smarter",
  "reply": "Предлагаю два показателя: точность определения подписок и скорость обработки выписки.",
  "questions": ["На скольких тестовых выписках проверите точность до защиты?"],
  "quick_replies": ["Уточнить значения", "Перейти к критерию A"],
  "cited_source_ids": [],
  "draft": {
    "artifact_type": "smarter",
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

Правила валидации конверта на backend:
- `mode` обязан совпадать с запрошенным режимом;
- при `mode == "general"` поле `draft` **всегда `null`**;
- `questions` <= `3` шт., `quick_replies` <= `3` шт.;
- `draft.scope`: при `"field"` разрешён для любого top-level ключа артефакта/спринта (для списков модель **всегда возвращает обновлённый список целиком**, сохраняя нетронутые элементы; `validate_draft` применяет **diff-гард сохранности соседних элементов**; поэлементный патч по `target_index`/`number` не используется). При `"full"` (весь артефакт или `upsert_items`) поля `target_field` и `target_label` задаются как `null` (или опускаются). Для режима `backlog` `scope="field"` запрещён;
- `cited_source_ids` (и опциональный `evidence_quotes`): для обычных советов/уточнений без опоры на материалы возвращается `[]`; каждый указанный ID обязан существовать среди **фактически прочитанных в этом ходе материалов** (`SOURCE_NOT_IN_PROJECT`);
- **Агентный цикл, `agent_steps` и Redaction:** в **Stage 1** безопасные метаданные `agent_steps` сохраняются в `messages.meta_json` и отдаются в `assistant_message`; со **Sprint 1** подключаются полноценный цикл `AgentRunner` (до `max_model_requests = 3` шагов с read-tools `get_materials`, `search_materials`, `get_artifact`, `validate_draft`), отдельные таблицы `agent_steps` / `ai_call_logs` и строгая Redaction (только `label_ru`, `tool_name`, `source_codes`, `duration_ms`, `status`, `draft_id` — **без** nonce, текстов материалов, системных промптов и токенов).
- в режиме `backlog` *(Sprint 1)* при `operation: "upsert_items"` каждый элемент `items[]` поддерживает опциональный `id` для обновления существующей задачи проекта (без `id` — создание новой задачи с дедупликацией по `title`);
- в режиме `sprint` *(Sprint 2)* все `backlog_item_ids` обязаны принадлежать бэклогу этого проекта (перегрузку ёмкости рассчитывает backend детерминированно, модель не возвращает поле предупреждения о перегрузке).

## Режимы тренера (`mode`) и этапы

| Режим | Этап | Назначение |
|---|---|---|
| `general` | **Stage 1 (`mock`, готово)** | Стартовый чат: идея, маршрут PDLC, ответы по методикам (`draft: null`) |
| `ikr` | **Stage 1 (`mock`, готово)** | 3 уровня ИКР + воронка ИКР |
| `research_plan` | **Stage 1 (`mock`, готово)** | 6 разделов плана исследования по Figma `92:212` (поля `methods` и `status` опциональны для совместимости) |
| `smarter` | **Stage 1 (`mock`, готово)** | 7 критериев (`S, M, A, R, T, E, R`; `final_statement` опционально) |
| `backlog` / `canvas` / `story_map` | **Sprint 1 (`backlog`) · Sprint 2 (`canvas`, `story_map`)** | Формирование бэклога (с `epic`, `story_points`/`estimate_hours`), Lean Canvas (9 блоков) или USM |
| `sprint` | **Sprint 2** | Цель, сроки, доступность, привязка `backlog_item_ids`, план реализации с ИИ, DoD |
| `research_analysis`, `team_review` | **Отложено / Sprint 3** | Анализ заметок со ссылками `R01`/`R02` и встречи Daily/Demo/Retro |

*(Подробные JSON-схемы `draft.patch` по всем 17 фреймам Figma на странице «К разработке» (`1280×732`, включая «Вход» `288:2`, клиентские «ИИ-тренер — выбор инструмента» `303:2` и «Теория — ИКР» `316:26`) + 4 ранним фреймам `1440×1024` на странице «Черновик» (`294:2`) зафиксированы в [backend/docs/ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md), а тексты системных промптов v2 и тесты `T01–T09` размещены в [backend/data/prompts/](../backend/data/prompts/).)*

## Ошибки, таймауты и лимиты

- **Единый дедлайн хода (`LLM_TURN_DEADLINE_S=60`) и бюджет шагов (`max_model_requests = 3` в Sprint 1):** ограничивает всё время выполнения хода (включая OAuth `:9443`, `401` refresh, ожидание очереди `Semaphore(1)`, до 3 логических вызовов модели, локальные инструменты и repair; по замерам `PERS-spike` 2 шага на `GigaChat-2-Pro` заняли ~3.1 с). Клиентский таймаут React + Vite ставится **`>= 75` с**, прокси Caddy **`>= 90` с**.
- **Ретраи и repair *(Sprint 1 — `AgentRunner`)*:** в пределах `max_model_requests = 3` (`1` tool-call, `2` финал, `3` repair при остатке `>= 20` с) допускается `1` repair при невалидном JSON или ошибке `validate_draft`; `retries=0` в транспорте; штатное обновление OAuth `401` под `asyncio.Lock` логируется отдельно (`is_auth_call=1`), **не расходует** лимит 3 логических шагов, **но входит в общий дедлайн `60 с`**. При `finish_reason="length"` запрашивается новый короткий JSON целиком; при `finish_reason="blacklist"` сразу возвращается `LLM_REFUSED`.
- **Защита от дублей, гонок и сбоев:**
  - проверка уже готового ответа по `client_message_id` выполняется **до** очереди в LLM; тот же `client_message_id` с другим payload → `409 CLIENT_MESSAGE_ID_CONFLICT`; повтор уже записанного `client_message_id` в активном статусе `running` (например, после F5) → `409 GENERATION_IN_PROGRESS`, после чего React переходит на polling `GET /dialogs/{id}` каждые `2` с и различает `running` vs `failed` по `TurnOut.run_status`;
  - новый запрос пользователя (не принятый ранее ход, например из второй вкладки), пришедший во время активной генерации другого хода того же пользователя → `429 LLM_BUSY` с заголовком `Retry-After` (без перевода в polling несуществующего хода);
  - композитный снимок `base_revisions_json` (например `{"artifact": 2}` или `{"sprint": 1, "backlog": 4}`) снимается строго **при сборке контекста**, а захват `pending → applying` и запись результата при `POST .../drafts/{draft_id}/apply` выполняются в **одной транзакции (`BEGIN IMMEDIATE`)** (`409 DRAFT_STALE` при конфликте).
- **Конкурентность, контекст и бюджет:**
  - per-user `asyncio.Lock` → `429 LLM_BUSY` (для нового конкурирующего запроса) vs `409 GENERATION_IN_PROGRESS` (для повтора уже сохранённого `client_message_id` в `running`);
  - глобальный `Semaphore(1)` для `gigachat` *(Sprint 1)* (`Semaphore(16)` для Cloud.ru в Sprint 3) → ожидание `<= min(10 с, остаток)`, затем `429 LLM_BUSY` с `Retry-After`; после `asyncio.CancelledError` выдерживается `GIGACHAT_CANCEL_COOLDOWN_SEC = 2.0`;
  - вход `<= 4000` символов, история `<= 12` сообщений, промпт `<= 8k` токенов, `max_tokens ~1500` (~`4.8` симв./токен на русском по замеру `PERS-spike`);
  - трассировка в `agent_runs` и `messages.meta_json` (Stage 1) → `agent_steps` и `ai_call_logs` (Sprint 1, OTel GenAI + кэш `precached_prompt_tokens`) и eval-гейт `E01–E10`: **100%** на `E02/E04/E09/E10`; на траекториях — **`3/3` в PR (`k=3`)** и **`>= 9/10` перед миграцией на Cloud.ru (`k=10`, оценка `p >= 95%`, `pass^3 >= 85%`)**.
