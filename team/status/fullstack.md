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
