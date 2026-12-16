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
> **Назначение файла:** Канон визуальной системы DreamForge по макетам Figma `0:1` / `320:3` (строго Refinement — без редизайна, тёмной темы и внешних CDN). CSS-токены: [styles.css](frontend/src/styles.css), [accountMenu.css](frontend/src/accountMenu.css), [workspace.css](frontend/src/workspace/workspace.css).

## Overview

**Creative North Star: «Спокойный академический верстак»** — светлая рабочая поверхность (`#f3f4f8` / `#ffffff`) с контрастной графитовой навигацией (`#1b1c21`) и единственным индиго-акцентом (`#4f46e5`).

- **Operate:** авторизация, приглашения, проекты, онбординг, поиск, уведомления, админка и рабочее пространство `320:3`. Высота контролов `44px`, чёткие состояния фокуса/ошибки/загрузки.
- **Read:** FAQ (`/faq`), правовые документы (`/terms`, `/privacy`, `/consent`, `/cookies`), экспорт (`/projects/:id/export`) и теория (`65–68ch`, `text-wrap: pretty`, чистая печатная версия).
- **Инварианты РФ:** `0` внешних CDN (локальный `@fontsource/inter` и встроенные SVG), без тёмной темы, явные пустые состояния и полная клавиатурная доступность.

## Colors & Typography

- **Primary:** `#4f46e5` (главные кнопки, активные табы, ссылки, фокус), hover `#4338ca`, мягкий фон `#e0e7ff`. *Правило одного акцента:* вторичные кнопки и ссылки возврата нейтральны.
- **Neutral:** `#1b1c21` (`.intro`, сайдбар `320:3`, `.project-benefits`), `#f3f4f8` (фон), `#ffffff` (карточки/шапка/поповеры/диалоги), `#0f172a` (заголовки), `#1e293b` (основной текст), `#64748b` (подсказки/вторичный текст), `#94a3b8` (текст на `#1b1c21`), `#e2e8f0` (рамки `1px`).
- **Semantic:** `#b91c1c` (ошибки, `role="alert"`, деструктивные действия).
- **Typography (`Inter`):** Display `30px/400`, Headline `24px/400`, Title `20px/600`, Body `14px/400` (`Read` до `14.5px`), Label `13px/500`. Числовые счётчики, даты и таблицы используют `font-variant-numeric: tabular-nums`.

## Layout, Elevation & Shapes

- **Auth (`>= 768px` / `<= 767px`):** сетка `minmax(320px, 38.75%) minmax(0, 1fr)`, `min-height: 100dvh`; `.cookie-notice` на десктопе в левом нижнем углу, на мобильных — статично после формы без сдвига заголовка; форма `min(100%, 400px)`, 2-рядная сетка `.legal-links` (`2 + 3` без одинокого `FAQ`).
- **Support Pages:** `.project-header` (`48px`) + `.project-main`, ширина карточек `760px` (поиск/чтение), `960px` (экспорт), `1060px` (админка). Брейкпоинты: `1023px`, `840px`, `767px`, `519px`, `480px`.
- **Flat-By-Default:** карточки в покое без `box-shadow` и без `border-left: 3px` — разделение фоном и рамкой `1px solid #e2e8f0`. Тень только на поповерах/cookie (`0 10px 28px rgb(15 23 42 / 14%)`) и `<dialog>` (`0 18px 42px rgb(15 23 42 / 18%)`).
- **Shapes:** инпуты/кнопки/алерты `8px`, компактные кнопки шапки `6px`, карточки/диалоги `12px`, аватары/бейджи `9999px`.

## Components

- **Кнопки и поля:** `.primary-button` (`#4f46e5`, `44px`, active `scale(0.97)`), `.support-back-link` с `project-back.svg`, `.field` (`44px`, `caret-color: #4f46e5`, ошибки через `role="alert"`).
- **Шапка и меню:** `.project-header` (`48px`), `AccountMenu` (`272px`, `overflow-wrap: anywhere`), `<details>`/`<summary>` в FAQ с кастомным SVG-chevron (`ArrowUp`/`ArrowDown`/`Home`/`End`), `.legal-toc` (`scroll-margin-top: 64px`), `ProjectsList` (бейдж `Демопроект`, сортировка, статус онбординга).
- **Рабочее пространство `320:3`:** активная вкладка сохраняет `min-width: max-content`, список вкладок `.workspace-tabs-menu` (пункты `Левая/Правая панель`, `Переместить сюда`), живой поиск по проекту [WorkspaceSearch.tsx](frontend/src/workspace/WorkspaceSearch.tsx) (`role="combobox"`/`listbox`, `Ctrl/Cmd+K`, мобильная лупа `<= 768px`, `<mark>` без `dangerouslySetInnerHTML`, подсветка `.workspace-search-highlight` на `2600 мс` с `::after`).
- **Модули PDLC и HITL:**
  - **Обзор и Анализ:** приоритетный бейдж `Нужно пересмотреть` без конкурирующего `Готово`, `ImpactMap` (`<= 520px` в 1 колонку), персональная карточка `.overview-recap` (`#f8fafc`, работает при наличии решения коллег или своей задачи/обещания);
  - **Артефакты и ИКР/SMARTER/USM/Theory:** реактивный `.artifact-save-status`, мягкая подсказка эффекта пользователя в ИКР 6.2 (без блокировки), честный счётчик `заполненность ≠ оценка` в `Smarter.tsx`, кнопка **«Собрать Canvas с ИИ»** + симметричный баннер `confirmArtifactReviewed` («Проверено — сохранить актуальность») в `Canvas`, `Smarter` и `StoryMap`, кнопки удаления цели/роли `USM` в flex-потоке, свёрнутое оглавление `Theory` при `<= 900px` / `<= 550px`;
  - **ИИ-тренер:** 3-позиционный `role="radiogroup"` («Авто» / «Тренер» / «Консультант») с немедленным `flush` в `PUT /workspace`, приоритет ответа/цитат/`ProposalCard` до свёрнутых `<details class="trainer-steps">` на узкой панели, обработка `409 DRAFT_STALE` (блокировка `Применить`, версии, «Пересобрать по последней версии») и повтор упавших `override`-ходов;
  - **Бэклог, Retro и Экспорт:** «Задание для агента» (`result_url`, медиана `cycle_time`, чеклист, `expected_version`), секция обещаний в `Retro` выше свёрнутых блоков (`.team-reviews-promises-box`), панель `.history-export-bar` для приватного 5-секционного `.md` экспорта (без email/сырых интервью, опция «Передай решение») и `/export` (`@media print`, легенда актуальности, 4-я безопасная колонка «Результат» `http:`/`https:`).
- **SEO и Admin:** статичные `canonical`/`og:url` `/login` в [index.html](frontend/index.html) (`rewriteSeoHtml` в `vite.config.ts`), `FAQPage` JSON-LD (`\u003c`, без `dangerouslySetInnerHTML`), `robots.txt`/`sitemap.xml`; в `/admin` по умолчанию открыта вкладка статистики, `formatTokenUsageCell` различает `0 / 0` и «Нет замера».

## Do's and Don'ts

- **Do:** сохранять палитру Figma, общие layout-компоненты, SVG с `aria-hidden="true"`, `:focus-visible` (`2px solid #4f46e5`) и coarse touch `>= 44×44px`.
- **Don't:** добавлять тёмную тему, внешние CDN, `border-left: 3px`, `transition: all`, тяжёлые UI/animation-библиотеки или нестилизованные ссылки.

## Motion, Responsive Split & Accessibility

- **60fps Composite-only:** анимации только по `transform`/`opacity` (`--ease-out`, `--ease-in-out`, `--ease-drawer`, `--dur-*`), без анимации геометрии и `box-shadow`. Обновления `Canvas` (`diffCanvasUpdatedBlocks`) — `.canvas-block--updated::after` (`1050ms`, `opacity`, `0` CLS); `.trainer-thinking::before` — пульсация только точки (`2.2s`).
- **Dialog & Popovers:** `<dialog>` (`.backlog-dialog`, `.history-modal`, `.team-modal`, `.account-settings-dialog`) используют `@starting-style` + `overlay` + `transition-behavior: allow-discrete`; меню и поповеры задают `transform-origin`; `@media (prefers-reduced-motion: reduce)` полностью отключает переходы и анимации (`animation: none; transition: none;`).
- **Split `>= 340px`, WCAG AA и Даты:** при ширине панели `< MIN_SPLIT_PANE_PX = 340px` включается переключение вкладок с переносом фокуса (`dialogFocus.ts`); контраст приглушённого текста `#475569` (`>= 6.8:1`), янтарных меток `#92400e` (`6.37:1`); `RussianDateInput` использует `ДД.ММ.ГГГГ` (сброс по `Escape`) поверх серверного `YYYY-MM-DD`.
