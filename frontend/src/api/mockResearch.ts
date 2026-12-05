export type ResearchItem = { id: string; text: string }
export type Hypothesis = ResearchItem & { method: string; criterion: string }
export type ResearchTask = ResearchItem & { deadline: string; owner: string }
export type ResearchPlan = {
  goals: ResearchItem[]
  questions: ResearchItem[]
  hypotheses: Hypothesis[]
  audience: string
  tasks: ResearchTask[]
  outcomes: string
  expanded: string | null
}

export const researchMethods = ['Опрос', 'Интервью', 'Наблюдение', 'Анализ данных', 'Эксперимент']

export const researchSuggestion: Hypothesis = {
  id: 'hypothesis-2',
  text: 'Не менее 50% опрошенных студентов сообщат, что готовы загрузить банковскую выписку для автоматического поиска подписок.',
  method: 'Опрос',
  criterion: 'Не менее 50% положительных ответов',
}

function demoPlan(): ResearchPlan {
  return {
    goals: [
      { id: 'goal-1', text: 'Выяснить, как студенты отслеживают подписки' },
      { id: 'goal-2', text: 'Оценить потребность в автоматическом поиске подписок' },
    ],
    questions: [{ id: 'question-1', text: 'Как часто за последние три месяца студенты забывали отменять подписки?' }],
    hypotheses: [
      {
        id: 'hypothesis-1',
        text: 'Не менее 60% опрошенных студентов за последние три месяца хотя бы раз забывали отменить подписку до очередного списания.',
        method: 'Опрос',
        criterion: 'Не менее 60% положительных ответов',
      },
      { id: 'hypothesis-2', text: 'Студенты готовы предоставить банковскую выписку для поиска подписок.', method: '', criterion: '' },
    ],
    audience: 'Студенты 18–23 лет с платными подписками. Набор через студенческие сообщества. План: 5 интервью и опрос 50 человек.',
    tasks: [
      { id: 'task-1', text: 'Подготовить вопросы для интервью и опроса', deadline: '5 дек.', owner: 'Анна' },
      { id: 'task-2', text: 'Провести 5 интервью', deadline: '7 дек.', owner: 'Анна' },
      { id: 'task-3', text: 'Опросить 50 студентов', deadline: '9 дек.', owner: 'Михаил' },
      { id: 'task-4', text: 'Проанализировать конкурентов', deadline: '9 дек.', owner: 'Иван' },
      { id: 'task-5', text: 'Проанализировать результаты', deadline: '10 дек.', owner: 'Анна' },
    ],
    outcomes: 'Выявить потребности пользователей и барьеры при загрузке выписки, оценить гипотезы и определить приоритетные функции MVP.',
    expanded: 'hypothesis-1',
  }
}

function key(email: string) {
  return `dreamforge.research.v1:${email.trim().toLowerCase()}`
}

export const researchApi = {
  read(email: string): ResearchPlan {
    try {
      const saved = JSON.parse(localStorage.getItem(key(email)) ?? 'null')
      if (saved && ['goals', 'questions', 'hypotheses', 'tasks'].every(field => Array.isArray(saved[field]))) {
        return { ...demoPlan(), ...saved }
      }
    } catch {
      // The demo remains editable without local storage.
    }
    return demoPlan()
  },
  save(email: string, value: ResearchPlan) {
    localStorage.setItem(key(email), JSON.stringify(value))
  },
}
