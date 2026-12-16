# Журнал fullstack (`dev/fullstack`)

> [!NOTE]
> Сжатый актуальный статус общей ветки `dev/fullstack`. Длинный архив прошлых итераций хранится в истории Git.

## 2026-12-16 — Фиксы пост-приёмки `DF-01..DF-07`, Refinement `DESIGN.md`, SEO РФ и сокращение документации — Agent: Antigravity

- **Сделано:**
  - **База и прод-контур (`0b8408e`):** влит `PR #142` (`0001–0010`, `21` таблица SQLite WAL, `73` операции `/api/v1` на `55` путях, 3 стиля ИИ-тренера `autonomous`/`coach`/`consultant`, сборка `Lean Canvas` с ИИ); сборка `0b8408e` выложена на `https://dreamforge.denislopuhov.ru` и прошла живую приёмку `GigaChat-2-Pro` (отчёт в артефакте чата `vps_acceptance_report.md`).
  - **Фиксы `backend` и `Caddy` (`DF-01A/B`, `DF-05`, `DF-07`, `0` миграций БД):** узкая нормализация `research_analysis` (`hypothesis_verdicts[].evidence`, `next_actions[]`), `target_label` + лечение до 2 пропущенных `}` в `parser.py`, обновлённые промпты `research_analysis-v2.txt` и `story_map-v2.txt`, подсказки `loc (err_type)` в `runner.py`, RU-стемминг/`search_normalize` (`ё→е`) в `search.py`, честный `recap` при пустых личных задачах, заголовки `COOP`/`CORP` и `HSTS` в `deploy/Caddyfile`.
  - **Фиксы `frontend` и SEO РФ (`DF-01..DF-07`, `/swarm` + `@verifier-fe APPROVED`):** повтор упавших `override`-запросов тренера, строгая эвристика эффекта ИКР 6.2, немедленный `flush` для `trainerStyle`, симметричный баннер `needs_review` в `SMARTER` и `USM`, flex-кнопки удаления цели/роли в `USM`, автосворачивание `Theory` при `<= 900px`/`<= 550px`, безопасная колонка «Результат» в `ProjectExport`, `2600 мс` подсветка поиска `Ctrl+K`, показ `recap` без `firstStep`, статичные `canonical`/`og:url` и `FAQPage` JSON-LD.
  - **Документация:** удалены устаревшие планы/заглушки, сжаты журналы статусов и справочники (`DESIGN.md`, `contracts/backend-ai.md`, `deploy/README.md`, `docs/decisions/0002..0005`, `backend/*`, `frontend/*`, корень).
- **Проверки:** `GigaChat-2-Pro` (`DF-01A/B` `200 + apply 200`, `run_evals.py --provider gigachat` `10/10 PASS`, `run_quality_passport.py --provider gigachat --repeats 3` **PASS** `P1=3/3, P2=3/3, P3=3/3`), `ruff`/`mypy --strict` (`0`), `export_openapi --check` (`0`), `alembic check` (`0`), `pytest` (`284 passed`), `smoke.hurl` (`20/20`), `tsc --noEmit` (`0`), `node --test` (`141/141`), `npm run build` с `VITE_SITE_URL` (`0`, чанки `< 500 kB`, `0` CDN), Docker `-p df-gate` (`health 200`, `404 docs/openapi`, `301 index.html -> /`, `COOP`/`CORP` `same-origin` + `cross-origin /og-cover.png`, `CSP`, `X-Robots-Tag`, `robots.txt`/`sitemap.xml`), `security-audit` (`0 findings`), `@verifier` (`APPROVED`), `.\scripts\check-scope.ps1` (`OK`).
  - **Дополнительно (`harness-ratchet`):** очистка лишнего `hypothesis_verdicts[].id` в `parser.py` + регрессионный тест в `test_parser.py`, пример `active_field=null` (`scope="full"`) в `research_analysis-v2.txt`, `?Cross-Origin-Resource-Policy "same-origin"` в `deploy/Caddyfile` (чтобы не перетирать `cross-origin` на `/og-cover.png`).
- **Контракты/решения:** `contracts/openapi.json` и `theory.md` не менялись; актуализирован `contracts/backend-ai.md` и подписанный `docs/product/trainer-quality-passport.md`.
- **Нужно от других:** очистить/перевыложить VPS под чистый пилот (выполняется в рамках релиза).
- **Дальше:** релизные коммиты и PR `dev/fullstack -> main`, синхронизация `dev/*` и чистый деплой на VPS.

## 2026-12-16 — Закрытие пунктов 1–6 аудита (`dreamforge-audit-2026-12-16.md`) — Agent: Antigravity

- **Сделано:**
  - `backend/` (пункты 1–2): в `prompts.py`, `base.py` и `trainer.py` передан компактный 0-PII контекст `confirmed_smarter` в режим `canvas` и `confirmed_ikr` в режим `smarter`; обновлены промпты `ikr-v2.txt`, `smarter-v2.txt` и `canvas-v2.txt` (вопрос о наблюдаемом эффекте при названии решения, опора SMARTER на ИКР без пересказа, сохранение согласованных порогов SMARTER и маркировка гипотез в `Canvas`); добавлены тесты `test_audit_p2_canvas_ikr_smarter.py`, `test_agent_harness.py`, `test_parser.py`.
  - `frontend/` (пункты 3–5): в `ProjectOverview.tsx` и `api/projects.ts` при `needs_review > 0` (в т.ч. `7/7`) приоритет отдан предупреждению в верхней карточке без второго баннера; в `ProjectSwitcher.tsx`/`projectSwitcher.css` обеспечена доступность длинного имени проекта по фокусу (tooltip) и клику без расширения сайдбара; улучшена доступность 8 вкладок (`WorkspacePanel.tsx`, `workspaceTabFocus.css`); в `Login.tsx`, `PasswordReset.tsx`, `styles.css` добавлены `44px`-таргеты и единая ссылка «Не пришёл код?» на `/faq#faq-access` без сырого `/faq`; дополнены тесты `impact-map-and-overview.test.mjs`, `public-pages.test.mjs`, `stage7-responsive-motion-a11y.test.mjs`.
- **Проверки:** `P2-01` (передача решения SMARTER A -> B с историей/причиной после `reload`), браузерный E2E `ИКР -> SMARTER -> Canvas -> история` (`390`/`768`/`1366` px, `200%` zoom, `.cookie-notice`), живой однопоточный прогон `GigaChat-2-Pro` и локальный pre-release gate (`backend`, `frontend`, `check-scope.ps1`).
- **Дальше:** PR `dev/fullstack -> main`, синхронизация `dev/*`, бэкап БД и безопасная выкладка на VPS + живая приёмка.

## 2026-12-16 — Закрытие замечаний приёмки `P2-1..P3-2` (`dreamforge-acceptance-remarks-2026-12-16.md`) — Agent: Antigravity

- **Сделано:**
  - `backend/` (`P2-1`, `P2-2`, `P2-3`, `P3-1`, `P3-2`): в `prompts.py` добавлена `current_date` для контекста года; обновлены `sprint-v2.txt` (актуальный год, сохранение `backlog_item_ids`/`reserve_hours`/`capacity_limit` при правке дат), `smarter-v2.txt` и `runner.py` (запрет ложных предпосылок/прокси-метрик, аналогия + 1 вопрос на 3-м неудачном ходе), `canvas-v2.txt` (маркер «порог не согласован» при пустом SMARTER), `ikr-v2.txt` (ровно 1 вопрос на «Сделать навигатор»); нормализация огрехов спринта в `parser.py` при сохранении `0 PII` и `over_capacity`; субминутный `cycle_time` (`median_hours`) в `schemas/backlog.py` и `mock.py`; тесты в `test_acceptance_remarks_2026_12_16.py`.
  - `frontend/` (`P2-1`, `P3-2`): в `Trainer.tsx` (`renderPatchSummary`) добавлены полные даты спринта `DD.MM.YYYY – DD.MM.YYYY`, резерв, число задач и статус нераспределённых часов; в `Sprints.tsx` выводится «Часы по участникам: не распределены» при `raw_member_hours === 0 && capacity_limit > 0`; в `api/backlog.ts` (`formatBacklogCycleTime`) поддержаны `<1 мин`, минуты и `1 ч`; тесты `sprint-preview-capacity.test.mjs` и `backlog-agent-brief.test.mjs`.
- **Проверки:** полный локальный предрелизный гейт (`ruff`, `mypy --strict`, `export_openapi --check`, `alembic check`, `pytest`, `tsc --noEmit`, `node --test`, `vite build`, `check-scope.ps1`), независимое ревью `@verifier-p2` (`APPROVED`).
- **Дальше:** PR `dev/fullstack -> main`, синхронизация `dev/*`, горячий бэкап БД + деплой на VPS и живая проверка на `GigaChat-2-Pro`.

## 2026-12-16 — Исправления `dreamforge-retest-2026-12-16.md` — Agent: Codex

- **P2-A — конфликт контекста и переключение в один клик.** Backend и frontend исключают ссылки на источники, цели в отрицаниях и названия задач в кавычках. Тренер просит разделить запрос к нескольким разделам и учитывает лимит вкладок при переключении.
- **P2-B — четвёртый ход SMARTER и сохранение предмета.** Тренер сохраняет предмет проекта и может задать уточняющий вопрос о прокси-метрике на четвёртом ходе. Достаточная метрика и явный запрос готового варианта требуют черновика. Коуч требует черновик по такому запросу уже на ходах 1–3, даже если модель вернула вопросы. Mock-провайдер выдаёт готовый вариант. Ответы о конфликте контекста пропускаются при подсчёте попыток SMARTER.
- **Регрессии.** Добавлены тесты на цели с отрицанием, названия задач в кавычках, источник «ИКР», ранний запрос варианта SMARTER и сохранение счётчика после конфликта.
- **Проверки:** `ruff check`/`format`, `mypy --strict` (`71` файл), `export_openapi --check`, `alembic check`, `375 pytest`, `tsc --noEmit`, `161 node --test`, `vite build` (`450.47 kB`), `check-scope.ps1` (`OK`), ревью Codex `gpt-6.3-astra` и 1-поточный прогон `GigaChat-2-Pro`.
- **Дальше** — полный гейт, PR в `main`, синхронизация `dev/*` и деплой на VPS.
