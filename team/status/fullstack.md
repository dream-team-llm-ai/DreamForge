# Журнал fullstack (`dev/fullstack`)

> [!NOTE]
> Журнал подготовки интегрированного стенда DreamForge к выкладке и пилоту.

## 2026-12-12 — Agent: Codex

- Сделано — проверены оба Docker-образа и запуск через Caddy. Путь CA проверяется до обновления, отсутствующий bind не создаётся. Caddyfile поставляется вместе со SPA. Инструкция ждёт готовности backend после запуска и проверяет целостность SQLite перед восстановлением.
- Проверки — `ruff`, `mypy`, `pytest` 193/193, mock-evals 10/10, `tsc`/`vite`, тесты frontend 21/21, Compose и Caddy, Alembic `upgrade head` и `check`, Hurl через локальный HTTPS 20/20. Пройдены локальные mock-прогоны на 3 и 7 аккаунтах, проверка маршрутизации и восстановление SQLite с повторным входом и чтением проекта.
- Контракты и решения — в Compose сохранены статические адреса backend и Caddy. OpenAPI и миграции без правок.
- Нужно от других — реквизиты целевого VPS и домен для приёмки.
- Дальше — выкладка 14–18.12, публичный HTTPS и live GigaChat, пилоты и контрольное восстановление на VPS.

## 2026-12-12 — стыковка UI и GigaChat — Agent: Codex

- Сделано — запрос выводов по прочитанным материалам теперь вызывает формирование применимого черновика. Повторный запрос уточняет единственный ключ `patch` для выбранного поля. Frontend ждёт `succeeded` или `failed`, прежде чем завершить опрос хода.
- Проверки — `ruff`, `mypy`, `pytest` 197/197, mock-evals 10/10, `tsc`/`vite`, тесты frontend 22/22, Compose. Финальный live-прогон `GigaChat-2-Pro` с проверкой TLS 10/10. Из 15 текстовых ответов с `finish_reason=stop` три не разобрались напрямую как JSON-объекты. Все сценарии прошли валидацию на уровне API. В браузере дословная цитата `R01` отобразилась, черновик применился, статус сохранился после перезагрузки.
- Контракты и решения — контракт `/api/v1` и схема БД без правок. При проверке перед выкладкой модель `GigaChat-2-Pro` задаётся явно.
- Нужно от других — реквизиты целевого VPS для проверки публичного HTTPS и live-контура.
- Дальше — выкладка 12–13.12 по плану владельца, проверка `health`, повтор сценария `R01` на VPS и пилоты.

## 2026-12-12 — аудит перед выкладкой — Agent: Codex

- Сделано — живой контур приложения, Compose и eval по умолчанию закреплены на `GigaChat-2-Pro`. При отсутствии ключа живой backend в production прерывает запуск. Caddy возвращает `ErrorResponse` для ошибок проксирования, клиент распознаёт пустой или скалярный ответ с кодом `200`. Парсер модели отклоняет нечисловые и бесконечные значения. Черновик материала переживает переключение инструмента, а PATCH содержит изменения относительно снимка на момент открытия формы.
- Проверки — `ruff`, `mypy`, `pytest` 203/203, frontend 23/23, mock-evals 10/10. Live `GigaChat-2-Pro` без `--models` — 9/10, в E03 один `502 LLM_INVALID_JSON`, три последующих контрольных E03 прошли. Через Docker/Caddy подтверждены JSON `404/413/502`, через Chrome — сохранение материала после переключения инструмента.
- Контракты и решения — контракт `/api/v1` и миграции без правок. Строгий `response_format` остаётся опциональным: проба полной схемы на Pro завершилась по таймауту. Основная проверка `AIEnvelope` и дословных цитат выполняется сервером.
- Нужно от других — реквизиты целевого VPS для проверки публичного HTTPS. Для публичной регистрации приоритетны подтверждение email и восстановление пароля.
- Дальше — прогон `R01` и E03 на стенде VPS после выкладки.

## 2026-12-12 — аккаунты и закрытый пилот — Agent: Codex

- Сделано — настройки профиля и пароль подключены к API, добавлены вход по логину, сброс аватара, удаление аккаунта и сохранение общих проектов при удалении владельца. Админ-панель показывает измеренные токены GigaChat, поддерживает временный бан с причиной и удаления с журналом. Добавлены страницы соглашения, конфиденциальности, согласия и cookie.
- Проверки — backend 205 тестов, frontend 23 теста, mock-evals 10/10, Compose, Alembic `upgrade head` и `check`. В браузере проверены публичный документ, запоминание уведомления cookie, меню, изменение имени и административная панель. Тест CI ждёт события входа в фазу 2 вместо фиксированной задержки.
- Контракты и решения — 53 операции `/api/v1`, миграция `0005_account_moderation`. Документы пилота отмечены как проекты для утверждения. История измеренных токенов начинается с новой миграции.
- Дальше — PR в `main`, затем PR синхронизации активных веток. `maint/frontend-mocks` исключена из синхронизации.

## 2026-12-13 — dev/fullstack — Agent: Codex

- Сделано — этапы 1–2 локальной подготовки. Причина периодического E03 `502` — перефразированная цитата после синтеза. Уточнены промпт и repair без ослабления проверки. GigaChat-2-Pro прошёл два сценария R01, повторы E03 и контрольные E03/E07/E08. В изолированном Compose проверен откат совместимой пары образов и SQLite с отдельной копией правок после снимка.
- Сделано — локальная реализация почтовых кодов и функций пилота. FAQ и HTTP-страницы ошибок, история и восстановление версий, готовность, печатный экспорт, демопроект, поиск, личные черновики, отзывные приглашения, объявления и статистика. Chrome пройден на шести размерах, включая клавиатуру, восстановление после потери сети и многостраничный PDF.
- Контракты и решения — 71 операция, Alembic `0006–0009`, Resend API с подтверждённым адресом, кодом на 10 минут и отзывом старых сессий при сбросе. Рабочие данные и VPS не использовались.
- Нужно от владельца — DNS-провайдер и подтверждение адреса отправителя, настройка бесплатного Resend и ящики для реальной доставки.
- Дальше — принять фактическую доставку на Яндекс Почту, Mail.ru и Gmail, затем PR в main и PR синхронизации активных веток по согласованному плану.

## 2026-12-13 — dev/fullstack — Agent: Codex

- Сделано: перед VPS повторно проверены GigaChat-2-Pro (E03/E07/E08 3/3 и общий сценарий R01 через два аккаунта 2/2), резервная копия и откат пары API/Caddy с SQLite 0009 → 0005, восстановление пароля и шесть размеров окна Chrome.
- На телефоне баннер cookie перекрывал возврат ко входу после запроса кода. На экранах аккаунта баннер перенесён после формы в поток документа. Повторный браузерный тест прошёл на сенсорных профилях телефона и планшета и на ПК. Сборка, 23 frontend-теста, шесть целевых backend-тестов и 10 mock-eval прошли.
- Контракты и решения: API без изменений. Приёмка почты по ранее подтверждённой доставке Gmail. Физические устройства и VPS остаются за пределами локальной проверки.
- Дальше: этап 6, выкладка на VPS по отдельной команде.

## 2026-12-13 — исправления по отчёту живого стенда — Agent: Codex

- Сделано — уточнён синтез для анализа заметок, добавлен повтор с тем же идентификатором хода и переход к ручному выводу. История возвращает сохранённое обоснование Apply. Черновик тренера хранит режим, рабочие вкладки открываются без фонового накопления теории.
- Интерфейс — сверены пропорции обзора, тёмная навигация и основные действия с макетом Figma. Обновлены окна команды и истории, шапка проектов, поиск, уведомления, FAQ, формы артефактов и подписи экспорта.
- Контракты — 72 операции. Статус приглашения доступен владельцу и содержит срок без токена. В историю добавлено обоснование, в рабочую область — режим личного черновика. Миграций нет.
- Проверки — Ruff, mypy, 214 backend-тестов, 23 frontend-теста, сборка Vite, 10 mock-eval, Compose и проверка зоны. На локальной сборке с реальным GigaChat-2-Pro три итоговых хода последовательно прошли на двух аккаунтах (11,0 / 8,3 / 5,0 с). Проверены дословная цитата M03, применение, повтор Apply без дублирования, обоснование после чтения истории, изоляция черновика и права приглашения.
- Chrome — 360×800, 390×844, 767×900, 768×1024, 1023×768, 1024×768, 1280×720, 1366×900. В проверенном маршруте рабочей области ширина документа совпадает с шириной окна. Отдельно проверены меню и карточка тренера на телефоне, сравнение версий и права участника.
- Нужно от владельца — утвердить редакцию документов для пилота и контакт оператора до приглашения реальных участников.
- Дальше — PR в main. Приёмка относится к локальной сборке, на VPS по-прежнему развёрнут прежний релиз с закрытой регистрацией.

## 2026-12-13 — приёмка замечаний VPS P0–P4 — Agent: Codex
- Сделано: улучшены поиск и возврат к результатам, фокус диалогов и панелей, вход и cookie, обзор, бэклог, формы дат, разделы проекта, история, экспорт и правовые страницы. Повторный анализ сохраняет исходные материалы, идентичный вывод с теми же источниками не дублируется. Добавлены тесты.
- Контракты/решения: OpenAPI и миграции не менялись. Проверка цитат сохранена. Документы для пилота остаются проектами до утверждения владельцем.
- Проверки: backend pytest 216/216, Ruff, mypy, mock eval 10/10; frontend 31/31, сборка Vite; check-scope OK. Изолированно GigaChat-2-Pro прошёл 6/6 ходов в трёх новых проектах, результаты с цитатами и обоснованиями применены, второй тестовый аккаунт прочитал результат. Отдельно GigaChat-2 дал 5/6, один INVALID_JSON. Mock выдаёт шаблонный текст вывода.
- Нужно от других: утвердить редакции документов и контакт оператора до приглашения участников. Реальную мобильную клавиатуру, системный календарь и нативный экран печати отдельно не проверяли.
- Дальше: draft PR и повторная проверка CI. VPS не обновлялся.

## 2026-12-13 — аудит, чистка worktree и фиксы интеграционной QA после PR #108 — Agent: Antigravity

- Сделано: сверены и удалены три временных worktree (`df-dialogs`, `df-navigation`, `df-public`) с сохранением `inputMode="text"` (`RussianDateInput.tsx`) и `panelArea.contains` (`Workspace.tsx`). Проведена браузерная интеграционная допроверка пробелов QA на изолированном стенде (`LLM_PROVIDER=mock`), выявлены и исправлены 2 P2-дефекта возврата фокуса/клавиатуры: возврат фокуса на триггер мобильного меню при закрытии «Команда проекта» на узких экранах (`WorkspaceContext.tsx`) и закрытие `<details class="backlog-action-menu">` по `Escape` с возвратом фокуса на `<summary>` (`Backlog.tsx`). Обновлена матрица QA.
- Проверки: повторный `mock eval` 10/10 PASS; локально `npm run build` (`tsc --noEmit && vite build`) и `31/31` frontend-тестов; в браузере (`1366×900` и `390×844`) подтверждены оба P2-фикса, `RussianDateInput` (`inputMode="text"`, валидация `15.12.2026` / `31.02.2026` / `blur`), экспорт на живых данных API (`/export`), сквозной обход 8 экранов без горизонтального скролла (`0` JS-ошибок, `0` 5xx). Физическая мобильная клавиатура, клик по системному календарю, `window.print`, реальная доставка почты/уведомлений, роли администратора, живые приглашения и VPS не проверялись.
- Контракты/решения: OpenAPI, backend и миграции не менялись; правовые документы остаются черновиками до утверждения владельцем.
- Нужно от других: утвердить редакции правовых документов и контакт оператора до приглашения участников пилота.
- Дальше: PR в `main`, синхронизация активных веток `dev/*` (`dev/backend`, `dev/frontend`, `dev/ai`, `dev/docs`, исключая `maint/frontend-mocks`) и выкладка на VPS по отдельной команде.

## 2026-12-13 — базовые правовые документы для хакатона и актуализация документации — Agent: Antigravity

- Сделано: для учебного хакатонного пилота закреплены базовые правовые документы (`pilot-2026-12`) в `frontend/src/Legal.tsx` без отдельного юридического контакта оператора; обновлён `frontend/tests/public-pages.test.mjs`. Актуализирована документация проекта (`README.md`, `docs/product/pilot-readiness.md`, `backend/README.md`, `frontend/README.md`, `docs/decisions/README.md`, локальные `TASK.md` и матрица QA).
- Проверки: `ruff format --check`, `ruff check`, `mypy --strict`, `pytest` (`216 passed`), `alembic check`, `npm run build` (`tsc --noEmit && vite build`), `node --test tests/*.test.mjs` (`31 pass / 0 fail`), `check-scope.ps1 OK`.
- Контракты/решения: `PILOT_DOCUMENT_VERSION` (`pilot-2026-12`) и OpenAPI (`72` операции на `54` путях) без изменений; для публичного запуска вне хакатона по-прежнему требуется юридическое оформление по 152-ФЗ.
- Нужно от других: команда и данные на VPS по отдельной команде выкладки.
- Дальше: PR в `main` и синхронизация активных веток (`dev/backend`, `dev/frontend`, `dev/ai`, `dev/docs`, без `maint/frontend-mocks`).

## 2026-12-13 — Этап 4: сфокусированный security-audit и правовые страницы учебного пилота УрФУ — Agent: Antigravity

- Сделано:
  - По `Auth & Isolation`: добавлен rate limit (`20/мин`) на `/auth/me/email-verification/confirm`, `/auth/me/email-change/confirm` и `/project-invites/join`; добавлена повторная проверка разрешённого домена при смене email и защита от stale verify-кода (`services/email_codes.py`); расширен `SecretRedactingFilter` (bare JWT, `re_*`, `refresh_token`/`x-api-key`/коды, `exc_text`, `uvicorn.error`); добавлен изоляционный тест 44 проектных маршрутов + `/search`.
  - По `LLM & Infra`: `Material.title` в `get_materials` обёрнут в `wrap_untrusted_data` с nonce хода (`agent/tools.py`); выставлен `trust_env=False` в `GigaChatProvider` (`llm/gigachat.py`); гарантирован `Cache-Control: no-store` на `/api/*` включая `413` и `500` (`core/errors.py`); усилен `deploy/Caddyfile` (`(security_headers)` с `object-src 'none'` и `Permissions-Policy` в основном блоке, `handle_errors 413` и `handle_errors`, безусловный `Cache-Control: no-store`).
  - По `Client & Legal 152-ФЗ РФ`: в `frontend/src/Legal.tsx` закреплена честная «Редакция учебного пилота УрФУ (ИРИТ-РТФ)» без выдуманных юрреквизитов и коммерческих обещаний, добавлены `VITE_OPERATOR_NAME` / `VITE_OPERATOR_CONTACT` (`/faq`, `frontend/.env.example`, `vite-env.d.ts` и build-args в `deploy/Dockerfile.caddy` / `deploy/docker-compose.yml`), добавлен строгий allowlist `data:image/(png|jpeg|webp);base64` в `AccountAvatar` (`AccountSettingsModal.tsx`). Синхронизированы `docs/product/pilot-readiness.md`, `deploy/README.md`, `backend/README.md`, `frontend/README.md` и `TASK.md`.
- Контракты/решения: OpenAPI (`72` операции на `54` путях) и схема БД/миграции не менялись; `PILOT_DOCUMENT_VERSION = 'pilot-2026-12'` сохранён; 0 Critical / 0 High / 5 Medium закрыто.
- Проверки: `ruff format --check` (11 изменённых backend-файлов), `ruff check`, `mypy` (73 файла), `pytest` (`235 passed`), `caddy validate` (`Valid configuration`), `node --test` (`46 passed`), `npm run build` (0 ошибок, 0 чанков `> 500 kB`), `alembic check` и `check-scope.ps1` (без коммитов/push).
- Нужно от других: при выкладке на VPS при желании задать `VITE_OPERATOR_NAME` / `VITE_OPERATOR_CONTACT` (иначе используются честные дефолты УрФУ ИРИТ-РТФ); перед публичным коммерческим выходом вне пилота требуется отдельное юр-оформление по 152-ФЗ.
- Дальше: следующие этапы полировки / ручной коммит блока в `dev/fullstack`.

## 2026-12-13 — Этапы 5–7: дизайн-система DESIGN.md, доводка экранов 320:3 и адаптив/60fps/a11y — Agent: Antigravity

- Сделано:
  - **Этап 5:** зафиксирован [DESIGN.md](../../DESIGN.md) в палитре Figma `0:1`/`320:3`, выровнены вход/регистрация/восстановление/баннер cookie (не укорачивает `.intro` на ПК и не сдвигает форму), `AccountMenu` и 6 вспомогательных экранов (`Search`, `Notifications`, `Help`, `Legal`, `ProjectExport`, `Admin`, `ErrorPage`), закрыты замечания Codex.
  - **Этап 6:** доработаны список проектов, онбординг «без идеи», обзор (поднят «Рекомендованный шаг»), бэклог (меню действий строки `.backlog-action-menu`, разделение формы, pinned footer), унифицированы 5 модалок, ИКР, План/Материалы/Анализ, SMARTER (3 состояния + статус оценки), Canvas, USM, Спринты, Встречи, сворачиваемое оглавление Теории, Чат/Тренер и раскрытие названий вкладок.
  - **Этап 7:** переключение узкого split при `< 340px` (`MIN_SPLIT_PANE_PX`) с синхронным переносом фокуса через `useLayoutEffect` на активную кнопку переключателя и возвратом на `[role="separator"]` при восстановлении двух панелей; исправлена шапка `360px` и переносы длинных строк; приведены анимации к строгому 60fps (`transform`/`opacity`, `allow-discrete` + `@starting-style`, тактильный press `scale(0.97)`, чистый `prefers-reduced-motion: reduce` включая `::backdrop` без `0.01ms`); закрыт контраст WCAG AA (`#475569`, `#92400e`, плейсхолдеры `var(--muted)`/`#64748b`), `44px` coarse touch-таргеты на всех разрешениях, `scope="col"` / `role="region"` на таблицах, `width`/`height` на логотипах и `RussianDateInput` (`DD.MM.YYYY`, `Escape`, SVG-календарь, `aria-describedby` без вложенных `<label>`, включая поле даты проведения в `ResearchMaterials`).
- Проверки: `node --test frontend/tests/*.test.mjs` (`57 pass / 0 fail / 0 skip`), `npm run build` (`tsc --noEmit && vite build`, 0 ошибок, макс. чанк `351.78 kB`), `check-scope.ps1` (`OK — 101 файл(ов)`), живой браузер (`LLM_PROVIDER=mock`) и headless Chrome CDP (`--lang=en-US`, `360×800`, `390×844`, `768×1024`, `1024×768`, `1280×720`, `1366×900` + узкий split `1280×720`/`1024×768`): `scrollWidth <= innerWidth` (`0` переполнений), `0` консольных ошибок; `LCP` `88–92 ms` (`/login`) и `612–768 ms` (`/projects/:id`), `CLS` `0–0.0128` (`/login`) и `0.0001` на прогретом workspace (`0.2194` фиксировалось при холодном dev-прогреве до кэширования); под `Emulation.setEmulatedMedia('prefers-reduced-motion: reduce')` подтверждены `transitionDuration: 0s` и `animationName: none` включая `::backdrop`; в `--lang=en-US` `RussianDateInput` в Sprints и ResearchMaterials сохраняет `дд.мм.гггг`, `aria-invalid`, `aria-describedby` и откат по `Escape`. Физическая мобильная клавиатура и VPS остаются вне локального прогона.
- Контракты/решения: backend, OpenAPI (`72` операции) и миграции (`0001–0009`) не менялись; без `git commit`/`git push`.
- Дальше: Этап 8+ (SEO / фичи) или ручной коммит накопленного блока в `dev/fullstack`.

## 2026-12-13 — Этап 8: технический SEO под РФ и сквозная сверка Этапов 1–8 — Agent: Antigravity

- Сделано: обновлён `frontend/index.html` (`<html lang="ru">`, `theme-color="#1b1c21"`, OpenGraph `ru_RU`, `twitter:card`, локальные иконки/манифест, JSON-LD `WebApplication`, `0` внешних CDN); добавлен `frontend/src/seo.ts` и подключён в `App.tsx` (динамические `title`, `description`, `robots`, чистый `canonical` + `og:url` + абсолютные `og:image`/`twitter:image`, при этом `/invite` и ошибки не утекают в `canonical`). В `frontend/public/` добавлены `favicon.svg`, `favicon.ico`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `og-cover.png` (`1200×630`), `manifest.webmanifest`, `robots.txt` (`User-agent: *` + `User-agent: Yandex` с дублированием `Disallow` и `Clean-param`), `sitemap.xml` (`7` публичных маршрутов) и `noindex`/`favicon` в `404/500/503.html`. В `frontend/vite.config.ts` и `deploy/` добавлена опциональная подстановка `VITE_SITE_URL`/`DREAMFORGE_DOMAIN` при сборке (`og:image`, `robots.txt`, `sitemap.xml`, JSON-LD `url`). В `deploy/Caddyfile` добавлены `handle` для SEO-файлов и разделены `@public_spa` / `@private_spa` с `header X-Robots-Tag "noindex, nofollow"` на `@private_spa` и `@api` без ослабления CSP/`no-store`.
- Проверки: сквозная сверка Этапов 1–8 — `alembic check` (`0`), `ruff check` (`0`), `mypy` (`73` файла, `0`), `pytest backend/tests` (`236 passed`), `run_evals.py --provider mock` (`10/10 PASS`), `npm run build` (`0`, макс. чанк `351.78 kB`, `0` внешних CDN в `dist/`), `node --test frontend/tests/*.test.mjs` (`61 passed, 0 skipped`), `caddy validate` (`Valid configuration`), `docker compose config --quiet` (`0`), локальная CDP-проверка `dist/` со строгим CSP и `check-scope.ps1` (`OK`).
- Контракты/решения: OpenAPI и схема БД не менялись; до деплоя с доменом (`VITE_SITE_URL`/`DREAMFORGE_DOMAIN`) статика сохраняет относительные пути (`/og-cover.png`, `/sitemap.xml`). Без `git commit` и `git push`.
- Дальше: следующие этапы плана или ручной коммит/выкладка по команде владельца.

## 2026-12-13 — Этап 9: минимальная лестница подсказок в режиме SMARTER (Идея №1) — Agent: Antigravity

- Сделано: в `backend/data/prompts/smarter-v2.txt` добавлена 4-ступенчатая лестница подсказок (вопрос → намёк → аналогия из другой предметной области → готовый `draft` на 4-й неудаче или прямой просьбе с сохранением правил порогов/формулы доли); в `services/trainer.py` и `llm/prompts.py` добавлен точный серверный подсчёт `smarter_consecutive_turns` (останавливается на чужом режиме, `draft_ready` или смене `active_field`) и подсказка ступени `smarter_ladder_step` (только для `mode == "smarter"`, `messages[0]` неизменен); в `agent/runner.py` добавлена страховка `_draft_violation` (разрешает вопрос в `reply` на Ступени 1–3 и ловит «Показать/Покажи готовый вариант» при `draft: null`); в `backend/app/llm/mock.py` реализована детерминированная поддержка 4 сценариев и `quick_reply`; добавлены TDD-тесты в `backend/tests/test_parser.py` и `backend/tests/test_agent_harness.py`.
- Проверки:
  - Детерминированно: `ruff check backend` (`0`), `mypy` (`73` файла, `0`), `run_evals.py --provider mock --cases E01,E02,E03,E04,E05,E06,E07,E08,E11,E12` (`10/10 PASS`), `pytest backend/tests -q` (`239 passed`), `check-scope.ps1` (`OK`).
  - Живой `GigaChat-2-Pro` (8 ходов / 3 диалога в одном потоке): `8/8 HTTP 200`, `repair_triggered=False`; ходы 1–3 (с аналогией библиотеки на 3-м ходе), сброс на 5-м ходе и смена поля `time_bound` на 7-м ходе удержали `draft: null` и `questions: 1`; 4-я неудача без прямой просьбы (ход 4) и прямая кнопка «Показать готовый вариант» (ход 8) вернули `draft` с «вариант для обсуждения» и способом проверки; достаточный ответ (ход 6) зафиксирован в `draft` с `questions: []`. По `R1–R5`: `R1=2`, `R2=2`, `R3=2` (на ходе 3 в примере библиотеки мелькнуло слово «подписку», но общая структура и способ замера даны верно), `R4=н/п` (отказ от черновика не проверялся), `R5=2` (`15–37` слов и `0–1` вопрос).
- Контракты/решения: `system-v2.1.txt`, остальные 9 промптов, UI, схема БД, `AIEnvelope` и `/api/v1` не менялись. Без `git commit` и `git push`.
- Дальше: следующие этапы плана или ручной коммит/выкладка по команде владельца.

## 2026-12-13 — Этап 10: проверяемый след решения («Подтверждённый вклад», Идея №2) — Agent: Antigravity

- Сделано:
  - **Backend (`0` миграций БД):** обратно-совместимо расширены `ArtifactVersionInfo` (`backend/app/schemas/artifact.py`) и запросы `list_versions` / `_load_version` (`backend/app/services/artifact.py`) полями `author_user_id`, `summary`, `cited_source_ids` через `outerjoin` к `User` по `ArtifactVersion.created_by`, к `AiDraft` со строгим условием `AiDraft.status == "applied"` и fallback-чтением `Message.meta_json["cited_source_ids"]`; перегенерирован `contracts/openapi.json` (`test_openapi_snapshot.py` обновлён и зелёный). Автор всегда определяется по применившему (`ArtifactVersion.created_by`), а не по автору сообщения в чате.
  - **Frontend (`DESIGN.md`):** добавлены `frontend/src/api/types.ts` (`ArtifactVersionInfo`, `ArtifactVersionDetail`), `listArtifactVersions` (`frontend/src/api/artifacts.ts`), `DecisionTrail.tsx` / `decisionTrail.css` (компактная read-only карточка «Подтверждённый вклад» без заглушек и скрытых/неприменённых черновиков), фильтр «Все / Мой вклад» в `ArtifactHistory.tsx` / `historyDialog.css`, реактивное отслеживание версий в `useWorkspaceArtifacts.ts` / `WorkspaceContext.tsx` / `Workspace.tsx` / `WorkspacePanel.tsx` / `ProjectOverview.tsx` и слот `decisionTrail` в `Ikr.tsx`, `Smarter.tsx`, `Research.tsx` (`План` и `Анализ`), `Canvas.tsx` и `StoryMap.tsx`.
  - **Тесты:** добавлены 2 backend-теста в `backend/tests/test_artifacts_drafts.py` и `frontend/tests/decision-trail.test.mjs`.
- Проверки: `ruff check backend` (`0`), `mypy --strict` (`73` файла, `0`), `pytest backend/tests -q`, `node --test frontend/tests/*.test.mjs`, `npm run build` (`tsc --noEmit && vite build`, `0` ошибок, макс. чанк `357.43 kB`), `check-scope.ps1` (`OK`), живая браузерная проверка на локальном стенде (`http://127.0.0.1:5173`, `LLM_PROVIDER=mock`, `1366×900` и `390×844`) с двумя участниками (`Участник А` написал в чат, `Участник Б` отклонил и применил черновик с причиной → вкладом отмечен Б, возврат фокуса по `Escape` на кнопку `История`, переключение «Все / Мой вклад», ручная правка А -> Версия 2, `0` консольных ошибок).
- Контракты/решения: обновлены `ArtifactVersionInfo` / `ArtifactVersionDetail` в `contracts/openapi.json` без изменения `ArtifactOut`, без миграций БД и без отдельного портфолио. Без `git commit`, `git push` и деплоя.
- Дальше: следующие этапы плана или ручной коммит/выкладка по команде владельца.

## 2026-12-13 — Этап 11: серверная причина `review_trigger` и прямой переход на Обзоре (Идея №3) — Agent: Antigravity

- Сделано:
  - **Backend (`0` миграций, `0` лишних SQL):** в `backend/app/schemas/project.py` реализован `compute_review_trigger_map` (находит самый свежий и ближайший к цели upstream-этап вдоль `ARTIFACT_REVIEW_CHAIN`), `compute_needs_review_map` переведён на делегирование, в `OverviewModuleOut` добавлено опциональное поле `review_trigger: str | None = None`, перегенерирован `contracts/openapi.json`; `backend/app/agent/tools.py` и схема БД не затронуты.
  - **Frontend (`DESIGN.md`):** в `frontend/src/api/types.ts` и `frontend/src/api/projects.ts` (`OVERVIEW_MODULE_TITLES`, `getOverviewReviewAlert`) добавлено вычисление конкретной серверной причины пересмотра с приоритетом `canvas`, корректной обработкой `research_analysis`/`research_plan`/других модулей и нейтральным фолбэком; в `ProjectOverview.tsx` и `projectOverview.css` блок «Готовность проекта» показывает причину и ровно одну кнопку «Пересмотреть …» при `needs_review=True` и спокойное сообщение без предупреждений, когда все разделы актуальны.
  - **Тесты:** расширены `backend/tests/test_parser.py`, `backend/tests/test_wave2_materials_overview.py` и `frontend/tests/api-integration.test.mjs`.
- Проверки: `ruff format --check backend`, `ruff check backend`, `mypy`, `alembic check`, `pytest backend/tests -q`, `node --test frontend/tests/*.test.mjs`, `npm run build` (`vite build`), `check-scope.ps1` и живая браузерная проверка (`http://127.0.0.1:5173`, `LLM_PROVIDER=mock`, `1366×900`, `390×844`, `360×800`, `0` консольных ошибок, `0` горизонтального скролла).
- Контракты/решения: `OverviewModuleOut` расширен опциональным `review_trigger: str | None = None` в `contracts/openapi.json` без второй системы статусов и без LLM-судьи; без `git commit`, `git push` и деплоя.
- Дальше: следующие этапы плана или ручной коммит/выкладка по команде владельца.

## 2026-12-13 — Этап 12: финальный архитектурный, интеграционный и качественный гейт (Этапы 1–11) — Agent: Antigravity

- Сделано:
  - Проведён финальный гейт по всем изменениям Этапов 1–11 на `dev/fullstack`: проверено точное совпадение [contracts/openapi.json](../../contracts/openapi.json) и `app.openapi()` (`54` путей, `72` операции); добавлен точечный `harness-ratchet` в [backend/app/agent/runner.py](../../backend/app/agent/runner.py) (`_draft_violation`) и TDD-тест в [backend/tests/test_agent_harness.py](../../backend/tests/test_agent_harness.py), чтобы декларативный достаточный ответ студента в продолжающемся диалоге `SMARTER` без глаголов действия не терял `draft` на живой модели.
  - Актуализирована документация ([README.md](../../README.md), [backend/README.md](../../backend/README.md), [frontend/README.md](../../frontend/README.md), [frontend/AGENTS.md](../../frontend/AGENTS.md), [backend/AGENTS.md](../../backend/AGENTS.md), [backend/docs/*](../../backend/docs/backend-architecture-and-plan.md), [backend/data/prompts/README.md](../../backend/data/prompts/README.md), [deploy/README.md](../../deploy/README.md), [ai/*](../../ai/AGENTS.md), [design/AGENTS.md](../../design/AGENTS.md), [docs/management|product/AGENTS.md](../../docs/management/AGENTS.md), дополнение [ADR 0003](../../docs/decisions/0003-frontend-stack.md), локальные `TASK.md` и проектный скил) и нормализованы окончания строк `LF` в 2 файлах (`russianDateInput.css`, `date-input.test.mjs`).
- Проверки:
  - **Backend и миграции:** `ruff check`, `ruff format --check` (`114` файлов), `mypy --strict` (`73` файла), изолированный `alembic upgrade head && alembic check`, `pytest backend/tests -q` (`242 passed`), `run_evals.py --provider mock` (`10/10 PASS`), `hurl --test backend/tests/smoke.hurl` (`20/20`).
  - **Docker / Caddy / SEO:** `docker compose config --quiet`, `docker compose build`, `caddy validate` (`:80` и `demo.example.com`), HTTP-проверка через Caddy (`/api/v1/health`, `/robots.txt`, `/sitemap.xml`, `/favicon.svg`, `/manifest.webmanifest`, `/og-cover.png`, `/login`, `/projects/demo-check` — все `200 OK` с `Cache-Control`, `X-Robots-Tag`, `X-Frame-Options: DENY`, CSP) и `down -v`.
  - **Frontend и 2-аккаунтная репетиция защиты:** `node --test frontend/tests/*.test.mjs` (`68 passed`), `npm run build` (`tsc --noEmit && vite build`, `0` ошибок, макс. чанк `358.10 kB`), сквозная браузерная репетиция защиты на 2 аккаунтах (`Анна Смирнова` + `Борис Кузнецов`, `1366×900`, `LLM_PROVIDER=mock`: регистрация, онбординг, инвайт, лестница SMARTER, материал `R01`, анализ с дословной цитатой и Apply с причиной, Canvas + правка анализа → `review_trigger` + переход и снятие `needs_review`, переключение «Мой вклад / Все», экспорт и `reload`; `0` JS-ошибок, `0` неожиданных HTTP `>= 400`).
  - **Live `GigaChat-2-Pro` (1 поток, после SMARTER-ратчета):** `3/3 HTTP 200` (`2849 ms`, `3651 ms`, `6441 ms`) — SMARTER расплывчатая цель (`draft=None`, `1` вопрос) → конкретная цель (`draft` + Apply А, `author_match_A=True`) → анализ `M01` с дословной цитатой (`repair_triggered=true`, Apply Б, `author_match_B=True`, `canvas_review_trigger="research_analysis"`).
  - **Независимое кросс-ревью и безопасность:** 7-state NUL-delimited скан секретов (`0` утечек, `FORBIDDEN_FILES=[]`, `AGENTS_TRACKED=''`), `security-audit diff-review` (`complete=True`, `gate.cjs` `exit 0` / `0` находок), `@verifier` (`the-ruthless-reviewer`, `model: pro`) `APPROVED` (`0/758` ослабленных ассертов, `0` TS `any`, `0` правок системных файлов), `check-scope.ps1` → `OK`.
- Контракты/решения: OpenAPI (`54` путей, `72` операции) и миграции (`0001–0009`) актуальны; `0` коммитов, `0` `git push` и `0` действий на VPS; `gitleaks`/`semgrep`, физическая мобильная клавиатура/нативная печать и выкладка/почта на production VPS остаются вне локального стенда.
- Нужно от других: ручной коммит и выкладка накопленного блока Этапов 1–12 владельцем на VPS (см. черновик коммита).
- Дальше: выкладка на VPS (`deploy/README.md`) и пилотные прогоны (`14–18.12`) к защите `19.12`.

## 2026-12-13 — VPS приёмка: ratchet `get_materials` clamp (`300..1800`) — Agent: Antigravity

- Сделано — при 15-минутной живой приёмке `GigaChat-2-Pro` на `dreamforge.denislopuhov.ru` выявлено, что для коротких заметок (`chars < 300`) модель подставляет длину заметки (например, `86`) в `get_materials(..., max_chars_per_source=86)` и получает `INVALID_TOOL_ARGS` вплоть до `502 LLM_INVALID_JSON`. В [backend/app/agent/tools.py](../../backend/app/agent/tools.py) (`_GetMaterialsArgs`) добавлен clamp любого `max_chars_per_source >= 1` в диапазон `300..1800` (при `<= 0` по-прежнему `INVALID_TOOL_ARGS`), в [backend/tests/test_agent_harness.py](../../backend/tests/test_agent_harness.py) добавлен регрессионный тест `test_get_materials_clamps_short_and_long_max_chars_per_source`.
- Контракты и решения — схема БД и [contracts/openapi.json](../../contracts/openapi.json) не менялись (`0` миграций).
