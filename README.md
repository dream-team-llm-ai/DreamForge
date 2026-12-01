# DreamForge

> [!NOTE]
> Витрина проекта для людей: что мы делаем, кто за что отвечает и как начать работу. Правила для ИИ-агентов — в [AGENTS.md](AGENTS.md).

**DreamForge** — AI-native PDLC тренер (проект УНЦ ИИ 5, УрФУ, ИРИТ-РТФ). ИИ-наставник, который обучает студентов агентной разработке и сопровождает команду от поиска идеи продукта и исследования потребностей до целей по SMARTER, Canvas, User Story Map, бэклога, планирования спринтов и командных встреч (Daily, Demo, Retro).

Разработка ведётся командой из 5 человек. Код пишется только в `dev/backend` и `dev/frontend`; некодовые роли (`ai`, `design`, `analytics`) работают с документами и макетами — через комментарии к своим Issue или в общей ветке `dev/docs`.

## Команда и ветки

| Роль | Тип | Ветка | Зона (можно менять) | GitHub |
|---|---|---|---|---|
| Backend | код | `dev/backend` | `backend/`, `contracts/`, `docs/decisions/` | @Gupkagrop |
| Frontend | код | `dev/frontend` | `frontend/`, `contracts/`, `docs/decisions/` | TBD |
| AI-инженер | документы/промпты | `dev/docs` (общая, опц.) | `ai/`, `contracts/backend-ai.md`, `docs/decisions/` | TBD |
| Дизайнер | документы/макеты | `dev/docs` (общая, опц.) | `design/`, `contracts/ui-sitemap.md` | TBD |
| Аналитик | документы | `dev/docs` (общая, опц.) | `docs/product/` | TBD |

Совместные зоны: `contracts/` (договорённости между ролями), `docs/decisions/` (решения, ADR). Подробности: [team/roles.md](team/roles.md).

## Как начать работу

1. Прими приглашение в организацию `dream-team-llm-ai`.
2. `git clone https://github.com/dream-team-llm-ai/DreamForge.git`
3. `git switch <ветка>` (`dev/backend`, `dev/frontend` или `dev/docs` для `ai`/`design`/`analytics`).
4. Открой ИИ-агента в корне репозитория и напиши: «Моя роль — <роль>. Прочитай AGENTS.md и начни по инструкции».
5. Агент сам подтянет свежий `main`, посмотрит, что сделали другие, и будет работать только в твоей зоне.

Без ИИ-агента? См. раздел «Работа без ИИ-агента» в [CONTRIBUTING.md](CONTRIBUTING.md).

## Документы

- [AGENTS.md](AGENTS.md) — правила для ИИ-агентов
- [CONTRIBUTING.md](CONTRIBUTING.md) — git-процесс для людей
- [team/sprints/sprint-0.md](team/sprints/sprint-0.md) — задачи на начало
