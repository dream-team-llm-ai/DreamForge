import type {
  AgentBriefOut,
  BacklogExecutor,
  BacklogItemOut,
  BacklogItemType,
  BacklogPriority,
  BacklogStatus,
  ProjectMemberOut,
} from './types'

export const BACKLOG_TYPE_LABELS: Record<BacklogItemType, string> = {
  story: 'История',
  task: 'Задача',
  bug: 'Ошибка',
  improvement: 'Улучшение',
}

export const BACKLOG_PRIORITY_LABELS: Record<BacklogPriority, string> = {
  low: 'Низкий',
  medium: 'Средний',
  high: 'Высокий',
  critical: 'Критический',
}

export const BACKLOG_STATUS_LABELS: Record<BacklogStatus, string> = {
  todo: 'К выполнению',
  in_progress: 'В работе',
  done: 'Готово',
}

export const BACKLOG_EXECUTOR_LABELS: Record<BacklogExecutor, string> = {
  human: 'Человек',
  agent: 'ИИ-агент',
}

export const mockDemoMembers: ProjectMemberOut[] = [
  {
    user_id: 'user-anna',
    name: 'Анна Петрова',
    email: 'anna@dreamforge.local',
    role: 'owner',
    joined_at: '2026-12-01T09:00:00Z',
  },
  {
    user_id: 'user-mikhail',
    name: 'Михаил Соколов',
    email: 'mikhail@dreamforge.local',
    role: 'member',
    joined_at: '2026-12-01T09:05:00Z',
  },
  {
    user_id: 'user-ivan',
    name: 'Иван Волков',
    email: 'ivan@dreamforge.local',
    role: 'member',
    joined_at: '2026-12-01T09:10:00Z',
  },
  {
    user_id: 'user-elena',
    name: 'Елена Козлова',
    email: 'elena@dreamforge.local',
    role: 'member',
    joined_at: '2026-12-01T09:15:00Z',
  },
  {
    user_id: 'user-dmitry',
    name: 'Дмитрий Орлов',
    email: 'dmitry@dreamforge.local',
    role: 'member',
    joined_at: '2026-12-01T09:20:00Z',
  },
]

export interface BacklogFilters {
  search: string
  item_type: BacklogItemType | ''
  priority: BacklogPriority | ''
  status: BacklogStatus | ''
  executor: BacklogExecutor | ''
}

export const DEFAULT_BACKLOG_FILTERS: BacklogFilters = {
  search: '',
  item_type: '',
  priority: '',
  status: '',
  executor: '',
}

export function filterBacklogItems(
  items: readonly BacklogItemOut[],
  filters: Partial<BacklogFilters>,
): BacklogItemOut[] {
  const query = (filters.search ?? '').trim().toLowerCase()
  return items.filter(item => {
    if (filters.item_type && item.item_type !== filters.item_type) return false
    if (filters.priority && item.priority !== filters.priority) return false
    if (filters.status && item.status !== filters.status) return false
    if (filters.executor && item.executor !== filters.executor) return false
    if (!query) return true
    const haystack = [
      item.title,
      item.epic,
      item.executor_reason,
      ...item.acceptance_criteria,
    ]
      .join(' ')
      .toLowerCase()
    return haystack.includes(query)
  })
}

export function reorderBacklogItems(
  items: readonly BacklogItemOut[],
  itemId: string,
  targetIndex: number,
): BacklogItemOut[] {
  const fromIndex = items.findIndex(item => item.id === itemId)
  if (fromIndex === -1 || items.length === 0) return [...items]
  const clampedTarget = Math.max(0, Math.min(items.length - 1, Math.trunc(targetIndex)))
  const next = [...items]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(clampedTarget, 0, moved)
  return next.map((item, position) => (item.position === position ? item : { ...item, position }))
}

export function buildAgentBrief(
  item: BacklogItemOut,
  members: readonly ProjectMemberOut[],
): AgentBriefOut {
  const assignee = members.find(member => member.user_id === item.assignee_user_id)
  const assigneeName = assignee ? assignee.name : 'Не назначен'
  const hoursText = item.estimate_hours !== null ? `${item.estimate_hours} ч` : '—'
  const spText = item.story_points !== null ? `${item.story_points} SP` : '—'
  const estimateText = `${hoursText} / ${spText}`

  const contextParts = [
    `Тип: ${BACKLOG_TYPE_LABELS[item.item_type]}, приоритет: ${BACKLOG_PRIORITY_LABELS[item.priority]}, статус: ${BACKLOG_STATUS_LABELS[item.status]}.`,
    `Исполнитель: ${BACKLOG_EXECUTOR_LABELS[item.executor]}, ответственный: ${assigneeName}, оценка: ${estimateText}.`,
  ]
  if (item.epic.trim()) {
    contextParts.push(`Эпик: ${item.epic.trim()}.`)
  }
  if (item.executor_reason.trim()) {
    contextParts.push(`Обоснование исполнителя: ${item.executor_reason.trim()}.`)
  }
  const context_summary = contextParts.join(' ')

  const criteriaLines = item.acceptance_criteria.length > 0
    ? item.acceptance_criteria.map(criterion => `- ${criterion}`).join('\n')
    : '- Критерии приёмки пока не заданы'

  const brief_markdown = [
    `# ${item.title}`,
    '',
    `- **Тип:** ${BACKLOG_TYPE_LABELS[item.item_type]}`,
    `- **Приоритет:** ${BACKLOG_PRIORITY_LABELS[item.priority]}`,
    `- **Статус:** ${BACKLOG_STATUS_LABELS[item.status]}`,
    `- **Эпик:** ${item.epic.trim() || '—'}`,
    `- **Исполнитель:** ${BACKLOG_EXECUTOR_LABELS[item.executor]}`,
    `- **Ответственный:** ${assigneeName}`,
    `- **Оценка:** ${estimateText}`,
    '',
    '## Контекст',
    context_summary,
    '',
    '## Критерии приёмки',
    criteriaLines,
  ].join('\n')

  return {
    item_id: item.id,
    executor: item.executor,
    title: item.title,
    brief_markdown,
    acceptance_criteria: [...item.acceptance_criteria],
    context_summary,
  }
}

function demoBacklogItems(): BacklogItemOut[] {
  const now = '2026-12-10T10:00:00Z'
  return [
    {
      id: 'bl-1',
      project_id: 'demo-project',
      title: 'Импорт банковской выписки CSV и поиск подписок',
      item_type: 'story',
      priority: 'high',
      status: 'in_progress',
      epic: 'Подписки',
      assignee_user_id: 'user-anna',
      executor: 'human',
      executor_reason: 'Требует проверки пользовательского сценария и edge-cases форматов выписок',
      estimate_hours: 6,
      story_points: 3,
      acceptance_criteria: [
        'Поддержка выгрузок Сбера и Т-Банка в UTF-8 и Windows-1251',
        'Автоматическое выделение повторяющихся списаний за 3 месяца',
      ],
      position: 0,
      version: 1,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'bl-2',
      project_id: 'demo-project',
      title: 'Классификатор регулярных платежей и нормализация мерчантов',
      item_type: 'task',
      priority: 'high',
      status: 'todo',
      epic: 'ИИ-аналитика',
      assignee_user_id: 'user-mikhail',
      executor: 'agent',
      executor_reason: 'Детерминированные правила сопоставления + шаблонные тесты подходят для ИИ-агента',
      estimate_hours: 4,
      story_points: 2,
      acceptance_criteria: [
        'Маппинг не менее 20 популярных сервисов по шаблонам описания',
        'Покрытие unit-тестами граничных случаев валют и дат',
      ],
      position: 1,
      version: 1,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'bl-3',
      project_id: 'demo-project',
      title: 'Напоминание за 3 дня до списания подписки',
      item_type: 'improvement',
      priority: 'medium',
      status: 'todo',
      epic: 'Уведомления',
      assignee_user_id: 'user-elena',
      executor: 'human',
      executor_reason: 'Нужна настройка расписания уведомлений в интерфейсе пользователя',
      estimate_hours: 3,
      story_points: 2,
      acceptance_criteria: [
        'Пользователь может включить или отключить уведомление на карточке подписки',
      ],
      position: 2,
      version: 1,
      created_at: now,
      updated_at: now,
    },
  ]
}

function storageKey(email: string) {
  return `dreamforge.backlog.v1:${email.trim().toLowerCase()}`
}

function hasOwnEnumKey(dict: Record<string, string>, value: unknown): value is string {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(dict, value)
}

export function isValidBacklogItem(value: unknown): value is BacklogItemOut {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.id === 'string' &&
    typeof record.project_id === 'string' &&
    typeof record.title === 'string' &&
    hasOwnEnumKey(BACKLOG_TYPE_LABELS, record.item_type) &&
    hasOwnEnumKey(BACKLOG_PRIORITY_LABELS, record.priority) &&
    hasOwnEnumKey(BACKLOG_STATUS_LABELS, record.status) &&
    typeof record.epic === 'string' &&
    (record.assignee_user_id === null || typeof record.assignee_user_id === 'string') &&
    hasOwnEnumKey(BACKLOG_EXECUTOR_LABELS, record.executor) &&
    typeof record.executor_reason === 'string' &&
    (record.estimate_hours === null ||
      (typeof record.estimate_hours === 'number' && Number.isFinite(record.estimate_hours))) &&
    (record.story_points === null ||
      (typeof record.story_points === 'number' && Number.isFinite(record.story_points))) &&
    Array.isArray(record.acceptance_criteria) &&
    record.acceptance_criteria.every(c => typeof c === 'string') &&
    typeof record.position === 'number' &&
    Number.isFinite(record.position) &&
    typeof record.version === 'number' &&
    Number.isFinite(record.version) &&
    typeof record.created_at === 'string' &&
    typeof record.updated_at === 'string'
  )
}

export const backlogApi = {
  read(email: string): BacklogItemOut[] {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey(email)) ?? 'null') as unknown
      if (Array.isArray(saved) && saved.every(isValidBacklogItem)) return saved
    } catch {
      // Демо-режим остаётся рабочим без localStorage.
    }
    return demoBacklogItems()
  },

  save(email: string, items: BacklogItemOut[]) {
    localStorage.setItem(storageKey(email), JSON.stringify(items))
  },
}
