# Контракт: сервер ↔ ИИ-тренер

> [!NOTE]
> Редактор: `backend`; Согласует: `ai` (`@salkaroo`). Статус: **согласован `backend` и `ai` (`@salkaroo`) 05.12.2026 и пересмотрен под защиту MVP `19.12.2026`** (по итогам `PERS-spike`, анализа конкурентов/`learnharness` и архитектурного ревью: `AgentRunner` поверх `httpx 0.29.0`, ленивый каталог `available_materials`, `get_materials` по коду и `get_artifact`, slice-проверка цитат, `max_model_requests=3`, единый дедлайн `60 с`, `agent_runs` + `agent_steps` в `messages.meta_json` с Redaction, один дефолтный стиль `teach`). Базовый документ: [ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md).

## Провайдеры и подключение к модели

Настройки провайдеров хранятся строго в `.env` на backend (никогда не попадают на frontend и в Git). На **Stage 1 (`mock`-база к Экватору)** активен только `mock`-провайдер (`LLM_PROVIDER=gigachat` отклоняется на старте); на **Волне 1 (6–9.12)** к защите **19 декабря** подключается живой **`gigachat` (прямой Sber PERS)**, а `openai_compat` (Cloud.ru) вынесен в **Post-MVP** (условный резерв только после полного регрессионного прогона адаптера по tool calling, JSON, ошибкам и дедлайну):

1. **`gigachat` (прямой REST `https://api.giga.chat/v1`, без `LangChain` и `gigachat` SDK — основной контур к 19.12):**
   - OAuth 2.0: `POST https://ngw.devices.sberbank.ru:9443/api/v2/oauth` (`Authorization: Basic <GIGACHAT_AUTH_KEY>`, `RqUID`, `scope=GIGACHAT_API_PERS`, 10 req/s, токен 30 мин; в `PERS-spike` подтверждено: `200 OK`, `356 мс`, `expires_at` = 13 цифр в **миллисекундах**, обновление за 90 с под `asyncio.Lock` + штатный `401` refresh без траты лимита 3 шагов, **но с вхождением в общий дедлайн `60 с`**).
   - Хост и модели: только `https://api.giga.chat/v1` отдаёт линейку `GigaChat-3-*` (`GigaChat-2`, `GigaChat-2-Pro`, `GigaChat-2-Max`, `GigaChat-3-Lightning`, `GigaChat-3-Pro`, `GigaChat-3-Ultra`). По кабинету Freemium (до 06.09.2027) доступно ~365 млн токенов (`Ultra` 50M, `Max` ~25M, `Pro` ~40M, `Lite` ~250M), но строго **1 поток**; перед финальным выбором модели на Волне 1 замеряются `GigaChat-2-Pro` (baseline) и один кандидат (`GigaChat-3-Ultra` или `GigaChat-2-Max`).
   - TLS: `ssl.create_default_context(cafile=...)` с цепочкой Минцифры (`Root` + `Sub CA`); `verify=False` запрещён при `LLM_ENV=prod`.
   - Конкурентность и отмена: `httpx.AsyncClient(0.29.0)` с `retries=0` в транспорте, глобальный `asyncio.Semaphore(1)` (1 поток на `PERS`); локальные чтения БД и `validate_draft` выполняются вне семафора; после `asyncio.CancelledError` выдерживается **`GIGACHAT_CANCEL_COOLDOWN_SEC = 2.0`** (по замерам `429` на `0.51 с` → `200` на `2.02 с`).
   - Протокол Tool Calling (**подтверждён в `PERS-spike`**): нативный **гибридный протокол** поверх `https://api.giga.chat/v1/chat/completions` (`messages[0]` строго неизменный `system`, `X-Session-ID` даёт до 94.5% кэша `precached_prompt_tokens`): Шаг 1 (`function_call="auto"`, плоский массив `functions`, `arguments` приходит как `dict`), Шаг 2 (`functions_state_id`, `role="function"` с JSON-объектом в строке и nonce-обёрткой, `function_call="none"` с тем же массивом `functions`, поддерживается `response_format: json_schema` `strict=true` под флагом `200 OK`), Шаг 3 резервный repair. Запасной fallback — JSON-роутер без смены ядра.
2. **`openai_compat` (Cloud.ru Evolution Foundation Models — Post-MVP / условный резерв после регрессии адаптера):**
   - `https://foundation-models.api.cloud.ru/v1`, реальные ID каталога: `ai-sage/GigaChat3-10B-A1.8B`, `ai-sage/GigaChat3.5-432B-A28B` (262k), `deepseek-ai/DeepSeek-V4-Flash` (1M), до 20 параллельных запросов на орг. (`Semaphore(16)`). Подключается **только** после полного регрессионного прогона tool calling, строгого JSON, ошибок и `E01–E10` + `R1–R5`.
3. **`mock` (Stage 1 `main`, CI/автотесты `pytest` и резервный локальный стенд):**
   - Сценарный адаптер (подставляет `project_title`, исполняется в Stage 1 через `services/trainer.py` + `llm/parser.py` + callback `load_materials` до подключения полного `AgentRunner` в Волне 1; поддерживает `validate_draft`, сохранение, `apply` и `agent_steps`).

## Входной контекст на ход агента

- **Единый источник промптов (SSOT):** редакционный канон промптов v2.1 хранится в `ai/prompts/` (`dev/docs`, владелец `@salkaroo`) и синхронизируется в runtime-копию `backend/data/prompts/` (загружается `app/llm/prompts.py` в Docker/VPS).
- **Системное сообщение (у GigaChat — строго `messages[0]` и неизменное для кэша):** инструкция базового педагогического стиля `teach` (1 логический шаг за ход, починка пробела до движения дальше, без мета-болтовни про методику), правила вызова инструментов, JSON-схема ответа и правило изоляции данных внутри per-turn nonce-разделителей `<<<UNTRUSTED_DATA_<nonce> ...>>>`. Динамические инструкции шага/подсказки передаются **вне** `messages[0]`, чтобы не сбрасывать кэш `X-Session-ID`.
- **Контекст пользователя (ленивая загрузка без инжекта текстов):**
  - `mode`: текущий модуль тренера (**волна 1–2 / защита 19.12:** `general`, `ikr`, `research_plan`, `smarter`);
  - `active_field`: открытое в UI поле/раздел (опционально);
  - `project`: `id`, `title`, `description`, `onboarding` (`idea_summary`, `needs_idea_help`, `team_info`, `experience_level`);
  - `current_artifact`: текущее состояние открытого артефакта и `version`;
  - `related_artifacts_summary` *(Волна 1–2, опционально)*: краткие выжимки заполненных этапов проекта; `backlog_items` перенесены в Post-MVP для ИИ-цикла (если ручной `backlog` выйдет в Волне 2);
  - `available_materials`: **лёгкий каталог** доступных материалов (`{"code": "M01", "title": "...", "kind": "note", "chars": 2410}`) **без полных текстов** — фрагменты загружаются только по решению агента через `get_materials` (по коду; `search_materials` / FTS5 перенесены в Post-MVP);
  - `history`: последние до `12` завершённых сообщений диалога;
  - `user_message`: текущее сообщение пользователя (до `4000` символов).

## Единый JSON-ответ модели

В **Stage 1** (`mock`) используется протокол **JSON-first** (1 вызов провайдера с догрузкой материалов через `load_materials`); в **Волне 1 (6–9.12)** подключается живой цикл `AgentRunner` (до **`max_model_requests = 3`** вызовов модели на ход), а потоковый SSE (`AgentStreamEvent`) вынесен в **Post-MVP (после 19.12)**:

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

Правила валидации и разграничение слоёв (модельный JSON vs HTTP DTO vs серверные метаданные):
- `mode` в ответе модели обязан совпадать с запрошенным модулем (`general | ikr | research_plan | smarter`); это не педагогический стиль (`teach`), чтобы исключить путаницу;
- при `mode == "general"` поле `draft` **всегда `null`**;
- `questions` <= `3` шт., `quick_replies` <= `3` шт.;
- `draft.scope`: при `"field"` разрешён для любого top-level ключа артефакта (для списков модель **всегда возвращает обновлённый список целиком**, сохраняя нетронутые элементы; `validate_draft` применяет **diff-гард сохранности соседних элементов**; поэлементный патч по `target_index`/`number` не используется). При `"full"` поля `target_field` и `target_label` задаются как `null` (или опускаются);
- **цитаты и источники (`cited_source_ids`, `evidence_quotes`):** для советов без опоры на материалы возвращается `[]`; каждый `source_id` обязан принадлежать материалу, **фактически прочитанному в этом ходе** (`SOURCE_NOT_IN_PROJECT`). На **Волне 1** добавляется программная проверка непустого `evidence_quotes[].quote` строго по **точному текстовому снимку (slice)**, фактически переданному модели в этом ходе (нормализация `Unicode NFC`, переводов строк и пробелов; **без** приравнивания `ё`↔`е`, **без** отбрасывания пунктуации и **без** нечёткого матчинга). При ошибке проверки цитаты черновик не сохраняется как применимый;
- **наблюдаемость (`agent_runs`, `agent_steps`, Redaction):** в **Stage 1** и на защите **19 декабря** безопасные шаги `agent_steps` сохраняются в `messages.meta_json` и отдаются в `assistant_message` вместе с `agent_runs` и структурированным логом задержек/ошибок (отдельные таблицы `agent_steps` / `ai_call_logs` вынесены в **Post-MVP**). В `AgentRunner` на Волне 1 доступны `get_materials` (по коду), `get_artifact` и локальный `validate_draft` (без `propose_draft`); Redaction пропускает только `label_ru`, `tool_name`, `source_codes`, `duration_ms`, `status`, `draft_id`;
- **опциональные расширения (Волна 2 / Post-MVP):** независимый SMARTER-критик (`pass | missing | unknown`), если добавляется в Волне 2 после репетиции основного пути, запускается **вне** 3-шагового хода чата отдельным запросом по сохранённой `artifact_version` (не тратит `max_model_requests=3`, оценка версии `N` не показывается для `N+1`, таймаут критика не смешивается со статусом критерия). Агентный `backlog upsert_items`, `sprint`, `FTS5` / `search_materials` и потоковый `SSE` перенесены в **Post-MVP (после 19.12)**.

## Режимы тренера (`mode`) и этапы

| Режим | Этап | Назначение |
|---|---|---|
| `general` | **Stage 1 (`mock`, готово) → Волна 1 (PERS)** | Стартовый чат: идея, маршрут PDLC, ответы по методикам (`draft: null`) |
| `ikr` | **Stage 1 (`mock`, готово) → Волна 1 (PERS)** | 3 уровня ИКР + воронка ИКР |
| `research_plan` | **Stage 1 (`mock`, готово) → Волна 1 (PERS)** | 6 разделов плана исследования по Figma `92:212` (поля `methods` и `status` опциональны) |
| `smarter` | **Stage 1 (`mock`, готово) → Волна 1 (PERS)** | 7 критериев (`S, M, A, R, T, E, R`; `final_statement` опционально; стиль `teach` по умолчанию) |
| `backlog`, `canvas`, `story_map`, `sprint` | **Post-MVP (после 19.12)** *(ручной `backlog` + `AgentBrief` — условно в Волне 2)* | Формирование бэклога, Lean Canvas, USM и спринтов (в ИИ-цикл подключаются после защиты 19.12) |
| `research_analysis`, `team_review` | **Post-MVP (после 19.12)** | Анализ заметок и встречи Daily/Demo/Retro |

*(Подробные JSON-схемы `draft.patch` по всем 17 фреймам Figma на странице «К разработке» (`1280×732`, включая «Вход» `288:2`, клиентские «ИИ-тренер — выбор инструмента» `303:2` и «Теория — ИКР» `316:26`) + 4 ранним фреймам `1440×1024` на странице «Черновик» (`294:2`) зафиксированы в [backend/docs/ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md), редакционный канон промптов v2.1 ведётся в `ai/prompts/` с поставкой runtime-копии в [backend/data/prompts/](../backend/data/prompts/).)*

## Ошибки, таймауты и лимиты

- **Единый дедлайн хода (`LLM_TURN_DEADLINE_S=60`) и бюджет шагов (`max_model_requests = 3` на Волне 1):** ограничивает всё время выполнения хода (включая OAuth `:9443`, `401` refresh, ожидание очереди `Semaphore(1)`, до 3 логических вызовов модели: ① `get_materials`/`get_artifact`, ② финальный JSON-ответ, ③ резервный repair при остатке `>= 20` с; по замерам `PERS-spike` 2 шага на `GigaChat-2-Pro` заняли ~3.1 с, на `Ultra`/`Max` перепроверяется на Волне 1). Клиентский таймаут React + Vite **`>= 75` с**, прокси Caddy **`>= 90` с**. `retries=0` в транспорте; `401` refresh под `asyncio.Lock` логируется отдельно, **не расходует** 3 шага, **но входит в дедлайн `60 с`**. При `finish_reason="length"` запрашивается короткий JSON целиком; при `blacklist` сразу возвращается `LLM_REFUSED`.
- **Защита от дублей, гонок и сбоев:**
  - проверка уже готового ответа по `client_message_id` выполняется **до** очереди в LLM; тот же `client_message_id` с другим payload (вкл. будущие опциональные поля стиля/подсказки) → `409 CLIENT_MESSAGE_ID_CONFLICT`; повтор уже записанного `client_message_id` в активном статусе `running` (после F5) → `409 GENERATION_IN_PROGRESS` (React поллит `GET /dialogs/{id}` каждые `2` с по `TurnOut.run_status`);
  - новый запрос пользователя, пришедший во время активной генерации другого хода того же пользователя → `429 LLM_BUSY` с заголовком `Retry-After` (без polling);
  - `base_revisions_json` снимается строго **при сборке контекста**, а захват `pending → applying` и запись `artifact_versions` (вкл. опциональный `rationale` при передаче тела в Волне 2; повтор `apply` сохраняет первую версию без перезаписи) выполняются в **одной транзакции (`BEGIN IMMEDIATE`)** (`409 DRAFT_STALE` при конфликте).
- **Конкурентность, контекст и матрица `E01–E10`:**
  - per-user `asyncio.Lock` + глобальный `Semaphore(1)` для `gigachat` (`<= min(10 с, остаток)` → `429 LLM_BUSY` с `Retry-After`); при захвате слота на каждый модельный вызов повторные вызовы внутри 1 хода также учитывают остаток `60 с`; после `asyncio.CancelledError` выдерживается `GIGACHAT_CANCEL_COOLDOWN_SEC = 2.0`;
  - вход `<= 4000` символов, история `<= 12` сообщений, промпт `<= 8k` токенов, `max_tokens ~1500` (~`4.8` симв./токен на русском в `PERS-spike`);
  - трассировка в `agent_runs` + `messages.meta_json` (структурированные логи задержек/429 на VPS) и честный eval-гейт `E01–E10`: **живой PERS (`E01`, `E02`, `E04`, `E05`, адаптированный анти-«сделай за меня» на ИКР/SMARTER + 3-аккаунтный smoke на VPS)**, **детерминированные `pytest` (`E09`, `E10`)**, **Post-MVP (`E03` FTS5, `E06` sprint, `E07` междиалоговая память, `E08` Canvas)**; в PR и приёмке 13.12 фиксируется фактический наблюдаемый счёт (например `3/3` или `>= 9/10` на 10 прогонах без экстраполяции вероятности).
