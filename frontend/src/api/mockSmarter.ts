import type { SmarterData } from './types'
import { artifactApi } from './mockArtifact'
import { normalizeSmarter, record } from './normalizers'

export const smarterCriteria = [
  { id: 'specific', letter: 'S', name: 'Specific', label: 'Конкретность', prompt: 'Какого конкретного результата нужно достичь?' },
  { id: 'measurable', letter: 'M', name: 'Measurable', label: 'Измеримость', prompt: 'По каким показателям оценивать результат?' },
  { id: 'achievable', letter: 'A', name: 'Achievable', label: 'Достижимость', prompt: 'Какие ресурсы и возможности позволят достичь цели?' },
  { id: 'relevant', letter: 'R', name: 'Relevant', label: 'Значимость', prompt: 'Почему эта цель важна для пользователей?' },
  { id: 'time_bound', letter: 'T', name: 'Time-bound', label: 'Ограниченность во времени', prompt: 'К какому сроку необходимо достичь цели?' },
  { id: 'evaluate', letter: 'E', name: 'Evaluate', label: 'Оценка', prompt: 'Как будет оцениваться достижение цели?' },
  { id: 'reevaluate', letter: 'R', name: 'Re-evaluate', label: 'Пересмотр', prompt: 'Когда и как будет корректироваться цель?' },
] as const

export type CriterionId = typeof smarterCriteria[number]['id']
export type SmarterDraft = {
  criteria: SmarterData
  expanded: CriterionId | null
}

export type SmarterProposal = { criterion: CriterionId; text: string }

const suggestions: Record<CriterionId, string> = {
  specific: 'Подготовить MVP и проверить основной сценарий продукта с представителями целевой аудитории.',
  measurable: 'Не менее 80% участников тестирования успешно выполняют основной сценарий без подсказок.',
  achievable: 'Проверить основной сценарий на прототипе силами команды и сократить объём MVP до необходимых функций.',
  relevant: 'Сократить время, которое пользователи тратят на выполнение основной задачи.',
  time_bound: 'Подготовить прототип в течение двух недель и провести первый раунд тестирования к концу третьей недели.',
  evaluate: 'Провести пять пользовательских тестов и зафиксировать долю успешных попыток, время и затруднения.',
  reevaluate: 'После первого тестирования пересмотреть критерий, если менее четырёх участников из пяти завершат основной сценарий.',
}

export function smarterSuggestion(criterion: CriterionId, projectName: string): SmarterProposal {
  return {
    criterion,
    text: criterion === 'measurable' && /подпис/i.test(projectName)
      ? 'Точность определения подписок — не менее 90%. Время обработки банковской выписки — не более одной минуты.'
      : suggestions[criterion],
  }
}

export const smarterApi = artifactApi('smarter', 'smarter', raw => normalizeSmarter({ ...raw, ...record(raw.criteria) }))
