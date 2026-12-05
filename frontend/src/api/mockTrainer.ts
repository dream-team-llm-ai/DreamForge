export type Message = {
  role: 'user' | 'trainer'
  text: string
  attachment?: string
}

export type Dialog = {
  id: string
  title: string
  scope?: 'ikr'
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

function dialogKey(email: string) {
  return `dreamforge.dialogs.v1:${email.trim().toLowerCase()}`
}

export const trainerApi = {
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

  async reply(question: Message, projectName: string, topic?: Topic, scope?: Dialog['scope']): Promise<Message> {
    const text = question.text.toLocaleLowerCase('ru')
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
