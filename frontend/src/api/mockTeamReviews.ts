import { checkVersion, MockApiError, readStored, writeStored } from './mockStorage'
import type { TeamReviewCreate, TeamReviewUpdate } from './types'
import type {
  ReviewImprovementItem,
  TeamReviewItemsData,
  TeamReviewKind,
  TeamReviewOut,
} from './types'

export const MAX_REVIEW_LIST_ITEMS = 30
export const MAX_REVIEW_LINE_LENGTH = 500
export const MAX_REVIEW_SUMMARY_LENGTH = 4000

export const TEAM_REVIEW_KIND_LABELS: Record<TeamReviewKind, string> = {
  daily: 'Daily',
  demo: 'Demo',
  retro: 'Retro',
}

export type ReviewStringSectionKey =
  | 'completed'
  | 'planned'
  | 'blockers'
  | 'demonstrated'
  | 'feedback'

export const REVIEW_SECTION_LABELS: Record<ReviewStringSectionKey, string> = {
  completed: 'Сделано',
  planned: 'В планах',
  blockers: 'Блокеры',
  demonstrated: 'Продемонстрировано',
  feedback: 'Обратная связь',
}

function hasOwn<T extends object>(dict: T, key: string): key is Extract<keyof T, string> {
  return Object.prototype.hasOwnProperty.call(dict, key)
}

function isStrictIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false
  const parsed = new Date(`${trimmed}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === trimmed
}

function reviewsKey(projectId: string) {
  return `dreamforge.teamReviews.v1:${projectId}`
}

export function emptyReviewItems(): TeamReviewItemsData {
  return {
    completed: [],
    planned: [],
    blockers: [],
    demonstrated: [],
    feedback: [],
    improvements: [],
  }
}

export function createTeamReviewDraft(
  kind: TeamReviewKind,
  sprintId: string | null,
): TeamReviewOut {
  const now = new Date().toISOString()
  return {
    id: `rev-${crypto.randomUUID().slice(0, 8)}`,
    project_id: 'demo-project',
    sprint_id: sprintId,
    kind,
    review_date: now.slice(0, 10),
    author_user_id: 'user-anna',
    version: 1,
    summary: '',
    items: emptyReviewItems(),
    created_at: now,
    updated_at: now,
  }
}

function isValidStringList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= MAX_REVIEW_LIST_ITEMS &&
    value.every(
      line => typeof line === 'string' && line.trim().length > 0 && line.length <= MAX_REVIEW_LINE_LENGTH,
    )
  )
}

function isValidImprovement(value: unknown): value is ReviewImprovementItem {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  if (
    typeof record.action !== 'string' ||
    !record.action.trim() ||
    record.action.length > MAX_REVIEW_LINE_LENGTH
  ) {
    return false
  }
  if (
    record.owner_user_id !== undefined &&
    record.owner_user_id !== null &&
    typeof record.owner_user_id !== 'string'
  ) {
    return false
  }
  if (
    record.due_date !== undefined &&
    record.due_date !== null &&
    !isStrictIsoDate(record.due_date)
  ) {
    return false
  }
  return true
}

export function isValidTeamReview(value: unknown): value is TeamReviewOut {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  if (
    typeof record.id !== 'string' ||
    !record.id.trim() ||
    typeof record.project_id !== 'string' ||
    (record.sprint_id !== null && typeof record.sprint_id !== 'string') ||
    typeof record.kind !== 'string' ||
    !hasOwn(TEAM_REVIEW_KIND_LABELS, record.kind) ||
    !isStrictIsoDate(record.review_date) ||
    typeof record.version !== 'number' ||
    !Number.isFinite(record.version) ||
    typeof record.summary !== 'string' ||
    record.summary.length > MAX_REVIEW_SUMMARY_LENGTH ||
    typeof record.created_at !== 'string' ||
    typeof record.updated_at !== 'string'
  ) {
    return false
  }
  const items = record.items as Record<string, unknown> | undefined
  if (!items || typeof items !== 'object') return false
  return (
    isValidStringList(items.completed) &&
    isValidStringList(items.planned) &&
    isValidStringList(items.blockers) &&
    isValidStringList(items.demonstrated) &&
    isValidStringList(items.feedback) &&
    Array.isArray(items.improvements) &&
    items.improvements.length <= MAX_REVIEW_LIST_ITEMS &&
    items.improvements.every(isValidImprovement)
  )
}

export const teamReviewsApi = {
  read(projectId: string): TeamReviewOut[] {
    const raw = readStored<unknown>(reviewsKey(projectId), [])
    return Array.isArray(raw) ? raw.filter(isValidTeamReview).map(review => ({ ...review, project_id: projectId })) : []
  },

  async create(projectId: string, authorId: string, payload: TeamReviewCreate): Promise<TeamReviewOut> {
    const base = createTeamReviewDraft(payload.kind, payload.sprint_id ?? null)
    const saved: TeamReviewOut = {
      ...base, project_id: projectId, author_user_id: authorId, version: 1,
      review_date: payload.review_date ?? base.review_date, summary: payload.summary ?? '',
      items: { ...base.items, ...payload.items },
    }
    if (!isValidTeamReview(saved)) throw new MockApiError(422, 'VALIDATION_ERROR', 'Проверьте поля и дату встречи.')
    writeStored(reviewsKey(projectId), [saved, ...teamReviewsApi.read(projectId)])
    return saved
  },

  async update(projectId: string, reviewId: string, { expected_version, ...patch }: TeamReviewUpdate): Promise<TeamReviewOut> {
    const reviews = teamReviewsApi.read(projectId)
    const review = reviews.find(item => item.id === reviewId)
    if (!review) throw new MockApiError(404, 'NOT_FOUND', 'Встреча не найдена.')
    checkVersion(expected_version, review.version, 'REVIEW_VERSION_CONFLICT')
    const saved: TeamReviewOut = {
      ...review,
      ...patch,
      review_date: patch.review_date ?? review.review_date,
      version: review.version + 1,
      updated_at: new Date().toISOString(),
    }
    if (!isValidTeamReview(saved)) throw new MockApiError(422, 'VALIDATION_ERROR', 'Проверьте поля и дату встречи.')
    writeStored(reviewsKey(projectId), reviews.map(item => item.id === reviewId ? saved : item))
    return saved
  },
}
