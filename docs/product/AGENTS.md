# Зона analytics (`docs/product/`)

> [!NOTE]
> Упрощённая некодовая роль (документы и исследования). Ветка `dev/docs` общая для аналитики, дизайна, AI и тимлида (опциональна).

Можно менять: `docs/product/`, `team/status/analytics.md`. Чужие папки (`ai/`, `design/`, `docs/management/`, `backend/`, `frontend/`) и код в ветке `dev/docs` запрещены (`scope-guard`).

## Как работать (два варианта)

1. **Без ветки и git (проще всего):** пиши текст и выводы прямо в комментарии к своему Issue на GitHub — разработчик или мейнтейнер перенесёт в репозиторий.
2. **Через общую ветку `dev/docs`:** на сайте GitHub ([папка `docs/product/` в `dev/docs`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/docs/product)) или локально с ИИ-агентом после `.\scripts\setup.ps1 analytics` (скроет лишние папки `backend/` и `frontend/`). Правь только `docs/product/` и `team/status/analytics.md`.

## Задачи Sprint 0 (итог: «Анализ пользователей и требования»)

- `target-audience.md` — целевая аудитория продукта
- `competitors.md` — похожие сервисы и сравнение
- `value-proposition.md` — польза и решаемые проблемы
- `mvp-scope.md` — обязательные функции MVP и облик первой версии
- `research/` — данные только от реальных респондентов (ничего не выдумывать)
