# Зона design (`design/`)

> [!NOTE]
> Упрощённая некодовая роль (стиль, макеты, структура интерфейса). Ветка `dev/docs` общая для дизайна, AI, аналитики и тимлида (опциональна).

Можно менять: `design/`, `contracts/ui-sitemap.md`, `team/status/design.md`. Чужие папки (`ai/`, `docs/product/`, `docs/management/`, `backend/`, `frontend/`) и код в ветке `dev/docs` запрещены (`scope-guard`).

## Как работать (два варианта)

1. **Без ветки и git (проще всего):** прикрепляй ссылки на Figma, картинки и описание разделов прямо в комментарии к своему Issue на GitHub — разработчик или мейнтейнер перенесёт в репозиторий.
2. **Через общую ветку `dev/docs`:** на сайте GitHub ([папка `design/` в `dev/docs`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/design)) или локально с ИИ-агентом после `.\scripts\setup.ps1 design` (скроет лишние папки `backend/` и `frontend/`). Правь только `design/`, `contracts/ui-sitemap.md` и `team/status/design.md`.

## Задачи Sprint 0 (итог: «Первые макеты в Figma»)

- `style.md` — цвета, шрифты, настроение продукта
- `contracts/ui-sitemap.md` — структура страниц и разделы меню (согласует `frontend`)
- `figma-links.md` — ссылки на макеты в Figma
- `sketches/` — первые наброски (только картинки/PDF/Figma, не больше 10 МБ на файл)
