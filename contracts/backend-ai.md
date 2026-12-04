# Контракт: сервер ↔ ИИ-тренер

> [!NOTE]
> Редактор: `backend`; Согласует: `ai` (`@salkaroo`). Статус: **согласован `backend` и `ai` (`@salkaroo`) 04.12.2026**, **обновлён 05.12.2026 по итогам Deep Research и аудита** под полноценный агентный runtime (`AgentRunner` на `httpx`, ленивый каталог `available_materials`, `get_materials` / `search_materials` / `get_artifact`, локальный `validate_draft`, `max_model_requests=3`, дедлайн `75–90 с`, `agent_steps` с Redaction) и React + TypeScript + Vite SPA ([ADR 0005](../docs/decisions/0005-llm-json-contract-and-providers.md)).

## Провайдеры и подключение к модели

Настройки провайдеров хранятся строго в `.env` на backend (никогда не попадают на frontend и в Git). На Этапе 1 используется конфигурация **`gigachat` (прямой Sber PERS) + `mock`**; `openai_compat` (Cloud.ru) подключается заменой одного адаптера `LLMProvider` на Этапе 2 (Финал):

1. **`gigachat` (прямой REST `https://api.giga.chat/v1`, без `LangChain` и `gigachat` SDK):**
   - OAuth 2.0: `POST https://ngw.devices.sberbank.ru:9443/api/v2/oauth` (`Authorization: Basic <GIGACHAT_AUTH_KEY>`, `RqUID`, `scope=GIGACHAT_API_PERS`, 10 req/s, токен 30 мин; защитная нормализация `expires_at`: `/1000` если `> 1e12`, обновление за 90 с под `asyncio.Lock` + штатный `401` refresh без траты лимита 3 шагов агента).
   - TLS: `ssl.create_default_context(cafile=...)` с цепочкой Минцифры (`Root` + `Sub CA`); `verify=False` запрещён при `LLM_ENV=prod`.
   - Конкурентность и отмена: `httpx.AsyncClient(0.29.0)` с `retries=0` в транспорте, глобальный `asyncio.Semaphore(1)` (1 поток на `PERS`); локальные чтения БД и `validate_draft` выполняются вне семафора; после `asyncio.CancelledError` выдерживается `GIGACHAT_CANCEL_COOLDOWN_SEC`.
   - Протокол Tool Calling: **гибридный** поверх `https://api.giga.chat/v1/chat/completions` (`messages[0]` строго неизменный `system`, `X-Session-ID` для кэша `precached_prompt_tokens`): Шаг 1 (`function_call="auto"`, плоский массив `functions` без `response_format`), Шаг 2 (`functions_state_id`, `role="function"` с JSON-объектом в строке и nonce-обёрткой, `function_call="none"` с тем же массивом `functions`), Шаг 3 резервный repair. Если `PERS-spike` покажет нестабильность нативного `functions`, без смены ядра включается fallback JSON-роутер.
2. **`openai_compat` (Cloud.ru Evolution Foundation Models — Этап 2 / Финал):**
   - `https://foundation-models.api.cloud.ru/v1`, реальные ID каталога: внутренние `ai-sage/GigaChat3-10B-A1.8B`, `ai-sage/GigaChat3.5-432B-A28B` (262k) и внешняя `deepseek-ai/DeepSeek-V4-Flash` (1M), до **20 параллельных запросов на орг.** (`Semaphore(16)`). Обязательный A/B-eval по `E01–E10` и `R1–R5` перед переключением.
3. **`mock` (автотесты `pytest`, мокап React+Vite и страховка на демо):**
   - Сценарный агентный адаптер на кейсе «Сканер подписок» (проходит реальный `AgentRunner`, `get_materials`, `validate_draft`, сохранение, `apply` и `agent_steps`).

## Входной контекст на ход агента

- **Системное сообщение (у GigaChat — строго `messages[0]` и неизменное для кэша):** инструкция выбранного режима `mode`, правила вызова инструментов, JSON-схема ответа и правило изоляции данных внутри per-turn nonce-разделителей `<<<UNTRUSTED_DATA_<nonce> ...>>>`.
- **Контекст пользователя (ленивая загрузка без инжекта текстов):**
  - `mode`: текущий режим тренера;
  - `active_field`: открытое в UI поле/раздел (опционально);
  - `project`: `id`, `title`, `description`, `onboarding` (`idea_summary`, `needs_idea_help`, `team_info`, `experience_level`);
  - `current_artifact`: текущее состояние открытого артефакта и `version`;
  - `backlog_items`: текущие задачи бэклога (передаётся для `backlog` и `sprint`);
  - `related_artifacts_summary`: краткие выжимки заполненных этапов проекта;
  - `available_materials`: **лёгкий каталог** доступных материалов (`[{"id": "M01", "title": "...", "tags": [...], "chars": 2410}]`) **без полных текстов** — тексты загружаются только по решению агента через `get_materials` / `search_materials`;
  - `history`: последние до `12` завершённых сообщений диалога;
  - `user_message`: текущее сообщение пользователя (до `4000` символов).

## Единый JSON-ответ модели

На Этапе 1 используется **JSON-first** с агентным циклом до **`max_model_requests = 3`** вызовов модели на ход (потоковый SSE поверх тех же событий `AgentStreamEvent` подключается на Финале):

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
- **Агентный цикл, `agent_steps` и Redaction:** агент до `max_model_requests = 3` шагов вызывает read-tools (`get_materials`, `search_materials`, `get_artifact`), локальный `validate_draft` и завершает ход. Безопасные метаданные `agent_steps` (только `label_ru`, `tool_name`, `source_codes`, `duration_ms`, `status`, `draft_id` — **без** nonce, текстов материалов, системных промптов и токенов) сохраняются в БД и отдаются в `assistant_message` (POST и `GET /dialogs/{id}`).
- в режиме `backlog` при `operation: "upsert_items"` каждый элемент `items[]` поддерживает опциональный `id` для обновления существующей задачи проекта (без `id` — создание новой задачи с дедупликацией по `title`);
- в режиме `sprint` все `backlog_item_ids` обязаны принадлежать бэклогу этого проекта (перегрузку ёмкости рассчитывает backend детерминированно, модель не возвращает поле предупреждения о перегрузке).

## Режимы тренера (`mode`) и этапы

| Режим | Этап | Назначение |
|---|---|---|
| `general` | **Экватор 05.12** | Стартовый чат: идея, маршрут PDLC, ответы по методикам (`draft: null`) |
| `ikr` | **Экватор 05.12** | 3 уровня ИКР + воронка ИКР |
| `research_plan` | **Экватор 05.12** | 6 разделов плана исследования по Figma `92:212` (поля `methods` и `status` опциональны для совместимости) |
| `smarter` | **Экватор 05.12** | 7 критериев (`S, M, A, R, T, E, R`; `final_statement` опционально) |
| `backlog` / `canvas` / `story_map` | **Экватор (`?`, 1 из 3 — рек. `backlog`) → Финал** | Формирование бэклога (с `epic`, `story_points`/`estimate_hours`), Lean Canvas (9 блоков) или USM |
| `sprint` | **Экватор 05.12 (при подтверждении п.8)** | Цель, сроки, доступность, привязка `backlog_item_ids`, план реализации с ИИ, DoD |
| `research_analysis`, `team_review` | **Вне Экватора (Финал при подтверждении)** | Анализ заметок со ссылками `R01`/`R02` и встречи Daily/Demo/Retro |

*(Подробные JSON-схемы `draft.patch` по всем 14 фреймам Figma 1280 + 4 фреймам 1440 зафиксированы в [backend/docs/ai-engineer-package-v2.md](../backend/docs/ai-engineer-package-v2.md), а тексты системных промптов и тесты `T01–T09` размещены в [backend/data/prompts/](../backend/data/prompts/).)*

## Ошибки, таймауты и лимиты

- **Единый дедлайн хода (`LLM_TURN_DEADLINE_S=75..90`) и бюджет шагов (`max_model_requests = 3`):** ограничивает всё время выполнения хода (OAuth, очередь, до 3 вызовов модели, локальные инструменты и repair). Клиентский таймаут React + Vite ставится `>= 105` с.
- **Ретраи и repair:** в пределах `max_model_requests = 3` (`1` tool-call, `2` финал, `3` repair при остатке `>= 20` с) допускается `1` repair при невалидном JSON или ошибке `validate_draft`; `retries=0` в транспорте; штатное обновление OAuth `401` под `asyncio.Lock` **не расходует** лимит 3 логических шагов. При `finish_reason="length"` запрашивается новый короткий JSON целиком; при `finish_reason="blacklist"` сразу возвращается `LLM_REFUSED`.
- **Защита от дублей, гонок и сбоев:**
  - проверка уже готового ответа по `client_message_id` выполняется **до** очереди в LLM; тот же `client_message_id` с другим payload → `409 CLIENT_MESSAGE_ID_CONFLICT`; при `409 GENERATION_IN_PROGRESS` (после F5) React переходит на polling `GET /dialogs/{id}` каждые `2` с;
  - композитный снимок `base_revisions_json` (например `{"artifact": 2}` или `{"sprint": 1, "backlog": 4}`) снимается строго **при сборке контекста**, а захват `pending → applying` и запись результата при `POST .../drafts/{draft_id}/apply` выполняются в **одной транзакции (`BEGIN IMMEDIATE`)** (`409 DRAFT_STALE` при конфликте).
- **Конкурентность, контекст и бюджет:**
  - per-user `asyncio.Lock` → `409 GENERATION_IN_PROGRESS`;
  - глобальный `Semaphore(1)` для `gigachat` (`Semaphore(16)` для Cloud.ru) → ожидание `<= min(10 с, остаток)`, затем `429 LLM_BUSY` с `Retry-After`; после `asyncio.CancelledError` выдерживается `GIGACHAT_CANCEL_COOLDOWN_SEC`;
  - вход `<= 4000` символов, история `<= 12` сообщений, промпт `<= 8k` токенов, `max_tokens ~1500`;
  - аудит трасс в `agent_runs` / `agent_steps` / `ai_call_logs` (OTel GenAI + кэш `precached_prompt_tokens`) и eval-гейт `E01–E10` (`100%` на `E02/E04/E09/E10`, `pass^3 >= 85%` на траекториях).
