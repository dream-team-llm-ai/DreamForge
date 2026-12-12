import { apiRequest } from './client'
import type {
  TeamReviewCreate,
  TeamReviewItemsData,
  TeamReviewKind,
  TeamReviewOut,
  TeamReviewUpdate,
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

/** Создаёт пустую структуру секций встречи команды. */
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

/** Создаёт локальный черновик встречи команды (Daily / Demo / Retro). */
export function createTeamReviewDraft(
  kind: TeamReviewKind,
  sprintId: string | null,
): TeamReviewOut {
  const now = new Date().toISOString()
  return {
    id: `rev-${crypto.randomUUID().slice(0, 8)}`,
    project_id: '',
    sprint_id: sprintId,
    kind,
    review_date: now.slice(0, 10),
    author_user_id: null,
    version: 0,
    summary: '',
    items: emptyReviewItems(),
    created_at: now,
    updated_at: now,
  }
}

export interface TeamReviewsListOptions {
  kind?: TeamReviewKind
  sprint_id?: string
  signal?: AbortSignal
}

/** HTTP-клиент встреч команды (Daily / Demo / Retro). */
export const teamReviewsApi = {
  /** Загружает список записей встреч команды по проекту. */
  list(projectId: string, options?: TeamReviewsListOptions): Promise<TeamReviewOut[]> {
    const params = new URLSearchParams()
    if (options?.kind) params.set('kind', options.kind)
    if (options?.sprint_id) params.set('sprint_id', options.sprint_id)
    const qs = params.toString()
    return apiRequest<TeamReviewOut[]>(
      qs ? `/projects/${projectId}/team-reviews?${qs}` : `/projects/${projectId}/team-reviews`,
      { signal: options?.signal },
    )
  },

  /** Создаёт новую запись встречи команды. */
  create(projectId: string, payload: TeamReviewCreate): Promise<TeamReviewOut> {
    return apiRequest<TeamReviewOut>(`/projects/${projectId}/team-reviews`, {
      method: 'POST',
      body: payload,
    })
  },

  /** Частично обновляет запись встречи команды с оптимистичной блокировкой. */
  update(
    projectId: string,
    reviewId: string,
    payload: TeamReviewUpdate,
  ): Promise<TeamReviewOut> {
    return apiRequest<TeamReviewOut>(`/projects/${projectId}/team-reviews/${reviewId}`, {
      method: 'PATCH',
      body: payload,
    })
  },
}
