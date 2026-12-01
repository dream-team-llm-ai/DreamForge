# DreamForge

> [!NOTE]
> Витрина проекта для людей: что мы делаем, кто за что отвечает и как начать работу. Правила для ИИ-агентов — в [AGENTS.md](AGENTS.md).

**DreamForge** — AI-native PDLC тренер (проект УНЦ ИИ 5, УрФУ, ИРИТ-РТФ). ИИ-наставник, который обучает студентов агентной разработке и сопровождает команду от поиска идеи продукта и исследования потребностей до целей по SMARTER, Canvas, User Story Map, бэклога, планирования спринтов и командных встреч (Daily, Demo, Retro).

Разработка ведётся командой из 5 человек, каждый работает со своим ИИ-агентом в **своей ветке**.

## Команда и ветки

| Роль | Ветка | Зона (можно менять) | GitHub |
|---|---|---|---|
| Backend | `dev/backend` | `backend/` | @Gupkagrop |
| Frontend | `dev/frontend` | `frontend/` | TBD |
| AI-инженер | `dev/ai` | `ai/` | TBD |
| Дизайнер | `dev/design` | `design/` | TBD |
| Аналитик | `dev/analytics` | `docs/product/` | TBD |

Совместные зоны: `contracts/` (договорённости между ролями), `docs/decisions/` (решения, ADR). Подробности: [team/roles.md](team/roles.md).

## Как начать работу

1. Прими приглашение в организацию `dream-team-llm-ai`.
2. `git clone https://github.com/dream-team-llm-ai/DreamForge.git`
3. `git switch dev/<роль>` (например `git switch dev/frontend`).
4. Открой ИИ-агента в корне репозитория и напиши: «Моя роль — <роль>. Прочитай AGENTS.md и начни по инструкции».
5. Агент сам подтянет свежий `main`, посмотрит, что сделали другие, и будет работать только в твоей зоне.

Без ИИ-агента? См. раздел «Работа без ИИ-агента» в [CONTRIBUTING.md](CONTRIBUTING.md).

## Документы

- [AGENTS.md](AGENTS.md) — правила для ИИ-агентов
- [CONTRIBUTING.md](CONTRIBUTING.md) — git-процесс для людей
- [team/sprints/sprint-0.md](team/sprints/sprint-0.md) — задачи на начало
