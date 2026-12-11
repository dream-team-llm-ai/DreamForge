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

function reviewsKey(email: string) {
  return `dreamforge.teamReviews.v1:${email.trim().toLowerCase()}`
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

function demoReviews(): TeamReviewOut[] {
  return [
    {
      id: 'rev-daily-1',
      project_id: 'demo-project',
      sprint_id: 'sprint-1',
      kind: 'daily',
      review_date: '2026-12-10',
      author_user_id: 'user-anna',
      version: 1,
      summary: 'Синхронизировали парсер банковской выписки и макет экрана загрузки.',
      items: {
        completed: ['Разобраны форматы выписок Т-Банка и Сбера для регулярных списаний'],
        planned: ['Доделать нормализацию категорий подписок до вечера'],
        blockers: ['Нужен ещё один тестовый обезличенный CSV без персональных данных'],
        demonstrated: [],
        feedback: [],
        improvements: [],
      },
      created_at: '2026-12-10T09:15:00Z',
      updated_at: '2026-12-10T09:15:00Z',
    },
    {
      id: 'rev-demo-1',
      project_id: 'demo-project',
      sprint_id: 'sprint-1',
      kind: 'demo',
      review_date: '2026-12-11',
      author_user_id: 'user-mikhail',
      version: 1,
      summary: 'Показали команде сквозной разбор тестовой выписки и список найденных автосписаний.',
      items: {
        completed: ['Импорт CSV и выделение повторяющихся платежей с периодом 28–31 день'],
        planned: [],
        blockers: [],
        demonstrated: [
          'Список найденных подписок с суммой за месяц и ближайшей датой списания',
        ],
        feedback: ['Пользователи просят сразу подсвечивать подписки, по которым давно не было активности'],
        improvements: [
          {
            action: 'Добавить блок пояснения о локальной обработке выписки перед кнопкой загрузки',
            owner_user_id: 'user-elena',
            due_date: '2026-12-13',
          },
        ],
      },
      created_at: '2026-12-11T17:00:00Z',
      updated_at: '2026-12-11T17:00:00Z',
    },
    {
      id: 'rev-retro-1',
      project_id: 'demo-project',
      sprint_id: 'sprint-1',
      kind: 'retro',
      review_date: '2026-12-11',
      author_user_id: 'user-anna',
      version: 1,
      summary: 'Ядро парсера закрыли вовремя, но контрактный тест интеграции отложили на последний день.',
      items: {
        completed: ['Стабильный формат ответа по найденным подпискам без лишних полей'],
        planned: [],
        blockers: ['Позднее согласование граничных случаев по датам списаний в феврале'],
        demonstrated: [],
        feedback: ['Короткие 15-минутные синки утром помогли быстрее снимать вопросы по API'],
        improvements: [
          {
            action: 'Фиксировать тестовые фикстуры и граничные кейсы до начала вёрстки экрана',
            owner_user_id: 'user-ivan',
            due_date: '2026-12-14',
          },
        ],
      },
      created_at: '2026-12-11T18:10:00Z',
      updated_at: '2026-12-11T18:10:00Z',
    },
  ]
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
  read(email: string): TeamReviewOut[] {
    try {
      const raw = JSON.parse(localStorage.getItem(reviewsKey(email)) ?? 'null')
      if (!Array.isArray(raw)) return demoReviews()
      return raw.filter(isValidTeamReview)
    } catch {
      return demoReviews()
    }
  },

  save(email: string, reviews: readonly TeamReviewOut[]): void {
    localStorage.setItem(reviewsKey(email), JSON.stringify(reviews))
  },
}
