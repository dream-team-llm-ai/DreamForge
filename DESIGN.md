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
- **Responsive Breakpoints:** `1023px` (touch-таргеты `44px` при `pointer: coarse`), `840px` (перестроение блока создания проекта), `767px` (мобильный стек авторизации и отступы), `480px` (сетка `2×2` правовых ссылок под формой и сужение аватара/меню).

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

### Disclosure / FAQ & Empty States
- **FAQ (`<details>` / `<summary>`):** семантическое клавиатурное раскрытие с кастомным SVG-chevron (`16×16`, поворот на `180deg` при `[open]`) вместо нативного чёрного треугольника браузера.
- **Empty States (`.notifications-empty`, `.search-empty`):** сдержанная карточка с нейтральной иконкой, ясным заголовком и полезным следующим действием.

### Export Bar & Print
- **Export Toolbar (`.export-actions`):** отдельная компактная панель над документом (`К проекту` слева, компактная кнопка `Печать или сохранение в PDF` с SVG-иконкой принтера справа). При `@media print` шапка, панель действий и баннер cookie полностью скрываются.

### Auth & Cookie Banner
- **Unified Auth Column (`.registration-content`):** единая ширина `min(100%, 400px)` для входа, регистрации, восстановления пароля и принятия приглашения; центрированный ряд правовых ссылок `.legal-links` (`2×2` + центр на `<= 480px`).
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

- **Composite-only 60fps Motion:** анимации используют только `transform` и `opacity` (без `transition: all`, без анимации `width`/`height`/`top`/`left`/`margin`/`padding`/`box-shadow`/`max-height`/`flex`, без `:hover` transforms) и существующие кривые `--ease-out`, `--ease-in-out`, `--ease-drawer` с длительностями `--dur-press/fast/ui/modal`.
- **Top-layer & Origin-aware Popovers:** все 4 `<dialog>` (`dialog.backlog-dialog`, `.history-modal`, `.team-modal`, `.account-settings-dialog`) поддерживают вход и выход через `@starting-style` + `overlay` + отдельное свойство `transition-behavior: allow-discrete`; меню строки бэклога `.backlog-action-menu` раскрывается от правого (или левого на узкой карточке) триггера; уведомление cookie (`.cookie-notice`) мягко появляется через `@starting-style`.
- **Reduced Motion:** `@media (prefers-reduced-motion: reduce)` полностью отключает движение и переходы (`animation: none; transition: none;`) без хаков вроде `0.01ms`.
- **Responsive & Narrow Split (`>= 340px`):** при ширине дочерней split-панели менее `MIN_SPLIT_PANE_PX = 340px` рабочее пространство чисто переходит в режим переключения «Артефакт / Тренер» (`shouldCollapseSplitPanels`) с синхронным переносом фокуса (`useLayoutEffect`) на активную кнопку переключателя и возвратом на `[role="separator"]` при восстановлении двух панелей; заголовок и карточки сохраняют `0` горизонтального переполнения на `360–1920px`.
- **WCAG AA Contrast, Touch Targets & Dates:** приглушённые подписи на сером фоне `#f3f4f8`/`#f1f5f9` используют `#475569` (`>= 6.8:1`), янтарные бейджи/предупреждения — `#92400e` (`6.37:1`), плейсхолдеры — `#64748b` (`>= 4.55:1`); интерактивные контролы при `@media (pointer: coarse)` имеют размер не менее `44×44px`; `RussianDateInput` использует однозначный формат `ДД.ММ.ГГГГ` (сброс несохранённого/ошибочного ввода по `Escape`, `aria-describedby` и SVG-кнопка календаря) без изменения серверного формата `YYYY-MM-DD`.
