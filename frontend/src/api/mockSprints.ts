import { isValidBacklogItem, mockDemoMembers } from './mockBacklog'
import type {
  CapacityUnit,
  ProjectMemberOut,
  SprintCapacitySummary,
  SprintDetailOut,
  SprintStatus,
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

function round2(value: number): number {
  const rounded = Number(value.toFixed(2))
  return Object.is(rounded, -0) ? 0 : rounded
}

/** Точная копия расчёта ёмкости спринта из backend/app/schemas/sprint.py. */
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
    throw new Error("Для capacity_unit='sp' требуется явный capacity_limit")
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

/** В проекте одновременно может быть активен только один непротиворечивый и неперегруженный спринт. */
export function canStartSprint(
  sprint: SprintDetailOut,
  allSprints: readonly SprintDetailOut[],
): boolean {
  if (sprint.status !== 'draft') return false
  if (sprint.capacity_summary.over_capacity) return false
  if (sprint.start_date && sprint.end_date && sprint.end_date < sprint.start_date) return false
  return !allSprints.some(other => other.id !== sprint.id && other.status === 'active')
}

export function createSprintDraft(
  number: number,
  members: readonly ProjectMemberOut[],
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
    project_id: 'demo-project',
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
    version: 1,
    capacity_summary,
    created_at: now,
    updated_at: now,
    items: [],
  }
}

function demoSprints(): SprintDetailOut[] {
  const now = '2026-12-10T10:00:00Z'
  const team_availability: TeamAvailability = {
    members: mockDemoMembers.map((member, index) => ({
      user_id: member.user_id,
      hours: index < 2 ? 16 : 12,
    })),
    reserve_hours: 8,
    notes: '',
  }
  const capacity_summary = computeSprintCapacity({
    capacity_unit: 'hours',
    capacity_limit: null,
    team_availability,
    items: [],
  })

  return [
    {
      id: 'sprint-1',
      project_id: 'demo-project',
      number: 1,
      title: 'Спринт 1',
      status: 'draft',
      goal: '',
      start_date: null,
      end_date: null,
      team_availability,
      capacity_unit: 'hours',
      capacity_limit: capacity_summary.capacity_limit,
      implementation_plan: [],
      definition_of_done: '',
      version: 1,
      capacity_summary,
      created_at: now,
      updated_at: now,
      items: [],
    },
  ]
}

function storageKey(email: string) {
  return `dreamforge.sprints.v1:${email.trim().toLowerCase()}`
}

function isValidPlanItem(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const row = value as Record<string, unknown>
  return (
    typeof row.action === 'string' &&
    (row.executor === 'human' || row.executor === 'agent') &&
    (row.assignee_user_id === undefined || row.assignee_user_id === null || typeof row.assignee_user_id === 'string') &&
    (row.deadline === undefined || row.deadline === null || typeof row.deadline === 'string')
  )
}

function isValidSprint(value: unknown): value is SprintDetailOut {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  const availability = record.team_availability
  if (typeof availability !== 'object' || availability === null || Array.isArray(availability)) return false
  const av = availability as Record<string, unknown>
  const capacityUnitValid = record.capacity_unit === 'hours' || record.capacity_unit === 'sp'
  const capacityLimitValid =
    record.capacity_unit === 'sp'
      ? typeof record.capacity_limit === 'number' &&
        Number.isFinite(record.capacity_limit) &&
        record.capacity_limit >= 0
      : record.capacity_limit === undefined ||
        record.capacity_limit === null ||
        (typeof record.capacity_limit === 'number' &&
          Number.isFinite(record.capacity_limit) &&
          record.capacity_limit >= 0)
  return (
    typeof record.id === 'string' &&
    typeof record.title === 'string' &&
    typeof record.number === 'number' &&
    Number.isFinite(record.number) &&
    typeof record.status === 'string' &&
    Object.prototype.hasOwnProperty.call(SPRINT_STATUS_LABELS, record.status) &&
    typeof record.goal === 'string' &&
    typeof record.definition_of_done === 'string' &&
    capacityUnitValid &&
    capacityLimitValid &&
    (record.start_date === undefined || record.start_date === null || typeof record.start_date === 'string') &&
    (record.end_date === undefined || record.end_date === null || typeof record.end_date === 'string') &&
    typeof record.version === 'number' &&
    Number.isFinite(record.version) &&
    Array.isArray(av.members) &&
    av.members.every(
      m =>
        typeof m === 'object' &&
        m !== null &&
        !Array.isArray(m) &&
        typeof (m as Record<string, unknown>).user_id === 'string' &&
        typeof (m as Record<string, unknown>).hours === 'number' &&
        Number.isFinite((m as Record<string, unknown>).hours),
    ) &&
    typeof av.reserve_hours === 'number' &&
    Number.isFinite(av.reserve_hours) &&
    typeof av.notes === 'string' &&
    Array.isArray(record.implementation_plan) &&
    record.implementation_plan.every(isValidPlanItem) &&
    Array.isArray(record.items) &&
    record.items.every(isValidBacklogItem)
  )
}

export const sprintsApi = {
  read(email: string): SprintDetailOut[] {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey(email)) ?? 'null') as unknown
      if (Array.isArray(saved) && saved.every(isValidSprint)) {
        return saved.map(sprint => ({
          ...sprint,
          capacity_summary: computeSprintCapacity({
            capacity_unit: sprint.capacity_unit,
            capacity_limit: sprint.capacity_limit ?? null,
            team_availability: sprint.team_availability,
            items: sprint.items,
          }),
        }))
      }
    } catch {
      // Демо-режим остаётся рабочим без localStorage.
    }
    return demoSprints()
  },

  save(email: string, sprints: SprintDetailOut[]) {
    localStorage.setItem(storageKey(email), JSON.stringify(sprints))
  },
}
