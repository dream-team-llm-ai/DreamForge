# DreamForge

> [!NOTE]
> Витрина проекта для команды: что мы делаем, где лежат задачи и как сдать результат без лишней сложности. Правила для ИИ-агентов — в [AGENTS.md](AGENTS.md).

**DreamForge** — AI-native PDLC тренер (проект УНЦ ИИ 5, УрФУ, ИРИТ-РТФ). ИИ-наставник, который обучает студентов агентной разработке и сопровождает команду от поиска идеи продукта и исследования потребностей до целей по SMARTER, Canvas, User Story Map, бэклога, планирования спринтов и командных встреч (Daily, Demo, Retro).

---

## Работаешь без ИИ? Начни здесь (2 шага)

Тебе **не нужен терминал и команды Git**, если ты делаешь документы, макеты, промпты или планирование.

**Шаг 1 — открой только свои задачи:**

| Твоя роль | Твои задачи (Issues) | Твоя папка на сайте (ветка `dev/docs`) | Участник |
|---|---|---|---|
| **Аналитик** | [Задачи аналитика](https://github.com/dream-team-llm-ai/DreamForge/issues?q=is%3Aopen+label%3Aarea%3Aanalytics) | [`docs/product/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/docs/product) | @kwistren |
| **Дизайнер** | [Задачи дизайнера](https://github.com/dream-team-llm-ai/DreamForge/issues?q=is%3Aopen+label%3Aarea%3Adesign) | [`design/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/design) | @shtukaturka228 |
| **AI-инженер** | [Задачи AI](https://github.com/dream-team-llm-ai/DreamForge/issues?q=is%3Aopen+label%3Aarea%3Aai) | [`ai/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/ai) | @salkaroo |
| **Тимлид** | [Задачи тимлида](https://github.com/dream-team-llm-ai/DreamForge/issues?q=is%3Aopen+label%3Aarea%3Ateamlead) | [`docs/management/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/docs/management) | @kirillku-02 |
| **Frontend** | [Задачи frontend](https://github.com/dream-team-llm-ai/DreamForge/issues?q=is%3Aopen+label%3Aarea%3Afrontend) | Ветка `dev/frontend` (`frontend/`) | @adoroannegare |
| **Backend** | [Задачи backend](https://github.com/dream-team-llm-ai/DreamForge/issues?q=is%3Aopen+label%3Aarea%3Abackend) | Ветка `dev/backend` (`backend/`) | @Gupkagrop |

Наставник команды: Кирилл (@geekiot-hub, доступ `triage`). Подробности: [team/roles.md](team/roles.md).

**Шаг 2 — сдай результат любым удобным способом:**
1. **Самый простой (вообще без Git):** открой свой Issue из таблицы выше и напиши результат, текст, промпты или ссылку на Figma / Google Doc прямо в **комментарии**. Денис перенесёт их в репозиторий.
2. **Через сайт GitHub (3 клика):** нажми на свою папку в таблице выше → открой нужный `.md`-файл и нажми карандаш (или «Add file → Upload files» для картинок/макетов) → нажми «Commit changes» (пиши по-русски, как удобно). PR открывать не обязательно — достаточно сохранить в `dev/docs` или через «Propose changes».

*Важно: не прикрепляй пароли, API-ключи и файлы `.env` — репозиторий публичный.*

---

## Быстрые ссылки

- [Доска задач (Project «DreamForge»)](https://github.com/orgs/dream-team-llm-ai/projects/1) — общий канбан по ролям
- [Все открытые Issues](https://github.com/dream-team-llm-ai/DreamForge/issues) · [План Sprint 0](team/sprints/sprint-0.md)
- [Контракты](contracts/README.md) · [Решения (ADR)](docs/decisions/README.md) · [Безопасность](SECURITY.md)

---

<details>
<summary>Для разработчиков с ИИ-агентом или терминалом (нажмите, чтобы раскрыть)</summary>

1. Прими приглашение в организацию `dream-team-llm-ai`.
2. Клонируй репозиторий и выполни первичную настройку один раз (подключит `.githooks/pre-commit`, переключит на ветку роли):
   ```powershell
   git clone https://github.com/dream-team-llm-ai/DreamForge.git
   cd DreamForge
   .\scripts\setup.ps1 <твоя_роль>    # Windows PowerShell (backend | frontend | ai | design | analytics | teamlead)
   # bash scripts/setup.sh <твоя_роль> # macOS / Linux / Git Bash
   ```
3. Открой папку в своей IDE / агенте (Antigravity, Codex, Claude Code, Cursor) и используй готовые запросы:
   - **Начать работу:**
     > `Моя роль — <роль>. Прочитай AGENTS.md и AGENTS.md моей зоны, выполни стартовую синхронизацию и покажи мои задачи на Sprint 0.`
   - **Узнать, что сделали другие:**
     > `Запусти team-sync и кратко расскажи, что нового у команды и что влияет на мою роль.`
   - **Сдать задачу и открыть PR:**
     > `Проверь изменения через check-scope, обнови team/status/<роль>.md, закоммить, запушь и помоги открыть PR в main.`
4. *(Опционально)* Для автоматической работы агента с Issues/PR установи `gh` CLI (`winget install --id GitHub.cli -e --source winget` / `brew install gh`) и выполни `gh auth login -h github.com -s repo`.

</details>

## Документы

- [CONTRIBUTING.md](CONTRIBUTING.md) — краткая памятка по работе с репозиторием
- [AGENTS.md](AGENTS.md) — правила для ИИ-агентов
- [SECURITY.md](SECURITY.md) — правила безопасности (ключи, данные, уязвимости)
