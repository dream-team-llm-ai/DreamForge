# 0003. Стек frontend и архитектура интеграции с `/api/v1`

> [!NOTE]
> Решение по стеку SPA, роутингу, стилям, CSP и интеграции с `/api/v1`.

- **Статус:** принято (обновлено 2026-12-13)
- **Дата:** 2026-12-12
- **Затронутые роли:** frontend, backend, design, teamlead

## Контекст

SPA должен покрывать 17 экранов `0:1`, двухпанельный workspace `320:3` (до 10 вкладок) и 10 режимов ИИ-тренера поверх [contracts/openapi.json](../../contracts/openapi.json) без внешних CDN и при строгом CSP в [deploy/Caddyfile](../../deploy/Caddyfile).

## Решение

Выбран **React 19 + TypeScript 5.9 (`strict: true`, `0 any`) + Vite 7 + Vanilla CSS на токенах [DESIGN.md](../../DESIGN.md)**:
- минимальный History API роутер ([router.ts](../../frontend/src/router.ts)) без `react-router-dom` и ленивые чанки (`< 500 kB`);
- нативный HTTP-клиент [client.ts](../../frontend/src/api/client.ts) (`fetch`, `AbortController` `90 с`, `Authorization: Bearer`); в `localStorage` хранится только JWT `TOKEN_STORAGE_KEY` без фолбэка доменных данных;
- оптимистичные сохранения (`expected_version` / `409`), серверный `workspaceStorage` и единая композиция в [WorkspaceContext.tsx](../../frontend/src/workspace/WorkspaceContext.tsx);
- локальный `@fontsource/inter`, встроенные SVG, composite-only 60fps анимации (`transform`/`opacity`) и технический SEO РФ ([seo.ts](../../frontend/src/seo.ts)).

## Последствия

- Нет тяжёлых UI/animation/routing библиотек; строгий контроль размера бандла и CSP.
- Исторический мок-снимок заморожен в ветке `maint/frontend-mocks`; проверки выполняются через `tsc --noEmit`, `node --test` и `npm run build`.
