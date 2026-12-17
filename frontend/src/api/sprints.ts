import { ApiError, apiRequest, errorMessage } from './client'
import type {
  CapacityUnit,
  ProjectMemberOut,
  SprintCapacitySummary,
  SprintCreate,
  SprintDetailOut,
  SprintItemsReplaceRequest,
  SprintOut,
  SprintStatus,
  SprintUpdate,
  TeamAvailability,
} from './types'

const CAPACITY_EPSILON = 1e-9

export const SPRINT_STATUS_LABELS: Record<SprintStatus, string> = {
  draft: 'Черновик',
  active: 'Активный',
  completed: 'Завершён',
}

export interface SprintCapacityItemInput {
  id: string
  estimate_hours: number | null
  story_points: number | null
}

export function round2(value: number): number {
  if (!Number.isFinite(value)) return value
  const sign = value < 0 ? -1 : 1
  const abs = Math.abs(value)
  const str = abs.toString()
  const shifted = str.includes('e') || str.includes('E') ? abs * 100 : Number(`${str}e2`)
  const rounded = sign * Number(`${Math.round(shifted)}e-2`)
  return Object.is(rounded, -0) ? 0 : rounded
}

/** Локальный расчёт ёмкости спринта, согласованный с backend/app/schemas/sprint.py. */
export function computeSprintCapacity(params: {
  capacity_unit: CapacityUnit
  capacity_limit: number | null
  team_availability: TeamAvailability
  items: readonly SprintCapacityItemInput[]
}): SprintCapacitySummary {
  const { capacity_unit, capacity_limit, team_availability, items } = params

  const raw_member_hours = round2(
    team_availability.members.reduce((sum, member) => sum + member.hours, 0),
  )
  const reserve_hours = round2(team_availability.reserve_hours)
  const available_hours = round2(Math.max(0, raw_member_hours - reserve_hours))

  let effectiveLimit: number
  if (capacity_limit !== null) {
    effectiveLimit = round2(capacity_limit)
  } else if (capacity_unit === 'hours') {
    effectiveLimit = available_hours
  } else {
    throw new ApiError(422, 'VALIDATION_ERROR', "Для capacity_unit='sp' требуется явный capacity_limit")
  }

  let plannedRaw = 0
  const unestimated_item_ids: string[] = []
  for (const item of items) {
    const estimate = capacity_unit === 'hours' ? item.estimate_hours : item.story_points
    if (estimate === null || estimate === undefined) {
      unestimated_item_ids.push(item.id)
    } else {
      plannedRaw += estimate
    }
  }

  const planned_total = round2(plannedRaw)
  const remaining_capacity = round2(effectiveLimit - planned_total)
  const over_capacity = (planned_total - effectiveLimit) > CAPACITY_EPSILON

  return {
    capacity_unit,
    capacity_limit: effectiveLimit,
    raw_member_hours,
    available_hours,
    reserve_hours,
    planned_total,
    remaining_capacity,
    over_capacity,
    unestimated_item_ids,
    unestimated_count: unestimated_item_ids.length,
  }
}

/** Проверяет, можно ли запустить спринт (draft, без перегруза и без второго активного). */
export function canStartSprint(
  sprint: SprintDetailOut,
  allSprints: readonly SprintDetailOut[],
): boolean {
  if (sprint.status !== 'draft') return false
  if (sprint.capacity_summary.over_capacity) return false
  if (sprint.start_date && sprint.end_date && sprint.end_date < sprint.start_date) return false
  return !allSprints.some(other => other.id !== sprint.id && other.status === 'active')
}

/** Создаёт локальный черновик спринта до отправки на сервер. */
export function createSprintDraft(
  number: number,
  members: readonly ProjectMemberOut[],
  projectId: string,
): SprintDetailOut {
  const now = new Date().toISOString()
  const team_availability: TeamAvailability = {
    members: members.map(member => ({ user_id: member.user_id, hours: 0 })),
    reserve_hours: 0,
    notes: '',
  }
  const capacity_summary = computeSprintCapacity({
    capacity_unit: 'hours',
    capacity_limit: null,
    team_availability,
    items: [],
  })

  return {
    id: crypto.randomUUID(),
    project_id: projectId,
    number,
    title: `Спринт ${number}`,
    status: 'draft',
    goal: '',
    start_date: null,
    end_date: null,
    team_availability,
    capacity_unit: 'hours',
    capacity_limit: capacity_summary.capacity_limit,
    implementation_plan: [],
    definition_of_done: '',
    version: 0,
    capacity_summary,
    created_at: now,
    updated_at: now,
    items: [],
  }
}

/** HTTP-клиент спринтов проекта и управления их составом/статусами. */
export const sprintsApi = {
  /** Загружает краткий список спринтов проекта. */
  list(projectId: string, signal?: AbortSignal): Promise<SprintOut[]> {
    return apiRequest<SprintOut[]>(`/projects/${projectId}/sprints`, { signal })
  },

  /** Загружает детальную карточку спринта с привязанными задачами бэклога. */
  get(projectId: string, sprintId: string, signal?: AbortSignal): Promise<SprintDetailOut> {
    return apiRequest<SprintDetailOut>(`/projects/${projectId}/sprints/${sprintId}`, { signal })
  },

  /** Загружает список спринтов и параллельно догружает детали каждого спринта. */
  async listDetails(projectId: string, signal?: AbortSignal): Promise<SprintDetailOut[]> {
    const sprints = await sprintsApi.list(projectId, signal)
    return Promise.all(sprints.map(sprint => sprintsApi.get(projectId, sprint.id, signal)))
  },

  /** Создаёт новый спринт. */
  create(projectId: string, payload: SprintCreate): Promise<SprintDetailOut> {
    return apiRequest<SprintDetailOut>(`/projects/${projectId}/sprints`, {
      method: 'POST',
      body: payload,
    })
  },

  /** Обновляет метаданные и доступность команды в спринте. */
  update(projectId: string, sprintId: string, payload: SprintUpdate): Promise<SprintDetailOut> {
    return apiRequest<SprintDetailOut>(`/projects/${projectId}/sprints/${sprintId}`, {
      method: 'PATCH',
      body: payload,
    })
  },

  /** Полностью заменяет состав задач бэклога внутри спринта. */
  replaceItems(
    projectId: string,
    sprintId: string,
    payload: SprintItemsReplaceRequest,
  ): Promise<SprintDetailOut> {
    return apiRequest<SprintDetailOut>(`/projects/${projectId}/sprints/${sprintId}/items`, {
      method: 'PUT',
      body: payload,
    })
  },

  /** Переводит черновик спринта в статус active. */
  start(projectId: string, sprintId: string, expectedVersion?: number): Promise<SprintDetailOut> {
    const qs = expectedVersion !== undefined ? `?expected_version=${expectedVersion}` : ''
    return apiRequest<SprintDetailOut>(`/projects/${projectId}/sprints/${sprintId}/start${qs}`, {
      method: 'POST',
    })
  },

  /** Завершает активный спринт. */
  complete(projectId: string, sprintId: string, expectedVersion?: number): Promise<SprintDetailOut> {
    const qs = expectedVersion !== undefined ? `?expected_version=${expectedVersion}` : ''
    return apiRequest<SprintDetailOut>(`/projects/${projectId}/sprints/${sprintId}/complete${qs}`, {
      method: 'POST',
    })
  },
}

/** Форматирует ошибки API спринтов (ёмкость, второй активный спринт, конфликт версий). */
export function formatSprintError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback
  if (error.code === 'SPRINT_CAPACITY_EXCEEDED') {
    const planned = error.details?.planned_total
    const limit = error.details?.capacity_limit
    if (typeof planned === 'number' && typeof limit === 'number') {
      return `Превышена ёмкость спринта (${planned} из ${limit}). Уменьшите состав задач или увеличьте лимит.`
    }
    return error.message || 'Превышена доступная ёмкость спринта. Уменьшите состав задач или скорректируйте лимит.'
  }
  if (error.code === 'ACTIVE_SPRINT_EXISTS') {
    return 'Нельзя запустить спринт: в проекте уже есть активный спринт. Сначала завершите текущий активный спринт.'
  }
  if (error.code === 'SPRINT_VERSION_CONFLICT' || error.code === 'VERSION_CONFLICT') {
    return 'Спринт был изменён в другой вкладке или другим участником.'
  }
  return errorMessage(error, fallback)
}
