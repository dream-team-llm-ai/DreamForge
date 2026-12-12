import { apiRequest } from './client'
import type {
  AgentBriefOut,
  BacklogExecutor,
  BacklogItemCreate,
  BacklogItemOut,
  BacklogItemType,
  BacklogItemUpdate,
  BacklogListResponse,
  BacklogPriority,
  BacklogReorderRequest,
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

export const MAX_BACKLOG_QUERY_LENGTH = 200

export function normalizeBacklogQuery(query: string): string {
  return query.trim().slice(0, MAX_BACKLOG_QUERY_LENGTH).trimEnd()
}

/** Фильтрует список задач бэклога по текстовому запросу и параметрам. */
export function filterBacklogItems(
  items: readonly BacklogItemOut[],
  filters: Partial<BacklogFilters>,
): BacklogItemOut[] {
  const query = normalizeBacklogQuery(filters.search ?? '').toLowerCase()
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

/** Локально переставляет элемент бэклога на целевой индекс и обновляет position. */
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

/** Собирает локальный предпросмотр brief-карточки для задачи (резервный хелпер UI). */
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

export interface BacklogListOptions {
  q?: string
  type?: BacklogItemType
  priority?: BacklogPriority
  status?: BacklogStatus
  assignee_user_id?: string
  executor?: BacklogExecutor
  signal?: AbortSignal
}

/** HTTP-клиент бэклога продукта и генерации брифов для ИИ-агента. */
export const backlogApi = {
  /** Загружает список задач бэклога (с опциональной серверной фильтрацией) и backlog_version. */
  list(projectId: string, options?: BacklogListOptions): Promise<BacklogListResponse> {
    const params = new URLSearchParams()
    const query = normalizeBacklogQuery(options?.q ?? '')
    if (query) params.set('q', query)
    if (options?.type) params.set('type', options.type)
    if (options?.priority) params.set('priority', options.priority)
    if (options?.status) params.set('status', options.status)
    if (options?.assignee_user_id) params.set('assignee_user_id', options.assignee_user_id)
    if (options?.executor) params.set('executor', options.executor)
    const qs = params.toString()
    return apiRequest<BacklogListResponse>(
      qs ? `/projects/${projectId}/backlog?${qs}` : `/projects/${projectId}/backlog`,
      { signal: options?.signal },
    )
  },

  /** Создаёт новую задачу в бэклоге. */
  create(projectId: string, payload: BacklogItemCreate): Promise<BacklogItemOut> {
    return apiRequest<BacklogItemOut>(`/projects/${projectId}/backlog`, {
      method: 'POST',
      body: payload,
    })
  },

  /** Частично обновляет задачу бэклога с оптимистичной блокировкой. */
  update(projectId: string, itemId: string, payload: BacklogItemUpdate): Promise<BacklogItemOut> {
    return apiRequest<BacklogItemOut>(`/projects/${projectId}/backlog/${itemId}`, {
      method: 'PATCH',
      body: payload,
    })
  },

  /** Удаляет задачу из бэклога. */
  remove(projectId: string, itemId: string): Promise<void> {
    return apiRequest<void>(`/projects/${projectId}/backlog/${itemId}`, {
      method: 'DELETE',
    })
  },

  /** Изменяет порядок задач бэклога с проверкой backlog_version. */
  reorder(projectId: string, payload: BacklogReorderRequest): Promise<BacklogListResponse> {
    return apiRequest<BacklogListResponse>(`/projects/${projectId}/backlog/reorder`, {
      method: 'POST',
      body: payload,
    })
  },

  /** Запрашивает у сервера сформированный бриф задачи для исполнителя. */
  agentBrief(projectId: string, itemId: string): Promise<AgentBriefOut> {
    return apiRequest<AgentBriefOut>(`/projects/${projectId}/backlog/${itemId}/agent-brief`, {
      method: 'POST',
    })
  },
}
