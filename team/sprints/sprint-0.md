# Sprint 0 — Исследование

> [!NOTE]
> Задачи на начало от тимлида. Каждый результат — файл в зоне своей роли, запись в status и PR в `main`.

**Цель:** понять продукт, выбрать подходы и стек, подготовить первые артефакты.

## Задачи по ролям

### Аналитик (итог: анализ пользователей и требования)
- Целевая аудитория → `docs/product/target-audience.md`
- Похожие сервисы → `docs/product/competitors.md`
- Польза и решаемые проблемы → `docs/product/value-proposition.md`
- Обязательные функции MVP и облик первой версии → `docs/product/mvp-scope.md`

### Дизайнер (итог: первые макеты в Figma)
- Стиль продукта → `design/style.md`
- Структура страниц и разделы меню → `contracts/ui-sitemap.md`
- Вид продукта → `docs/decisions/0001-product-form.md` (оформляет `frontend` или мейнтейнер, согласуют `analytics` и `design`)
- Первые наброски (можно позже) → `design/figma-links.md`, `design/sketches/`

### AI-инженер (итог: выбранная модель и первый промпт)
- Сравнить модели и выбрать → `ai/models-comparison.md`, ADR 0004
- Как работает ИИ-тренер → `ai/trainer-concept.md`
- Задачи тренера → `ai/trainer-tasks.md`
- Промпты и первые тесты → `ai/prompts/`, `ai/tests/`

### Backend (итог: план backend)
- Варианты серверной части, язык (ADR 0002), структура разработки, приём запросов → `backend/docs/plan.md`
- Взаимодействие с ИИ-моделью → `contracts/backend-ai.md`

### Frontend
- Принципы и инструменты веб-интерфейса (ADR 0003) → `frontend/docs/tools.md`
- Структура страниц, облик продукта → `frontend/docs/plan.md`

### Тимлид (итог: план спринта, ритм встреч и трекинг рисков)
- План Sprint 0, сроки и ритм встреч (Daily, Demo, Retro) → `docs/management/sprint-plan.md`, `docs/management/meetings.md` (#29)
- Реестр рисков, блокеров и зависимостей ролей → `docs/management/risks.md` (#30)

## Совместные задачи

| Задача | Роли |
|---|---|
| Структура страниц | design + frontend |
| Взаимодействие сервера с ИИ | backend + ai |
| Форма продукта | analytics + design + frontend |

## Definition of Done

Артефакт лежит в зоне роли, запись добавлена в `team/status/<роль>.md`, PR в `main` одобрен.
