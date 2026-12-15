import { ApiError, apiRequest, errorMessage } from './client'
import { todayLocalIso } from './date'
import type {
  ImprovementStatus,
  ReviewImprovementItem,
  TeamReviewCreate,
  TeamReviewItemsData,
  TeamReviewKind,
  TeamReviewOut,
  TeamReviewUpdate,
} from './types'

export const MAX_REVIEW_LIST_ITEMS = 30
export const MAX_REVIEW_LINE_LENGTH = 500
export const MAX_REVIEW_SUMMARY_LENGTH = 4000
export const MAX_IMPROVEMENT_OUTCOME_LENGTH = 1000
export const RETRO_PROMISE_CONFLICT_MESSAGE =
  'Предыдущее Retro обновил другой участник. Обновите встречи команды и подтвердите выполнение ещё раз.'

export const IMPROVEMENT_STATUS_LABELS: Record<ImprovementStatus, string> = {
  open: 'Открыто',
  done: 'Выполнено',
}

export interface RetroPromiseItem {
  sourceReview: TeamReviewOut
  improvementIndex: number
  item: ReviewImprovementItem
}

export interface ConfirmRetroPromiseResult {
  ok: boolean
  conflict: boolean
  message: string
  review?: TeamReviewOut
}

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
  now: Date = new Date(),
): TeamReviewOut {
  const nowIso = now.toISOString()
  return {
    id: `rev-${crypto.randomUUID().slice(0, 8)}`,
    project_id: '',
    sprint_id: sprintId,
    kind,
    review_date: todayLocalIso(now),
    author_user_id: null,
    version: 0,
    summary: '',
    items: emptyReviewItems(),
    created_at: nowIso,
    updated_at: nowIso,
  }
}

/** Сравнивает встречи команды в порядке от новых к старым (review_date, created_at, id). */
export function compareTeamReviewsDesc(a: TeamReviewOut, b: TeamReviewOut): number {
  const byDate = b.review_date.localeCompare(a.review_date)
  if (byDate !== 0) return byDate
  const parsedA = Date.parse(a.created_at)
  const parsedB = Date.parse(b.created_at)
  if (!Number.isNaN(parsedA) && !Number.isNaN(parsedB) && parsedB !== parsedA) {
    return parsedB - parsedA
  }
  const byCreated = b.created_at.localeCompare(a.created_at)
  if (byCreated !== 0) return byCreated
  return b.id.localeCompare(a.id)
}

/** Собирает открытые обещания из предыдущих Retro и обещания, закрытые в текущем Retro. */
export function collectPreviousRetroPromises(
  reviews: TeamReviewOut[],
  currentReview: TeamReviewOut,
): RetroPromiseItem[] {
  if (currentReview.kind !== 'retro') return []
  const candidates = reviews
    .filter(candidate => candidate.kind === 'retro' && candidate.id !== currentReview.id)
    .sort(compareTeamReviewsDesc)

  const collected: RetroPromiseItem[] = []
  for (const candidate of candidates) {
    const isPrevious = compareTeamReviewsDesc(candidate, currentReview) > 0
    for (const [index, item] of candidate.items.improvements.entries()) {
      const verifiedHere = item.verified_in_review_id === currentReview.id
      if (verifiedHere || (isPrevious && item.status !== 'done')) {
        collected.push({ sourceReview: candidate, improvementIndex: index, item })
      }
    }
  }
  return collected
}

/** Формирует обновлённую копию предыдущего Retro с подтверждённым обещанием и наблюдением. */
export function buildVerifiedPromiseReview(params: {
  sourceReview: TeamReviewOut
  improvementIndex: number
  currentReviewId: string
  outcomeNote: string
  verifiedAt?: string
}): TeamReviewOut {
  const trimmed = params.outcomeNote.trim()
  if (!trimmed) {
    throw new Error('Опишите фактическое наблюдение об эффекте, чтобы подтвердить выполнение.')
  }
  const improvements = params.sourceReview.items.improvements
  if (params.improvementIndex < 0 || params.improvementIndex >= improvements.length) {
    throw new Error('Указанное обещание не найдено в предыдущем Retro.')
  }
  const normalizedNote = trimmed.slice(0, MAX_IMPROVEMENT_OUTCOME_LENGTH)
  const verifiedAt = params.verifiedAt ?? todayLocalIso()
  return {
    ...params.sourceReview,
    items: {
      ...params.sourceReview.items,
      improvements: improvements.map((entry, idx) =>
        idx === params.improvementIndex
          ? {
              ...entry,
              status: 'done',
              outcome_note: normalizedNote,
              verified_in_review_id: params.currentReviewId,
              verified_at: verifiedAt,
            }
          : entry,
      ),
    },
  }
}

/** Подтверждает выполнение обещания прошлого Retro с проверкой наблюдения и конфликта версий. */
export async function confirmRetroPromise(params: {
  sourceReview: TeamReviewOut
  improvementIndex: number
  currentReviewId: string
  outcomeNote: string
  verifiedAt?: string
  saveReview: (next: TeamReviewOut, optimistic?: boolean) => Promise<TeamReviewOut>
}): Promise<ConfirmRetroPromiseResult> {
  if (!params.outcomeNote.trim()) {
    return {
      ok: false,
      conflict: false,
      message: 'Опишите фактическое наблюдение об эффекте, чтобы подтвердить выполнение.',
    }
  }
  let nextReview: TeamReviewOut
  try {
    nextReview = buildVerifiedPromiseReview({
      sourceReview: params.sourceReview,
      improvementIndex: params.improvementIndex,
      currentReviewId: params.currentReviewId,
      outcomeNote: params.outcomeNote,
      verifiedAt: params.verifiedAt,
    })
  } catch (err) {
    return {
      ok: false,
      conflict: false,
      message: err instanceof Error ? err.message : 'Не удалось подготовить подтверждение обещания.',
    }
  }

  try {
    const saved = await params.saveReview(nextReview, false)
    return { ok: true, conflict: false, message: '', review: saved }
  } catch (err) {
    const isConflict =
      err instanceof ApiError && (err.code === 'REVIEW_VERSION_CONFLICT' || err.status === 409)
    return {
      ok: false,
      conflict: isConflict,
      message: isConflict
        ? RETRO_PROMISE_CONFLICT_MESSAGE
        : errorMessage(err, 'Не удалось подтвердить выполнение обещания.'),
    }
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
