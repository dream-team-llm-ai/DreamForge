import { smarterCriteria, smarterSuggestion, type CriterionId, type SmarterProposal } from './mockSmarter'
import { researchSuggestion, type Hypothesis } from './mockResearch'
import type { StageId } from '../workspace/panels'

export type Message = {
  role: 'user' | 'trainer'
  text: string
  attachment?: string
  proposal?: SmarterProposal
  researchProposal?: Hypothesis
  reflection?: string
}

export type Dialog = {
  id: string
  title: string
  scope?: StageId
  messages: Message[]
}

export const starterPrompts = [
  { id: 'idea', title: 'Сформулировать ИКР', description: 'Определить ценность продукта' },
  { id: 'route', title: 'Посмотреть маршрут', description: 'Познакомиться с этапами работы' },
  { id: 'search', title: 'Разобрать идею проекта', description: 'Уточнить проблему и аудиторию' },
  { id: 'method', title: 'Как устроена разработка', description: 'Познакомиться с методиками' },
] as const

type Topic = typeof starterPrompts[number]['id']

const replies: Record<Topic, string> = {
  idea: 'Давайте сформулируем идеальный конечный результат. Представьте, что проблема уже решена. Какую пользу получает пользователь и какое действие больше не приходится выполнять вручную?',
  route: 'Маршрут состоит из трёх этапов. В исследовании сформулируем ИКР и проверим проблему. В проектировании уточним цель, модель продукта и пользовательские сценарии. В разработке соберём бэклог и спланируем спринт. С какого этапа вы хотите начать?',
  search: 'Начнём с аудитории и проблемы. Кто сталкивается с ней чаще всего? Вспомните конкретную ситуацию и расскажите, как этот человек решает задачу сегодня.',
  method: 'Методики помогают перейти от идеи к проверяемому плану. ИКР описывает ценность продукта, SMARTER уточняет цель, а User Story Map показывает путь пользователя и помогает выбрать задачи для первой версии. Какую методику разберём на примере?',
}

export const stagePrompts = {
  canvas: {
    greeting: 'Начнём с Lean Canvas. Опишите, кто ваш пользователь и какую проблему он пытается решить.',
    prompt: 'Помоги начать Lean Canvas',
    reply: 'Запишите один сегмент пользователей, его главную проблему и то, как он решает её сейчас. Затем сформулируйте ценностное предложение одной фразой.',
  },
  stories: {
    greeting: 'Построим карту пользовательских историй. Какую цель хочет достичь ваш пользователь?',
    prompt: 'Помоги составить карту',
    reply: 'Выберите одну роль и её цель. Разложите путь пользователя на действия и выделите самый короткий сценарий, который принесёт пользу в первой версии.',
  },
  backlog: {
    greeting: 'Соберём бэклог. Какие задачи нужны, чтобы проверить главную гипотезу проекта?',
    prompt: 'Помоги расставить приоритеты',
    reply: 'Сначала выделите задачи, необходимые для ключевого сценария. Для каждой запишите результат, критерий приёмки и зависимости. Остальное можно вынести за пределы MVP.',
  },
  sprints: {
    greeting: 'Давайте спланируем спринт. Какого результата вы хотите достичь за этот период?',
    prompts: ['Помоги спланировать спринт', 'Покажи пример спринта'],
    reply: 'Сформулируйте одну цель спринта, оцените доступность команды и выберите из бэклога задачи, которые можно закончить к демонстрации.',
  },
}

export function stagePrompt(scope?: StageId) {
  return scope === 'canvas' || scope === 'stories' || scope === 'backlog' || scope === 'sprints'
    ? stagePrompts[scope] : undefined
}

function dialogKey(email: string) {
  return `dreamforge.dialogs.v1:${email.trim().toLowerCase()}`
}

export const trainerApi = {
  researchDemo(): Dialog {
    return {
      id: 'demo-research',
      title: 'Проверка гипотез',
      scope: 'research',
      messages: [
        { role: 'user', text: 'Проверь мои гипотезы для сервиса поиска подписок.' },
        {
          role: 'trainer',
          text: 'Первую гипотезу можно проверить опросом. Во второй стоит измерить заявленную готовность, а не фактическое поведение:',
          researchProposal: researchSuggestion,
          reflection: 'Будут ли ответы 50 студентов отражать мнение всей вашей целевой аудитории? Как уменьшить смещение выборки?',
        },
      ],
    }
  },

  smarterDemo(projectName: string): Dialog {
    const subscriptionDemo = /подпис/i.test(projectName)
    return {
      id: 'demo-smarter',
      title: 'Измеримый критерий',
      scope: 'smarter',
      messages: [
        {
          role: 'user',
          text: subscriptionDemo ? 'Помоги сформулировать измеримый критерий для сервиса поиска подписок.'
            : `Помоги сформулировать измеримый критерий для проекта «${projectName}».`,
        },
        {
          role: 'trainer',
          text: subscriptionDemo ? 'Предлагаю использовать два показателя: точность определения подписок и скорость обработки выписки.'
            : 'Предлагаю оценить, сколько пользователей смогут выполнить основной сценарий самостоятельно.',
          proposal: smarterSuggestion('measurable', projectName),
        },
      ],
    }
  },

  readDialogs(email: string): Dialog[] {
    try {
      const saved = JSON.parse(localStorage.getItem(dialogKey(email)) ?? '[]')
      return Array.isArray(saved) ? saved : []
    } catch {
      return []
    }
  },

  saveDialogs(email: string, dialogs: Dialog[]) {
    localStorage.setItem(dialogKey(email), JSON.stringify(dialogs))
  },

  async reply(question: Message, projectName: string, topic?: Topic, scope?: Dialog['scope'],
    selectedCriterion?: CriterionId | null): Promise<Message> {
    const text = question.text.toLocaleLowerCase('ru')
    if (scope === 'research') {
      if (text.includes('участник') || text.includes('выборк')) {
        return { role: 'trainer', text: 'Наберите студентов с разным опытом использования платных подписок и из нескольких учебных сообществ. Для интервью обеспечьте разнообразие, а перед опросом проверьте вопросы на небольшой пилотной группе.' }
      }
      return { role: 'trainer', text: 'Уточните, кого вы опрашиваете, что будете измерять и какой результат подтвердит гипотезу. Вот пример формулировки:',
        researchProposal: researchSuggestion }
    }
    if (scope === 'smarter') {
      const criterion = [...smarterCriteria].reverse().find(item => text.includes(item.name.toLowerCase()) ||
        text.includes(item.label.toLocaleLowerCase('ru').slice(0, 7)))?.id ?? selectedCriterion ?? 'measurable'
      return { role: 'trainer', text: 'Вот формулировка для выбранного критерия SMARTER. Её можно применить и отредактировать в карточке.',
        proposal: smarterSuggestion(criterion, projectName) }
    }
    const stage = stagePrompt(scope)
    if (stage) return { role: 'trainer', text: stage.reply }
    const inferred = topic
      ?? (text.includes('икр') ? 'idea' : undefined)
      ?? (text.includes('маршрут') ? 'route' : undefined)
      ?? (text.includes('методик') ? 'method' : undefined)
    const answer = scope === 'ikr' && text.includes('пример')
      ? 'Пример для сервиса подписок. Уровень 1: сервис сам находит регулярные списания. Уровень 2: банк предупреждает о них без отдельного сервиса. Уровень 3: забытых подписок не возникает, поскольку пользователь подтверждает каждое продление.'
      : scope === 'ikr' ? replies.idea : inferred ? replies[inferred]
      : `Для проекта «${projectName}» начнём с проверяемой гипотезы. Кто столкнулся с проблемой в последний раз, что произошло и как человек решил её сейчас? По этому примеру сформулируем следующий шаг.`
    return {
      role: 'trainer',
      text: question.attachment
        ? `В деморежиме доступно имя вложения «${question.attachment}». Если важно учесть его содержание, вставьте нужный фрагмент в чат.\n\n${answer}`
        : answer,
    }
  },
}
