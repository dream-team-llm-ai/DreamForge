---
name: DreamForge
description: "ИИ-тренер продуктовой разработки для учебных команд УрФУ (ИРИТ-РТФ) — система визуального оформления Figma 0:1 / 320:3"
colors:
  sidebar-ink: "#1b1c21"
  canvas-bg: "#f3f4f8"
  surface: "#ffffff"
  accent: "#4f46e5"
  accent-hover: "#4338ca"
  accent-soft: "#e0e7ff"
  ink-body: "#1e293b"
  ink-strong: "#0f172a"
  muted: "#64748b"
  on-dark-muted: "#94a3b8"
  border: "#e2e8f0"
  danger: "#b91c1c"
typography:
  display:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 400
    lineHeight: 1.25
    letterSpacing: "0em"
  headline:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 400
    lineHeight: 1.333
    letterSpacing: "0em"
  title:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0em"
  body:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.428
    letterSpacing: "0em"
  label:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 500
    lineHeight: 1.385
    letterSpacing: "0em"
rounded:
  sm: "6px"
  md: "8px"
  lg: "12px"
  pill: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "32px"
  control: "44px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
    height: "{spacing.control}"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
    textColor: "{colors.surface}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-body}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
  input-field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-body}"
    rounded: "{rounded.md}"
    padding: "0 14px"
    height: "{spacing.control}"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-body}"
    rounded: "{rounded.lg}"
    padding: "32px"
  support-header:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-body}"
    height: "48px"
    padding: "0 16px 0 32px"
  cookie-banner:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-body}"
    rounded: "{rounded.lg}"
    padding: "14px 16px"
---

# Design System: DreamForge

> [!NOTE]
> **Назначение файла:** Источник истины визуальной системы DreamForge по макетам Figma `0:1` и `320:3` (строго режим Refinement — без редизайна, тёмной темы и внешних CDN-шрифтов). Нормативные значения заданы в CSS-токенах [styles.css](frontend/src/styles.css), [accountMenu.css](frontend/src/accountMenu.css) и [workspace.css](frontend/src/workspace/workspace.css).

## Overview

**Creative North Star: "Спокойный академический верстак"**

DreamForge — учебный AI-native сервис сопровождения продуктовой разработки (PDLC) для студенческих команд УрФУ (ИРИТ-РТФ). Интерфейс строится вокруг чёткой светлой рабочей поверхности с контрастной тёмной левой панелью бренда/навигации и сдержанным индиго-акцентом.

Система работает строго в двух режимах поверхностей:

- **Operate** — экраны входа, регистрации, восстановления пароля, приглашения в команду, списка проектов, создания проекта, онбординга, глобального поиска, уведомлений, администрирования и рабочее пространство `320:3`. Приоритет: быстрая сканируемость, предсказуемые контролы высотой `44px`, чёткие состояния фокуса/ошибки/загрузки.
- **Read** — страницы FAQ (`/faq`), правовых документов (`/terms`, `/privacy`, `/consent`, `/cookies`), экспорта проекта (`/projects/:id/export`) и встроенной теории. Приоритет: комфортная длина строки (`65–68ch`), достаточный межстрочный интервал, спокойная иерархия заголовков и чистая печатная версия.

**Ключевые инварианты:**
- **Строгий Refinement:** цветовая палитра Figma `0:1` / `320:3`, светлая тема и композиция экранов сохраняются без редизайна.
- **Нулевые внешние зависимости (РФ):** ноль внешних CSS/шрифтовых CDN — используется локальный `@fontsource/inter` и встроенные SVG-иконки.
- **Честные состояния:** явные пустые состояния, алерты, disabled/busy-индикация и сохранение клавиатурного маршрута.

## Colors

Сдержанная светлая палитра с единственным первичным индиго-акцентом и графитовой навигационной опорой.

### Primary
- **Indigo Accent** (`#4f46e5`): основные кнопки действий (`Войти`, `Зарегистрироваться`, `Найти`, `Печать или сохранение в PDF`), активные табы и встроенные ссылки в текстах.
- **Indigo Hover** (`#4338ca`): состояние наведения первичной кнопки и текст инициалов в светлом аватаре поверх `accent-soft`.
- **Indigo Soft** (`#e0e7ff`): фон круглого аватара, выделения текста (`::selection`) и мягких индикаторов.

### Neutral
- **Graphite Sidebar** (`#1b1c21`): левая колонка авторизации (`.intro`), боковая панель рабочего пространства `320:3` и блок преимуществ создания проекта (`.project-benefits`).
- **Canvas Background** (`#f3f4f8`): основной фон страницы вне карточек.
- **Pure Surface** (`#ffffff`): фон карточек, полей ввода, таблиц, верхней шапки (`.project-header`), поповеров и модальных окон.
- **Strong Ink** (`#0f172a`): заголовки `h1`/`h2`, активные элементы и основной текст в рабочем пространстве.
- **Body Ink** (`#1e293b`): основной текст форм, списков, таблиц и документов.
- **Slate Muted** (`#64748b`): поясняющий текст, подписи дат, вторичные кнопки возврата и иконки.
- **On-Dark Muted** (`#94a3b8`): вторичный текст на графитовом фоне `#1b1c21` с достаточным контрастом.
- **Hairline Border** (`#e2e8f0`): рамки `1px` у карточек, полей ввода, разделителей шапки и таблиц.

### Semantic
- **Error Danger** (`#b91c1c`): обводка невалидных полей, сообщения `role="alert"` и деструктивные действия (выход, удаление аккаунта).

### Named Rules
**The One Accent Rule.** Индиго `#4f46e5` используется только для главного целевого действия экрана, индикатора фокуса и текстовых ссылок; вторичные действия и ссылки возврата используют нейтральные границы и приглушённый текст.

## Typography

**Body & UI Font:** `Inter` (локальные файлы `@fontsource/inter`, fallback `system-ui, sans-serif`; закреплён макетом Figma `0:1`).

**Character:** Одна универсальная гарнитура во всём интерфейсе для стабильной кириллицы, предсказуемого переноса и числовых таблиц.

### Hierarchy
- **Display** (`400`, `1.875rem` / `30px`, line-height `1.25`): заголовок на графитовой панели авторизации (`От идеи до продукта вместе с ИИ-тренером`).
- **Headline** (`400`, `1.5rem` / `24px`, line-height `1.333`): заголовки `h1` и `h2` в формах входа/регистрации и на карточках вспомогательных экранов.
- **Title** (`600`, `1.25rem` / `20px`, line-height `1.4`): подзаголовки крупных секций, шагов онбординга и заголовка экспорта.
- **Body** (`400`, `0.875rem` / `14px`, line-height `1.428`, в Read-режиме до `14.5px` / `23px`): основной текст карточек, FAQ и правовых документов (`max-width: 65–68ch`, `text-wrap: pretty`).
- **Label** (`500`, `0.8125rem` / `13px`, line-height `1.385`): подписи полей, элементы навигации и кнопки шапки.

### Named Rules
**The Tabular Data Rule.** Счётчики, таблицы токенов, даты в уведомлениях и админке используют `font-variant-numeric: tabular-nums` для ровных колонок.

## Layout

- **Auth Split (Desktop `>= 768px`):** двухколоночная сетка `grid-template-columns: minmax(320px, 38.75%) minmax(0, 1fr)` и `min-height: 100dvh`. Левая графитовая панель (`.intro`) всегда доходит до нижнего края окна независимо от наличия баннера cookie.
- **Auth Mobile (`<= 767px`):** одноколоночная сетка с компактным верхним тёмным блоком бренда и формой под ним; баннер cookie располагается статично после `.registration` без перекрытия кнопок и без сдвига заголовка.
- **Support Pages Container:** единая обёртка `.project-page` (верхняя шапка `.project-header` высотой `48px` + `.project-main` с адаптивными отступами). Карточки чтения и поиска ограничены `min(100%, 760px)`, экспорт — `min(100%, 960px)`, администрирование — `min(100%, 1060px)`.
- **Responsive Breakpoints:** `1023px` (touch-таргеты `44px` при `pointer: coarse`), `840px` (перестроение блока создания проекта), `767px` (мобильный стек авторизации и отступы), `519px` (переключение `.legal-links` в `.support-card` на 2 ряда `.legal-links-row`), `480px` (сужение аватара и меню аккаунта).

## Elevation & Depth

Система плоская по умолчанию: слои разделяются контрастом фона (`#f3f4f8` vs `#ffffff`) и тонкой рамкой `1px solid #e2e8f0`, без декоративных теней на карточках.

### Shadow Vocabulary
- **Overlay Popover / Cookie Banner** (`box-shadow: 0 10px 28px rgb(15 23 42 / 14%)` и `0 12px 32px rgb(15 23 42 / 14%)`): только для всплывающих меню и плавающего уведомления о cookie на десктопе.
- **Modal Dialog** (`box-shadow: 0 18px 42px rgb(15 23 42 / 18%)`): для нативных `<dialog>` с полупрозрачным `::backdrop` (`rgb(15 23 42 / 42%)`).

### Named Rules
**The Flat-By-Default Rule.** Карточки страниц, формы и панели инструментов в покое не имеют `box-shadow` — тень допускается только для слоёв, парящих над основным содержимым.

## Shapes

- **Controls & Inputs (`8px` / `--radius`):** поля ввода, текстовые области, основные кнопки и блоки уведомлений/предупреждений.
- **Compact Buttons & Links (`6px`):** компактные действия в шапке (`.header-action`, `.header-nav-link`) и кнопки возврата (`.support-back-link`).
- **Cards & Dialogs (`12px`):** карточки вспомогательных страниц, модальные окна, баннер cookie и панель действий экспорта.
- **Pills & Avatars (`9999px`):** аватары пользователей, триггер меню аккаунта и компактные статусные метки.
- **Full Borders Over Side Bars:** информационные блоки (включая `.legal-document-meta`) используют полную рамку `1px` с мягким фоном, без односторонней акцентной полосы сбоку.

## Components

### Buttons
- **Primary (`.primary-button`):** фон `#4f46e5`, текст `#ffffff`, высота `44px` (`--control-height`), скругление `8px`; hover `#4338ca`, active `scale(0.97)`. Внутри форм поиска и панели экспорта ширина адаптируется к содержимому, а не растягивается на всю ширину экрана.
- **Secondary / Back Links (`.support-secondary-link`, `.support-back-link`):** нейтральная кнопка/ссылка с иконкой `←` (`project-back.svg`) единого вида в верхней части вспомогательных карточек; на hover фон `#f1f5f9`/`#f8fafc` и текст `#0f172a`.
- **Text Action (`.text-button`):** без рамки, цвет `#4f46e5`, чёткий `:focus-visible` (`2px solid #4f46e5`, `outline-offset: 3px`).

### Inputs & Hints
- **Field (`.field`):** высота `44px`, рамка `1px solid #e2e8f0`, `caret-color: #4f46e5`, ошибка подчёркивается `#b91c1c` с живым сообщением `role="alert"`.
- **Hints (`.field-hint`, `.search-hint`):** спокойный приглушённый текст `12.5–13px` в `#64748b` без лишних рамок.

### Support Header & Account Menu
- **Compact Header (`.project-header`):** единая белая полоса `48px` сверху для всех авторизованных и вспомогательных страниц (левый бренд-ссылка на `/projects`, справа — ссылка поиска, публичная кнопка «Войти» или `AccountMenu`).
- **AccountMenu (`.account-menu-popover`):** ширина `272px` (`max-width: calc(100vw - 24px)`), перенос длинных email через `overflow-wrap: anywhere`, пункты с ровным выравниванием и встроенным `ExternalLinkIcon` для ссылок в новой вкладке.

### Disclosure / FAQ, Legal TOC & Empty States
- **FAQ (`<details>` / `<summary>`):** семантическое клавиатурное раскрытие (`ArrowDown` / `ArrowUp` / `Home` / `End` между `<summary>`, `Enter` / `Space` для раскрытия) с кастомным SVG-chevron (`16×16`, поворот на `180deg` при `[open]`) вместо нативного чёрного треугольника браузера; верхние позиции занимают частые сценарии команды и тренера.
- **Legal TOC (`.legal-toc` + `LegalReturnActions`):** для длинных правовых документов (`terms`, `privacy`, `consent`) в режиме `Read` выводится спокойная плоская панель оглавления с якорными ссылками (`scroll-margin-top: 64px`) и единым блоком возврата внизу (`Вернуться к входу`/`К регистрации`/`К проектам` + `Наверх`).
- **Projects List (`ProjectsList.tsx`):** демопроект выделяется спокойным индиго-бейджем `Демопроект` и мягкой границей `#c7d2fe`, панель `.projects-toolbar` даёт счётчик (`tabular-nums`) и сортировку (`Сначала обновлённые` / `По названию (А–Я)`), статусы явно различают `Рабочая область` и `Нужен онбординг` (`#fef3c7` / `#92400e`).
- **Empty States (`.notifications-empty`, `.search-empty`, `.projects-empty`):** сдержанная карточка с нейтральной иконкой, ясным заголовком и полезным следующим действием.

### Export Bar & Print
- **Export Toolbar (`.export-actions`):** отдельная компактная панель над документом (`К проекту` слева, компактная кнопка `Печать или сохранение в PDF` с SVG-иконкой принтера справа) и спокойная легенда готовности (`Содержимое сохранено · разделы с пометкой «Требуется пересмотр» нуждаются в проверке командой`). При `@media print` шапка, панель действий и баннер cookie полностью скрываются, настроены `break-inside: avoid` для строк таблиц/карточек, `break-after: avoid` для заголовков, `orphans: 3; widows: 3`, перенос длинных строк (`overflow-wrap: anywhere; word-break: break-word; hyphens: auto`) и печатные границы таблиц (`#475569`).

### Workspace `320:3`, Forms, Admin & Search (Stage 3 & P2–P4 Refinement)
- **Active Tab & Open Tabs Menu:** активная вкладка (`.workspace-tab--active`) сохраняет полное читаемое имя (`min-width: max-content`), неактивные вкладки в узкой панели плавно сжимаются; кнопка `.workspace-tabs-list-trigger` открывает меню `.workspace-tabs-menu` с полными названиями всех вкладок панели и явным пунктом «Переместить сюда» / подписями «Левая панель» и «Правая панель» (закрывается по `Escape` и внешнему `pointerdown`).
- **Save Status, ИКР 6.2 & Progressive Disclosure:** длинные формы ИКР и Плана исследования показывают реактивный статус сохранения `.artifact-save-status` (`Сохраняется…` / `Сохранено` / `Ошибка сохранения`) рядом с полями; в `Ikr.tsx` шаги `1 → 2` соединены видимым `.ikr-step-connector` и добавлена необязательная мягкая подсказка фокуса на эффект пользователя (без блокировки сохранения), в `Research.tsx` необязательные/второстепенные секции свёрнуты по умолчанию в `<details class="research-collapsible">` с кастомным SVG-chevron и маркером «нужно заполнить», а сверху вынесен ориентир следующего шага.
- **SMARTER Honesty, Sprints Launch & Narrow Trainer (`DRAFT_STALE` + `TrainerStyle`):** в `Smarter.tsx` разделены счётчик заполненности (`Заполнено N из 7 полей`) и не-зелёная оценка команды (`Качество цели проверяет команда (заполненность ≠ оценка)`), добавлен свёрнутый сводный просмотр заполненных критериев; в `Sprints.tsx` условия запуска вынесены рядом с кнопкой в `.sprints-launch-group`, а длинные ошибки изолированы в `.sprints-alerts`; на узкой панели Тренера (`<= 440px`) ответ, дословные цитаты и `ProposalCard` (`Применить`) идут до свёрнутых `<details class="trainer-steps">`, а при `409 DRAFT_STALE` кнопка `Применить` блокируется, показываются версии `base -> current` и кнопка «Пересобрать по последней версии». Под шапкой диалога ([Trainer.tsx](frontend/src/workspace/Trainer.tsx) / [trainer.css](frontend/src/workspace/trainer.css)) размещён 3-позиционный сегментный переключатель `role="radiogroup"` (`Авто` / `Тренер` / `Консультант`, клавиатура `ArrowLeft`/`ArrowRight`/`Home`/`End` без модификаторов, `>= 44px` на `pointer: coarse`, `0` переполнения на `369px` и `390px`).
- **Admin Separation & Search Unfinished State:** в `Admin.tsx` / `AdminMetrics.tsx` разведены вкладки `Наблюдение и статистика` (активна по умолчанию) и `Действия с последствиями` (`.admin-caution-banner`), а `formatTokenUsageCell` различает фактический `0 / 0` и `Нет замера (до учёта токенов)`. В `Search.tsx` недоступные из-за незавершённого онбординга материалы/артефакты/задачи явно помечаются бейджем `Онбординг не завершён` и ведут на `/projects/:id/onboarding`.

### Overview Priority, ImpactMap & Canvas Review (Stage 4)
- **Приоритет статуса на Обзоре (`P2 #05`):** в строке маршрута [ProjectOverview.tsx](frontend/src/workspace/ProjectOverview.tsx) при `needs_review: true` выводится только приоритетный бейдж `Нужно пересмотреть` (`.overview-review-badge`) и спокойная подпись `.overview-tool-note` (`Заполнено ранее — обновился «...»`), без одновременного конкурирующего бейджа `Готово` и без сброса `phase.done`.
- **Карта последствий (`ImpactMap`, Идея 6.1):** компактный read-only блок [ImpactMap.tsx](frontend/src/workspace/ImpactMap.tsx) / [impactMap.css](frontend/src/workspace/impactMap.css) внутри карточки готовности Обзора (`.impact-map--overview`) и внизу вкладки «Анализ» (`.impact-map--analysis`) связывает кликабельные чипы источников (`R01`/`M02`), решение и причину последней подтверждённой версии анализа и прямые кнопки перехода к затронутым разделам (`needs_review: true`), перестраиваясь в 1 колонку при ширине `<= 520px` с `44px` touch-таргетами.
- **Пересмотр Lean Canvas (Human-in-the-Loop) и «Собрать Canvas с ИИ»:** в [Canvas.tsx](frontend/src/workspace/Canvas.tsx) / [canvas.css](frontend/src/workspace/canvas.css) в шапке добавлено первичное действие `.canvas-assemble-btn` **«Собрать Canvas с ИИ»** (WCAG 2.5.3 `aria-label`, `disabled`/`aria-busy`, `>= 44px` при `pointer: coarse`), которое сохраняет ручные правки и через `open-trainer-beside` открывает тренера рядом для полной сборки 9 блоков; при `needs_review: true` показываются спокойный баннер `.canvas-review-banner` с причиной из `review_trigger`, подсветка `Сверить сначала` (`.canvas-block--review-focus`) на 3 стартовых блоках (`Проблема`, `Уникальное ценностное предложение`, `Сегменты клиентов`) и кнопка ручного подтверждения актуальности без автоперезаписи текста.

### Backlog Action Menu & «Задание для агента» Modal (Stage 5)
- **Шапка и метаданные (`.backlog-modal-header--brief` + `.backlog-brief-meta`):** видимый пункт меню строки и заголовок диалога в [Backlog.tsx](frontend/src/workspace/Backlog.tsx) / [backlog.css](frontend/src/workspace/backlog.css) используют русское название **«Задание для агента»**, а `Формат AgentBrief` вместе со статусом и исполнителем выведены в компактную оборачиваемую строку `.backlog-brief-meta` под `<h2>`, не сжимая заголовок на `390px`.
- **Ручной цикл и приёмка владельцем:** блок `.backlog-brief-cycle-box` честно фиксирует запуск внешнего ИИ-агента **вне DreamForge** и отображает 3-шаговый цикл (`.backlog-brief-cycle`), список критериев оформлен в интерактивный чеклист `.backlog-brief-checklist` (`.backlog-brief-check`, `>= 44px` при `pointer: coarse`), а блок приёмки `.backlog-brief-acceptance` переводит задачу в `in_progress`/`done` через `expected_version` с обработкой `409 BACKLOG_VERSION_CONFLICT`.
- **Возврат фокуса `<details>` + `<dialog>`:** [dialogFocus.ts](frontend/src/dialogFocus.ts) исключает `document.body`/`document.documentElement` и скрытые кнопки внутри закрытого `details:not([open])` (оставляя `<summary>` фокусируемым), а меню `.backlog-action-menu` поддерживает `ArrowUp`/`ArrowDown` и `Escape` со строгим возвратом фокуса на `<summary>`.

### Retro Promises Verification Section (Stage 6)
- **Обещания прошлых ретроспектив (`.team-reviews-promises-box`):** при открытии или создании встречи типа `retro` в [TeamReviews.tsx](frontend/src/workspace/TeamReviews.tsx) / [teamReviews.css](frontend/src/workspace/teamReviews.css) над секциями встречи отображается компактная карточка (без графиков тенденций по одному спринту): в открытом состоянии с тёплым контуром (`#fffbeb` / `#fde68a`), а при закрытии всех обещаний (`openPromisesCount === 0`) — со спокойным модификатором `.team-reviews-promises-box--done` (`#f8fafc` / `#bbf7d0`), поднимающая открытые улучшения предыдущих Retro (`#fef3c7`/`#92400e` «Открыто») и подтверждённые в текущем Retro (`.team-reviews-promise-card--done` `#f0fdf4`/`#15803d` «Выполнено»).
- **Подтверждение с наблюдением об эффекте и A11y:** поле `Наблюдение об эффекте` связано по `aria-describedby` с подсказкой и возможным алертом ошибки, кнопка `.team-reviews-promise-confirm` (`>= 44px` на `@media (pointer: coarse)`) требует непустого наблюдения, сохраняет `status`, `outcome_note`, `verified_in_review_id` и `verified_at` через `expected_version` (обработка `409 REVIEW_VERSION_CONFLICT`) и синхронно отражает статус + наблюдение в списке `.team-reviews-improvement-status-row`.

### Personal Recap Card («Что изменилось для меня», Stage 7)
- **Спокойная персональная карточка (`.overview-recap`):** в [ProjectOverview.tsx](frontend/src/workspace/ProjectOverview.tsx) / [projectOverview.css](frontend/src/workspace/projectOverview.css) карточка рендерится только при `has_personal_updates === true` и совпадении `project_id`, на ровной поверхности `#f8fafc` с равномерной рамкой `1px solid var(--border)` (без `border-left: 3px`, без конкуренции с `.overview-recommendation` и без дублирования «Подтверждённого вклада»).
- **Компактная связка и адаптив (`390px`):** строка решения коллеги с кликабельной ссылкой на раздел + источниками + сокращённой причиной/итогом (`<= 180` символов), строка своей приоритетной задачи или обещания ретро и кнопка перехода `.overview-recap-cta` к первому шагу в Бэклоге или Встречах (`min-height: 44px` на `@media (pointer: coarse)`, полная ширина при `@container (max-width: 380px)`).

### Decision Card Markdown Export («Память решений», Stage 8)
- **Плоская панель экспорта (`.history-export-bar`):** внутри предпросмотра подтверждённой версии [ArtifactHistory.tsx](frontend/src/workspace/ArtifactHistory.tsx) / [historyDialog.css](frontend/src/workspace/historyDialog.css) размещается ровный блок `#f8fafc` с равномерной рамкой `1px solid var(--border)` (без `border-left: 3px` и `box-shadow`), двумя вторичными кнопками `.history-secondary-btn` («Скачать карточку (.md)» и «Копировать Markdown»), живым статусом `role="status"` и галочкой «Указать имя участника (без email)» (`>= 44px` на `@media (pointer: coarse)`, `:focus-visible` `2px solid var(--accent)`), если очищенное имя автора не пустое.
- **Приватный 5-секционный формат ([decisionCardExport.ts](frontend/src/workspace/decisionCardExport.ts)):** собирает `# Карточка решения` (1. Что предполагали по диффу `v-1`, 2. На какой материал опирались по обезличенным кодам `M01`/`R02`, 3. Что изменили, 4. Почему согласились, 5. Что ещё требует проверки) с маскированием email (`[email скрыт]`) и без выгрузки сырых интервью или черновиков.

### Workspace Live Search (Stage 8.5)
- **Живой поиск в шапке рабочего пространства ([WorkspaceSearch.tsx](frontend/src/workspace/WorkspaceSearch.tsx) / [workspaceSearch.css](frontend/src/workspace/workspaceSearch.css)):** в `AppHeader` (`searchSlot` в [ui.tsx](frontend/src/ui.tsx)) вместо внешней ссылки `/search` рендерится поле `role="combobox"` + выпадающий поповер `role="listbox"` в палитре Figma (`#ffffff`, `#f8fafc`, `#e2e8f0`, `--accent`, `--accent-soft`, `--radius-md: 8px`) со ссылкой «Искать по всем проектам» внизу, поддержкой `Ctrl/Cmd+K`, `ArrowDown`/`ArrowUp`/`Enter`/`Escape` и безопасной подсветкой `<mark>` через React-сегменты (без `dangerouslySetInnerHTML`).
- **Мобильный триггер (`<= 768px`) и автопрокрутка:** на узких экранах поле сворачивается в компактную кнопку-лупу (`44×44px` на `@media (pointer: coarse)`) с фиксированным поисковым оверлеем без горизонтального переполнения (`scrollWidth <= innerWidth`); переход к найденной цели раскрывает `<details>` / критерии `SMARTER`, скроллит к якорю (`[data-search-field]` / `#search-item-*`), подсвечивает рамку `.workspace-search-highlight` на `1.2 с` и отключает анимацию/плавную прокрутку при `@media (prefers-reduced-motion: reduce)`.

### Auth & Cookie Banner
- **Unified Auth Column (`.registration-content`):** единая ширина `min(100%, 400px)` для входа, регистрации, восстановления пароля и принятия приглашения; сбалансированная 2-рядная сетка `.legal-links` (`.legal-links-row`: 2 + 3 ссылки, `min-height/min-width: 44px` на `@media (pointer: coarse)` без одинокой ссылки `FAQ`), подсказка про допустимую почту под `#email` и прямой путь на `/faq` + контакт организатора в восстановлении пароля.
- **Cookie Banner (`.cookie-notice`):** на десктопе (`>= 768px`) закреплён в левом нижнем углу поверх тёмной панели с ограничением ширины левой колонки, не меняет геометрию `.intro` и не сдвигает заголовок до и после нажатия «Понятно».

## Do's and Don'ts

### Do:
- **Do** сохранять палитру Figma `0:1` / `320:3` (`#1b1c21`, `#f3f4f8`, `#ffffff`, `#4f46e5`, `#4338ca`, `#e0e7ff`, `#1e293b`, `#0f172a`, `#64748b`, `#e2e8f0`) на всех экранах.
- **Do** использовать общие компоненты (`AppHeader`, `SupportPageLayout`, `BackLink`, `ExternalLinkIcon`) для всех вспомогательных страниц.
- **Do** использовать встроенные SVG-иконки с `aria-hidden="true"` вместо текстовых глифов/стрелок и нативных маркеров `<details>`.
- **Do** сохранять доступный контраст, видимый `:focus-visible` и цели нажатия `>= 44px` на touch-устройствах.

### Don't:
- **Don't** включать тёмную тему или менять цветовую схему, шрифт `Inter` и базовые радиусы (`8px` / `12px`).
- **Don't** подключать внешние CDN для шрифтов, стилей или иконок (нарушает ограничения РФ и CSP).
- **Don't** использовать односторонние акцентные полосы (`border-left: 3px`) на прямоугольных блоках или растягивать кнопки экспорта/поиска на всю ширину страницы.
- **Don't** оставлять нестилизованные браузерные ссылки по умолчанию внутри форм авторизации и вспомогательных страниц.

## Motion, Responsive Split & Accessibility

- **Composite-only 60fps Motion:** анимации используют только `transform` и `opacity` (без `transition: all`, без анимации `width`/`height`/`top`/`left`/`margin`/`padding`/`box-shadow`/`max-height`/`flex`, включая `@keyframes`, и без `:hover` transforms) и существующие кривые `--ease-out`, `--ease-in-out`, `--ease-drawer` с длительностями `--dur-press/fast/ui/modal`; внешние обновления блоков `Lean Canvas` (`diffCanvasUpdatedBlocks` в [Canvas.tsx](frontend/src/workspace/Canvas.tsx)) подсвечиваются через `.canvas-block--updated::after` (`1050ms`, только `opacity`, без CLS); индикатор ожидания тренера `.trainer-thinking::before` использует спокойную пульсацию точки без мигания текста.
- **Top-layer & Origin-aware Popovers:** все 4 `<dialog>` (`dialog.backlog-dialog`, `.history-modal`, `.team-modal`, `.account-settings-dialog`) поддерживают вход и выход через `@starting-style` + `overlay` + отдельное свойство `transition-behavior: allow-discrete`; поповеры и меню (`.workspace-menu`, `.workspace-tabs-menu`, `.workspace-search-popover`, `.account-menu-popover`, `.backlog-action-menu`) раскрываются от своего триггера (`transform-origin`); уведомление cookie (`.cookie-notice`) мягко появляется через `@starting-style`.
- **Reduced Motion:** `@media (prefers-reduced-motion: reduce)` полностью отключает движение и переходы (`animation: none; transition: none;`, включая `::backdrop`, `.canvas-block--updated::after`, `.trainer-thinking::before`, модули `sprints.css`/`teamReviews.css`) без хаков вроде `0.01ms`.
- **Responsive & Narrow Split (`>= 340px`):** при ширине дочерней split-панели менее `MIN_SPLIT_PANE_PX = 340px` рабочее пространство чисто переходит в режим переключения «Артефакт / Тренер» (`shouldCollapseSplitPanels`) с синхронным переносом фокуса (`useLayoutEffect`) на активную кнопку переключателя и возвратом на `[role="separator"]` при восстановлении двух панелей; заголовок и карточки сохраняют `0` горизонтального переполнения на `360–1920px`.
- **WCAG AA Contrast, Touch Targets & Dates:** приглушённые подписи на сером фоне `#f3f4f8`/`#f1f5f9` используют `#475569` (`>= 6.8:1`), янтарные бейджи/предупреждения — `#92400e` (`6.37:1`), плейсхолдеры — `#64748b` (`>= 4.55:1`); интерактивные контролы при `@media (pointer: coarse)` (включая `.trainer-style-option`, `.trainer-overview-btn` и `.workspace-search-input-wrap`/`.workspace-search-clear`/`.workspace-search-mobile-close`) имеют размер не менее `44×44px` и перекрывают базовые правила; `RussianDateInput` использует однозначный формат `ДД.ММ.ГГГГ` (сброс несохранённого/ошибочного ввода по `Escape`, `aria-describedby` и SVG-кнопка календаря) без изменения серверного формата `YYYY-MM-DD`.
