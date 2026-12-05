# DreamForge

> [!NOTE]
> Витрина проекта для команды: где ведутся задачи, кто за что отвечает и как сдать результат. Правила для ИИ-агентов — в [AGENTS.md](AGENTS.md).

**DreamForge** — AI-native PDLC тренер (проект УНЦ ИИ 5, УрФУ, ИРИТ-РТФ). ИИ-наставник, который обучает студентов агентной разработке и сопровождает команду от поиска идеи продукта и исследования потребностей до целей по SMARTER, Canvas, User Story Map, бэклога, планирования спринтов и командных встреч (Daily, Demo, Retro).

---

## Работаешь без ИИ? Начни здесь (2 шага)

Все задачи и бэклог команды ведутся на **[доске Miro](https://miro.com/app/board/uXjVEHRi8WA=/)**.
Тебе **не нужен терминал и команды Git**, если ты делаешь документы, макеты, промпты или планирование.

**Шаг 1 — найди свою папку и роль:**

| Твоя роль | Твоя папка на сайте | Участник |
|---|---|---|
| **Аналитик** | [`docs/product/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/docs/product) (ветка `dev/docs`) | @kwistren |
| **Дизайнер** | [`design/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/design) (ветка `dev/docs`) | @shtukaturka228 |
| **AI-инженер** | [`ai/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/ai) (ветка `dev/docs`) | @salkaroo |
| **Тимлид** | [`docs/management/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/docs/docs/management) (ветка `dev/docs`) | @kirillku-02 |
| **Frontend** | [`frontend/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/frontend/frontend) (ветка `dev/frontend`) | @adoroannegare |
| **Backend** | [`backend/`](https://github.com/dream-team-llm-ai/DreamForge/tree/dev/backend/backend) (ветка `dev/backend`) | @Gupkagrop |

Наставник команды: Кирилл (@geekiot-hub, доступ `triage`). Подробности: [team/roles.md](team/roles.md).

**Шаг 2 — сдай результат любым удобным способом:**
1. **Через сайт GitHub (3 клика):** открой свою папку из таблицы выше → нажми на нужный `.md`-файл и карандаш (или «Add file → Upload files» для картинок/макетов до 10 МБ) → сохрани изменения с обычным русским описанием, выбрав **«Commit directly to the `dev/docs` branch»** (создание новых веток закрыто). PR открывать не обязательно — достаточно сохранить в `dev/docs`.
2. **Через командный чат (вообще без GitHub):** скинь готовый текст, промпты или ссылку на Figma / Google Doc в чат команды — Денис перенесёт их в репозиторий.

**Связка Miro ↔ GitHub:** взял задачу в Miro → сдал результат в GitHub (или чат) → прикрепил ссылку на файл/PR в карточке Miro и перенёс её в «Готово».

*Важно: не прикрепляй пароли, API-ключи и файлы `.env` — репозиторий публичный.*

---

## Быстрые ссылки

- [Доска задач (Miro)](https://miro.com/app/board/uXjVEHRi8WA=/) — общий бэклог и статусы по ролям
- [План Sprint 0](team/sprints/sprint-0.md) · [Контракты](contracts/README.md) · [Решения (ADR)](docs/decisions/README.md) · [Безопасность](SECURITY.md)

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
     > `Моя роль — <роль>. Прочитай AGENTS.md и AGENTS.md моей зоны, выполни стартовую синхронизацию и покажи, что сейчас актуально.`
   - **Узнать, что сделали другие:**
     > `Запусти team-sync и кратко расскажи, что нового у команды и что влияет на мою роль.`
   - **Сдать задачу и открыть PR:**
     > `Проверь изменения через check-scope, обнови team/status/<роль>.md, закоммить, запушь и помоги открыть PR в main.`
4. *(Опционально)* Для автоматической работы агента с PR установи `gh` CLI (`winget install --id GitHub.cli -e --source winget` / `brew install gh`) и выполни `gh auth login -h github.com -s repo`.

</details>

## Документы

- [CONTRIBUTING.md](CONTRIBUTING.md) — краткая памятка по работе с репозиторием
- [AGENTS.md](AGENTS.md) — правила для ИИ-агентов
- [SECURITY.md](SECURITY.md) — правила безопасности (ключи, данные, уязвимости)
