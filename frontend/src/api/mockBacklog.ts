import { checkVersion, MockApiError, readStored, writeStored, saveVersionedRows } from './mockStorage'
import type { BacklogItemCreate, BacklogItemUpdate, BacklogListResponse, BacklogReorderRequest } from './types'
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

function storageKey(projectId: string) {
  return `dreamforge.backlog.v1:${projectId}`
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

function storeItems(projectId: string, version: number, items: BacklogItemOut[]): BacklogListResponse {
  const saved = { backlog_version: version + 1, items }
  writeStored(storageKey(projectId), saved)
  return saved
}

function missingItem(): MockApiError {
  return new MockApiError(404, 'NOT_FOUND', 'Задача бэклога не найдена.')
}

export const backlogApi = {
  read(projectId: string): BacklogListResponse {
    const raw = readStored<BacklogListResponse | BacklogItemOut[]>(storageKey(projectId), [])
    const items = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.items) ? raw.items : [])
    const version = !Array.isArray(raw) && raw && typeof raw.backlog_version === 'number' && Number.isFinite(raw.backlog_version)
      ? raw.backlog_version : 0
    return {
      backlog_version: version,
      items: items.filter(isValidBacklogItem).map(item => ({ ...item, project_id: projectId })),
    }
  },

  async create(projectId: string, data: BacklogItemCreate): Promise<BacklogItemOut> {
    const current = backlogApi.read(projectId)
    const now = new Date().toISOString()
    const saved: BacklogItemOut = {
      id: crypto.randomUUID(), project_id: projectId, title: data.title,
      item_type: data.item_type ?? 'story', priority: data.priority ?? 'medium', status: data.status ?? 'todo',
      epic: data.epic ?? '', assignee_user_id: data.assignee_user_id ?? null, executor: data.executor ?? 'human',
      executor_reason: data.executor_reason ?? '', estimate_hours: data.estimate_hours ?? null,
      story_points: data.story_points ?? null, acceptance_criteria: data.acceptance_criteria ?? [],
      position: current.items.length, version: 1, created_at: now, updated_at: now,
    }
    storeItems(projectId, current.backlog_version, [...current.items, saved])
    return saved
  },

  async update(projectId: string, id: string, { expected_version, ...data }: BacklogItemUpdate): Promise<BacklogItemOut> {
    const current = backlogApi.read(projectId)
    const item = current.items.find(row => row.id === id)
    if (!item) throw missingItem()
    checkVersion(expected_version, item.version, 'BACKLOG_VERSION_CONFLICT')
    const saved = { ...item, ...data, version: item.version + 1, updated_at: new Date().toISOString() }
    storeItems(projectId, current.backlog_version, current.items.map(row => row.id === id ? saved : row))
    return saved
  },

  async remove(projectId: string, id: string): Promise<void> {
    const current = backlogApi.read(projectId)
    if (!current.items.some(row => row.id === id)) throw missingItem()
    const items = current.items.filter(row => row.id !== id).map((row, position) => ({ ...row, position }))
    storeItems(projectId, current.backlog_version, items)
  },

  async reorder(projectId: string, request: BacklogReorderRequest): Promise<BacklogListResponse> {
    const { items, backlog_version } = backlogApi.read(projectId)
    checkVersion(request.backlog_version, backlog_version, 'BACKLOG_VERSION_CONFLICT')
    const without = items.filter(row => row.id !== request.item_id)
    const after = without.findIndex(row => row.id === request.after_item_id)
    if (without.length === items.length || (request.after_item_id && after < 0)) throw missingItem()
    return storeItems(projectId, backlog_version, reorderBacklogItems(items, request.item_id, after + 1))
  },

  async save(projectId: string, { backlog_version, items }: BacklogListResponse): Promise<BacklogListResponse> {
    const current = backlogApi.read(projectId)
    checkVersion(backlog_version, current.backlog_version, 'BACKLOG_VERSION_CONFLICT')
    const saved = {
      backlog_version: current.backlog_version + 1,
      items: saveVersionedRows(projectId, current.items, items, 'BACKLOG_VERSION_CONFLICT'),
    }
    writeStored(storageKey(projectId), saved)
    return saved
  },
}
