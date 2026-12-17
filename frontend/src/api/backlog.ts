import { ApiError, apiRequest, errorMessage } from './client'
import type {
  AgentBriefOut,
  BacklogCycleTimeOut,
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
export const MAX_BACKLOG_RESULT_URL = 500

/** Проверяет опциональную ссылку на результат задачи (допускает только http:// и https://). */
export function validateResultUrl(raw: string): { ok: true; value: string | null } | { ok: false; error: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: true, value: null }
  if (trimmed.length > MAX_BACKLOG_RESULT_URL) {
    return { ok: false, error: `Ссылка на результат не должна превышать ${MAX_BACKLOG_RESULT_URL} символов.` }
  }
  if (/[\s\u0000-\u001F\u007F]/.test(trimmed)) {
    return { ok: false, error: 'Ссылка на результат не должна содержать пробелы или управляющие символы.' }
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return { ok: false, error: 'Укажите корректную ссылку, начинающуюся с http:// или https://' }
  }
  try {
    const parsed = new URL(trimmed)
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname.trim()) {
      return { ok: false, error: 'Укажите корректную ссылку, начинающуюся с http:// или https://' }
    }
    return { ok: true, value: trimmed }
  } catch {
    return { ok: false, error: 'Укажите корректную ссылку, начинающуюся с http:// или https://' }
  }
}

/** Возвращает безопасный внешний URL (strictly http/https) или null для защиты от XSS. */
export function safeExternalHttpUrl(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null
  const result = validateResultUrl(raw)
  return result.ok ? result.value : null
}

/** Возвращает result_url для PATCH смены статуса только при реальной правке поля пользователем. */
export function resolveBriefStatusResultUrl(
  dirty: boolean,
  rawUrl: string,
  serverUrl?: string | null,
): { ok: true; value: string | null | undefined } | { ok: false; error: string } {
  if (!dirty) return { ok: true, value: undefined }
  const parsed = validateResultUrl(rawUrl)
  if (!parsed.ok) return parsed
  return {
    ok: true,
    value: parsed.value !== (serverUrl ?? null) ? parsed.value : undefined,
  }
}

function formatTaskCountNoun(count: number): string {
  const abs = Math.abs(Math.trunc(count))
  const mod10 = abs % 10
  const mod100 = abs % 100
  if (mod10 === 1 && mod100 !== 11) return 'задача'
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'задачи'
  return 'задач'
}

/** Форматирует компактную подпись медианы времени выполнения задач (in_progress -> done). */
export function formatBacklogCycleTime(cycleTime?: BacklogCycleTimeOut | null): string {
  if (!cycleTime || cycleTime.sample_size <= 0 || cycleTime.median_hours === null || !Number.isFinite(cycleTime.median_hours)) {
    return 'Медиана выполнения: нет данных'
  }
  const sampleSize = Math.trunc(cycleTime.sample_size)
  let valueText: string
  if (cycleTime.median_hours < 1) {
    const minutes = cycleTime.median_hours * 60
    if (minutes < 1) {
      valueText = '<1 мин'
    } else {
      const roundedMinutes = Math.round(minutes)
      valueText = roundedMinutes >= 60 ? '1 ч' : `${roundedMinutes} мин`
    }
  } else {
    const rounded = Math.round(cycleTime.median_hours * 10) / 10
    valueText = `${rounded.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} ч`
  }
  return `Медиана выполнения: ${valueText} (${sampleSize} ${formatTaskCountNoun(sampleSize)})`
}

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

export const AGENT_BRIEF_CYCLE_STEPS = [
  'Скопируйте задание и передайте внешнему ИИ-агенту вне DreamForge',
  'Проверьте результат по критериям приёмки',
  'Подтвердите выполнение задачи',
] as const

export const AGENT_BRIEF_CONFLICT_MESSAGE =
  'Задача обновилась после открытия задания. Актуальная версия подгружена — проверьте статус и повторите действие.'

export interface AgentBriefAcceptanceState {
  canStartWork: boolean
  canConfirmDone: boolean
  isDone: boolean
  hint: string
}

/** Определяет доступность шагов приёмки владельцем по статусу и отмеченным критериям. */
export function getAgentBriefAcceptanceState(
  status: BacklogStatus,
  criteriaCount: number,
  checkedCount: number,
): AgentBriefAcceptanceState {
  const safeTotal = Math.max(0, criteriaCount)
  const safeChecked = Math.max(0, Math.min(safeTotal, checkedCount))
  if (status === 'done') {
    return {
      canStartWork: false,
      canConfirmDone: false,
      isDone: true,
      hint: 'Выполнение подтверждено владельцем. При необходимости статус можно изменить в редактировании задачи.',
    }
  }
  const canConfirmDone = safeTotal === 0 || safeChecked > 0
  return {
    canStartWork: status === 'todo',
    canConfirmDone,
    isDone: false,
    hint:
      safeTotal === 0
        ? 'Критерии приёмки не заданы: убедитесь в результате и зафиксируйте выполнение.'
        : canConfirmDone
          ? `Проверено критериев: ${safeChecked} из ${safeTotal}. Можно подтвердить выполнение задачи.`
          : 'Отметьте минимум 1 проверенный критерий приёмки, чтобы подтвердить выполнение задачи.',
  }
}

export type BriefStatusUpdateResult =
  | { ok: true; item: BacklogItemOut }
  | { ok: false; conflict: boolean; message: string }

/** Обновляет статус задачи из модалки задания с проверкой expected_version и обработкой 409. */
export async function updateBacklogStatusFromBrief(
  item: Pick<BacklogItemOut, 'id' | 'version'>,
  nextStatus: BacklogStatus,
  onUpdate: (id: string, data: BacklogItemUpdate) => Promise<BacklogItemOut>,
  resultUrl?: string | null,
): Promise<BriefStatusUpdateResult> {
  try {
    const payload: BacklogItemUpdate = {
      status: nextStatus,
      expected_version: item.version,
      ...(resultUrl !== undefined ? { result_url: resultUrl } : {}),
    }
    const updated = await onUpdate(item.id, payload)
    return { ok: true, item: updated }
  } catch (err) {
    if (err instanceof ApiError && err.code === 'BACKLOG_VERSION_CONFLICT') {
      return { ok: false, conflict: true, message: AGENT_BRIEF_CONFLICT_MESSAGE }
    }
    return { ok: false, conflict: false, message: errorMessage(err, 'Не удалось обновить статус задачи.') }
  }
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

  const safeResultUrl = safeExternalHttpUrl(item.result_url)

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
    ...(safeResultUrl ? [`- **Ссылка на результат:** ${safeResultUrl}`] : []),
    '',
    '## Контекст',
    context_summary,
    '',
    '## Критерии приёмки',
    criteriaLines,
    '',
    '## Передача внешнему агенту и приёмка',
    '- Внешний ИИ-агент запускается вне DreamForge; результат проверяет владелец задачи.',
    '- После выполнения проверьте критерии приёмки и подтвердите статус задачи в бэклоге DreamForge.',
  ].join('\n')

  return {
    item_id: item.id,
    executor: item.executor,
    title: item.title,
    brief_markdown,
    acceptance_criteria: [...item.acceptance_criteria],
    context_summary,
    result_url: safeResultUrl,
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

  /** Удаляет задачу из бэклога с опциональной оптимистичной проверкой версии. */
  remove(projectId: string, itemId: string, expectedVersion?: number): Promise<void> {
    const qs = expectedVersion !== undefined
      ? `?${new URLSearchParams({ expected_version: String(expectedVersion) })}`
      : ''
    return apiRequest<void>(`/projects/${projectId}/backlog/${itemId}${qs}`, {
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
