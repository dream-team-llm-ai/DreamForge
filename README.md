# DreamForge

> [!NOTE]
> Витрина проекта для людей: что мы делаем, кто за что отвечает и как начать работу. Правила для ИИ-агентов — в [AGENTS.md](AGENTS.md).

**DreamForge** — AI-native PDLC тренер (проект УНЦ ИИ 5, УрФУ, ИРИТ-РТФ). ИИ-наставник, который обучает студентов агентной разработке и сопровождает команду от поиска идеи продукта и исследования потребностей до целей по SMARTER, Canvas, User Story Map, бэклога, планирования спринтов и командных встреч (Daily, Demo, Retro).

Разработка ведётся командой из 6 человек. Код пишется только в `dev/backend` и `dev/frontend`; некодовые роли (`ai`, `design`, `analytics`, `teamlead`) работают с документами и макетами — через комментарии к своим Issue или в общей ветке `dev/docs`.

## Быстрые ссылки

- [Доска задач (Project «DreamForge»)](https://github.com/orgs/dream-team-llm-ai/projects/1) — канбан по ролям и статусам
- [Список задач (Issues)](https://github.com/dream-team-llm-ai/DreamForge/issues) — задачи Sprint 0
- [План Sprint 0](team/sprints/sprint-0.md) · [Контракты](contracts/README.md) · [Решения (ADR)](docs/decisions/README.md) · [Безопасность](SECURITY.md)

## Команда и ветки

| Роль | Тип | Ветка | Зона (можно менять) | GitHub |
|---|---|---|---|---|
| Backend | код | `dev/backend` | `backend/`, `contracts/`, `docs/decisions/` | @Gupkagrop |
| Frontend | код | `dev/frontend` | `frontend/`, `contracts/`, `docs/decisions/` | @adoroannegare |
| AI-инженер | документы/промпты | `dev/docs` (общая, опц.) | `ai/`, `contracts/backend-ai.md`, `docs/decisions/` | TBD |
| Дизайнер | документы/макеты | `dev/docs` (общая, опц.) | `design/`, `contracts/ui-sitemap.md` | @shtukaturka228 |
| Аналитик | документы | `dev/docs` (общая, опц.) | `docs/product/` | @kwistren |
| Тимлид | документы | `dev/docs` (общая, опц.) | `docs/management/`, `docs/decisions/` | @kirillku-02 |

Наставник команды: Кирилл (@geekiot-hub, доступ `triage`). Подробности: [team/roles.md](team/roles.md).

## Как начать работу (старт за 2 минуты)

### Вариант 1: с ИИ-агентом (Codex, Antigravity, Claude Code, Cursor, Copilot)

1. Прими приглашение в организацию `dream-team-llm-ai`.
2. Клонируй репозиторий и выполни первичную настройку (один раз; включит защитный хук `.githooks/pre-commit`, переключит на твою ветку, а для ролей `ai`/`design`/`analytics`/`teamlead` скроет лишние папки `backend/` и `frontend/`):
   ```powershell
   git clone https://github.com/dream-team-llm-ai/DreamForge.git
   cd DreamForge
   .\scripts\setup.ps1 <твоя_роль>    # Windows PowerShell (например: frontend)
   # bash scripts/setup.sh <твоя_роль> # macOS / Linux / Git Bash
   ```
   *(Для некодовых ролей можно сузить локальную папку только до своей роли флагом `--only-me`, или вернуть весь репозиторий через `git sparse-checkout disable`.)*
3. Открой папку в своей IDE / агенте и напиши ему:
   > `Моя роль — <роль>. Прочитай AGENTS.md и AGENTS.md моей зоны, выполни стартовую синхронизацию и покажи мои задачи на Sprint 0.`
4. *(Опционально, но удобно для `backend` / `frontend`)*: чтобы агент сам видел Issues и открывал PR, установи `gh` CLI (`winget install --id GitHub.cli -e --source winget` на Windows, `brew install gh` на macOS — или попроси агента) и один раз войди в браузере: `gh auth login -h github.com -s repo`. Без `gh` агент тоже работает — просто выдаст готовый текст Issue/PR для вставки на сайте.

### Вариант 2: без ИИ-агента (через сайт GitHub или GitHub Desktop)

- **Аналитик / Дизайнер / AI / Тимлид:** можно вообще без git — оставляй результат в комментариях к своему Issue или открывай сразу свою папку в ветке `dev/docs` на сайте GitHub:
  - Аналитик: [`dev/docs/docs/product/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/docs/product)
  - Дизайнер: [`dev/docs/design/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/design)
  - AI-инженер: [`dev/docs/ai/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/ai)
  - Тимлид: [`dev/docs/docs/management/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/docs/management)
- Подробная пошаговая инструкция — в разделе «Работа без ИИ-агента» в [CONTRIBUTING.md](CONTRIBUTING.md).

## Документы

- [AGENTS.md](AGENTS.md) — правила для ИИ-агентов
- [CONTRIBUTING.md](CONTRIBUTING.md) — git-процесс для людей
- [SECURITY.md](SECURITY.md) — правила безопасности (ключи, данные, уязвимости)
- [team/sprints/sprint-0.md](team/sprints/sprint-0.md) — задачи на начало
