# Журнал: Backend (dev/backend)

> [!NOTE]
> Журнал роли. Пишет только эта роль и только в этот файл. Новые записи добавляй в КОНЕЦ. Остальные роли читают его, чтобы знать, что изменилось.

<!--
Шаблон записи:
## ГГГГ-ММ-ДД — dev/backend — Agent: <имя> (оператор: @ник)
- Сделано:
- Изменены контракты/решения:
- Нужно от других: @роль — ...
- Дальше:
-->

## 2026-11-30 — dev/backend — Agent: antigravity (оператор: @denis)
- Сделано: ветка создана, Sprint 0 начат.
- Дальше: задачи из team/sprints/sprint-0.md.
## 2026-12-01 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: настроены организация, команды, защита веток, 18 Issues Sprint 0, доска Project, правила для работы с агентами и без них.
- Дальше: приступить к задачам backend из Sprint 0 (backend/docs/plan.md).

## 2026-12-01 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: упрощены некодовые роли (ai, design, analytics) и усилен scope-guard (запрет кода в некодовых ветках, секретов и файлов >10 МБ).
- Дальше: приступить к задачам backend из Sprint 0 (backend/docs/plan.md).

## 2026-12-01 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: ветки ai, design и analytics объединены в общую ветку dev/docs; обновлены scope-guard и team-sync.
- Дальше: приступить к задачам backend из Sprint 0 (backend/docs/plan.md).

## 2026-12-01 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: усилена безопасность репозитория и организации (SECURITY.md, Dependabot, Secret Scanning, Push Protection, SHA-pinning в Actions, расширенная проверка секретов в check-scope.sh).
- Дальше: приступить к задачам backend из Sprint 0 (backend/docs/plan.md).

## 2026-12-01 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: отполирован процесс DX/AX — добавлены скрипты setup/обёртки для Windows (.ps1), локальный хук pre-commit, проверка незакоммиченных файлов в check-scope.sh, правила для Copilot и Cursor, стартовые шаблоны Sprint 0 и заполнена доска Project.
- Дальше: приступить к задачам backend из Sprint 0 (#13–#17 в backend/docs/plan.md).

## 2026-12-01 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: упрощена рабочая зона dev/docs для некодовых ролей через sparse-checkout в setup.sh (с флагами --only-me / --full) и добавлены прямые веб-ссылки на папки в dev/docs.
- Дальше: Sprint 0 — задачи backend #13–#17 (backend/docs/plan.md).

## 2026-12-01 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: зафиксированы правила работы агентов с gh CLI и fallback без gh в AGENTS.md, README.md, CONTRIBUTING.md и team-sync.sh.
- Дальше: ждём ники команды для добавления в организацию и приступаем к задачам backend #13–#17.

## 2026-12-01 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: в team/roles.md зафиксировано, что ai, design и analytics по умолчанию имеют права write (push в dev/docs + Issues).
- Дальше: ждём ники команды для добавления в организацию и приступаем к задачам backend #13–#17.

## 2026-12-01 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: синхронизация после добавления роли teamlead (PR #26, команда GitHub, метки, поле в Project #1).
- Дальше: ждём ники команды для добавления в организацию и приступаем к задачам backend #13–#17.

## 2026-12-01 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: отправлены приглашения в организацию/команды для @adoroannegare (frontend), @shtukaturka228 (design), @kwistren (analytics); обновлены README.md и team/roles.md (PR #27).
- Дальше: ждём принятия приглашений и ники для ai и teamlead; задачи backend #13–#17.


## 2026-12-02 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: заполнен план backend в `backend/docs/plan.md` (#13, #14, #15, #16, #17), подготовлен ADR `docs/decisions/0002-backend-stack.md` (Python + FastAPI + Pydantic v2 + SQLAlchemy + SQLite WAL, JWT + SSE), оформлен черновик `contracts/backend-ai.md` (#17).
- Изменены контракты/решения: `docs/decisions/0002-backend-stack.md` (предложено), `contracts/backend-ai.md` (черновик).
- Нужно от других: @ai — согласовать `contracts/backend-ai.md` (#17); @frontend — учесть JWT (`Authorization: Bearer`) и чтение SSE через `fetch` + `ReadableStream` в `backend/docs/plan.md`.
- Дальше: после принятия ADR `0002` — реализовать каркас и вертикальный срез backend к защите 05.12.


## 2026-12-04 — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: изучены все 13 экранов `1280×732` и 5 hi-fi фреймов `1440×1024` макета Figma, перепроверен слайд требований к экватору 05.12; подготовлен скорректированный пакет AI-инженера ([backend/docs/ai-engineer-package-v2.md](../../backend/docs/ai-engineer-package-v2.md) + `.docx`) и структура/план реализации backend ([backend/docs/backend-architecture-and-plan.md](../../backend/docs/backend-architecture-and-plan.md) + `.docx`) с учётом 3 LLM-провайдеров (прямой GigaChat API для локальной отладки, Cloud.ru для демо, `mock` для тестов) и рекомендацией выбрать `backlog` из развилки `?`.
- Изменены контракты/решения: предложен [docs/decisions/0005-llm-json-contract-and-providers.md](../../docs/decisions/0005-llm-json-contract-and-providers.md) (JSON-first + 3 провайдера), обновлён черновик [contracts/backend-ai.md](../../contracts/backend-ai.md).
- Нужно от других: @salkaroo — согласовать `contracts/backend-ai.md` и `ai-engineer-package-v2`, оформить ADR 0004 и выгрузить TXT системных промптов; @adoroannegare — оформить ADR 0003 и подтвердить единый JSON-first протокол; @kirillku-02 — подтвердить 1 из 3 модулей под `?` (рекомендуем `backlog`), включение `sprint` (п.8) к 05.12 и единый демо-кейс «Сканер подписок».
- Дальше: после подтверждения команды — реализовать Шаг 1–4a (`mock` + `/docs` для frontend), затем Шаг 4b (прямой GigaChat API + Cloud.ru) и задеплоить демо.

## 2026-12-04 (обновление) — dev/backend — Agent: antigravity (оператор: @Gupkagrop)
- Сделано: план backend ([backend/docs/backend-architecture-and-plan.md](../../backend/docs/backend-architecture-and-plan.md) + `.docx`) актуализирован под свежие правки Figma (`92:212` 6 разделов + точечный патч элемента списка «Гипотеза 2», `124:2` прогресс `1 из 7` без блока итоговой цели, `130:2` история диалогов в `SMARTER`); документ зафиксирован как согласованный (позже подгоним под готовый `frontend`).
- Нужно от других: ждём ответа @salkaroo по `ai-engineer-package-v2.docx` и `contracts/backend-ai.md`.
- Дальше: ждём команды на старт кода `backend/app/`.
