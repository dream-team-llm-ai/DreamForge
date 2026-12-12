import type { ToolId } from '../workspace/panels'
import type {
  ArtifactModule,
  BacklogItemOut,
  OnboardingOut,
  OverviewModuleOut,
  OverviewModuleStatus,
  OverviewPhaseOut,
  ProjectOverviewOut,
  ProjectStatus,
  SprintDetailOut,
} from './types'

export type ProjectOverviewModuleKey =
  | 'ikr'
  | 'research_plan'
  | 'research_analysis'
  | 'smarter'
  | 'canvas'
  | 'story_map'
  | 'backlog'
  | 'sprint'

export const ARTIFACT_REVIEW_CHAIN: readonly ArtifactModule[] = [
  'ikr',
  'research_plan',
  'research_analysis',
  'smarter',
  'canvas',
  'story_map',
] as const

export const OVERVIEW_MODULE_ORDER = [
  'ikr',
  'research_plan',
  'smarter',
  'canvas',
  'story_map',
  'backlog',
  'sprint',
] as const satisfies readonly ProjectOverviewModuleKey[]

export const OVERVIEW_STATUS_LABELS: Record<OverviewModuleStatus, string> = {
  not_started: 'Не начато',
  in_progress: 'В работе',
  done: 'Готово',
}

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  not_started: 'Не начат',
  in_progress: 'В работе',
  completed: 'Завершён',
}

const RECOMMENDED_STEP_LABELS: Record<(typeof OVERVIEW_MODULE_ORDER)[number], string> = {
  ikr: 'Сформулировать ИКР',
  research_plan: 'Составить план исследования',
  smarter: 'Оформить цель SMARTER',
  canvas: 'Заполнить Lean Canvas',
  story_map: 'Построить User Story Map',
  backlog: 'Сформировать бэклог продукта',
  sprint: 'Спланировать спринт',
}

const RECOMMENDED_STEP_DETAILS: Record<
  ProjectOverviewModuleKey | 'general',
  { hint: string; ctaLabel: string }
> = {
  general: {
    hint: 'Обсудите идею с ИИ-тренером, чтобы сформулировать проблему и ценность продукта.',
    ctaLabel: 'Обсудить в тренере',
  },
  ikr: {
    hint: 'Определите, какую ценность должен получать пользователь вашего продукта.',
    ctaLabel: 'Открыть ИКР',
  },
  research_plan: {
    hint: 'Зафиксируйте цели, вопросы, гипотезы и план проверки на целевой аудитории.',
    ctaLabel: 'Открыть План исследования',
  },
  research_analysis: {
    hint: 'Систематизируйте результаты интервью и опросов и проверьте гипотезы.',
    ctaLabel: 'Открыть Анализ исследования',
  },
  smarter: {
    hint: 'Задайте измеримую и ограниченную по времени цель продукта по SMARTER.',
    ctaLabel: 'Открыть SMARTER',
  },
  canvas: {
    hint: 'Опишите ключевые блоки бизнес-модели продукта в Lean Canvas.',
    ctaLabel: 'Открыть Lean Canvas',
  },
  story_map: {
    hint: 'Разложите пользовательские роли, цели и задачи на карте User Story Map.',
    ctaLabel: 'Открыть User Story Map',
  },
  backlog: {
    hint: 'Добавьте задачи в бэклог и оцените их трудоёмкость в часах или SP.',
    ctaLabel: 'Открыть Бэклог',
  },
  sprint: {
    hint: 'Сформируйте и запустите спринт с учётом доступности команды.',
    ctaLabel: 'Открыть Спринты',
  },
}

const COMPLETED_STEP_DETAILS = {
  hint: 'Все основные этапы маршрута завершены. Можно вернуться к целям или обсудить улучшения с тренером.',
  ctaLabel: 'Открыть ИИ-тренер',
}

const MODULE_KEY_TO_TOOL_ID: Record<ProjectOverviewModuleKey | 'general', ToolId> = {
  general: 'trainer',
  ikr: 'ikr',
  research_plan: 'research',
  research_analysis: 'research',
  smarter: 'smarter',
  canvas: 'canvas',
  story_map: 'stories',
  backlog: 'backlog',
  sprint: 'sprints',
}

export interface ArtifactSnapshotInput {
  module_type: ArtifactModule | (string & {})
  status: OverviewModuleStatus | (string & {})
  version: number
  updated_at: string | null
}

export type BacklogEstimateInput = Pick<BacklogItemOut, 'estimate_hours' | 'story_points'>
export type SprintStatusInput = string | Pick<SprintDetailOut, 'status'>

export interface ComputeProjectOverviewParams {
  project_id: string
  title: string
  onboarding_completed: boolean
  onboarding?: Partial<OnboardingOut> | null
  snapshots: readonly ArtifactSnapshotInput[]
  backlog_items?: readonly BacklogEstimateInput[]
  sprints?: readonly SprintStatusInput[]
  extra_statuses?: Partial<Record<string, OverviewModuleStatus>>
}

export interface RecommendedStepCopy {
  title: string
  hint: string
  ctaLabel: string
  toolId: ToolId
  isTrainer: boolean
}

function normalizeModuleStatus(rawStatus: string | null | undefined): OverviewModuleStatus {
  if (rawStatus === 'done') return 'done'
  if (rawStatus === 'in_progress') return 'in_progress'
  return 'not_started'
}

/** Приводит ISO-дату к UTC-миллисекундам как _normalize_snapshot_utc на backend. */
function parseUtcMs(value: string | null | undefined): number | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  let normalized = trimmed
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)
    if (!hasTz) normalized = trimmed.replace(' ', 'T') + 'Z'
  }
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : null
}

/** Вычисляет needs_review вдоль цепочки ikr -> research_plan -> ... -> story_map. */
export function computeNeedsReviewMap(
  snapshots: readonly ArtifactSnapshotInput[],
): Record<ArtifactModule, boolean> {
  const byModule = new Map<string, ArtifactSnapshotInput>()
  for (const snap of snapshots) {
    byModule.set(snap.module_type, snap)
  }

  const result: Record<ArtifactModule, boolean> = {
    ikr: false,
    research_plan: false,
    research_analysis: false,
    smarter: false,
    canvas: false,
    story_map: false,
  }
  let maxUpstreamMs: number | null = null

  for (const moduleName of ARTIFACT_REVIEW_CHAIN) {
    const snap = byModule.get(moduleName)
    if (!snap || snap.status === 'not_started' || snap.version <= 0 || snap.updated_at === null) {
      result[moduleName] = false
      continue
    }

    const curMs = parseUtcMs(snap.updated_at)
    if (curMs === null) {
      result[moduleName] = false
      continue
    }

    result[moduleName] = maxUpstreamMs !== null && maxUpstreamMs > curMs
    if (maxUpstreamMs === null || curMs > maxUpstreamMs) {
      maxUpstreamMs = curMs
    }
  }

  return result
}

/** Вычисляет статус раздела backlog в обзоре проекта по backend/app/schemas/backlog.py. */
export function computeBacklogOverviewStatus(
  items: readonly BacklogEstimateInput[],
): OverviewModuleStatus {
  if (items.length === 0) return 'not_started'
  if (items.some(item => item.estimate_hours !== null || item.story_points !== null)) return 'done'
  return 'in_progress'
}

/** Вычисляет статус раздела sprint в обзоре проекта по backend/app/schemas/sprint.py. */
export function computeSprintOverviewStatus(
  sprints: readonly SprintStatusInput[],
): OverviewModuleStatus {
  const statuses = sprints.map(item => (typeof item === 'string' ? item : item.status))
  if (statuses.some(status => status === 'active' || status === 'completed')) return 'done'
  if (statuses.some(status => status === 'draft')) return 'in_progress'
  return 'not_started'
}

/** Преобразует ключ этапа обзора в ToolId рабочего пространства. */
export function moduleKeyToToolId(
  key: ProjectOverviewModuleKey | 'general' | (string & {}) | null | undefined,
): ToolId | null {
  if (!key) return null
  return Object.hasOwn(MODULE_KEY_TO_TOOL_ID, key)
    ? MODULE_KEY_TO_TOOL_ID[key as ProjectOverviewModuleKey | 'general']
    : null
}

/** Возвращает локализованный заголовок, подсказку и CTA для рекомендованного шага. */
export function getRecommendedStepCopy(overview: ProjectOverviewOut): RecommendedStepCopy {
  const stage = overview.current_stage
  if (stage === 'general') {
    const details = RECOMMENDED_STEP_DETAILS.general
    return {
      title: overview.recommended_step || 'Разобрать идею',
      hint: details.hint,
      ctaLabel: details.ctaLabel,
      toolId: 'trainer',
      isTrainer: true,
    }
  }
  if (stage && Object.hasOwn(RECOMMENDED_STEP_DETAILS, stage)) {
    const key = stage as ProjectOverviewModuleKey
    const details = RECOMMENDED_STEP_DETAILS[key]
    return {
      title: overview.recommended_step,
      hint: details.hint,
      ctaLabel: details.ctaLabel,
      toolId: MODULE_KEY_TO_TOOL_ID[key],
      isTrainer: false,
    }
  }
  return {
    title: overview.recommended_step || 'Уточнить цели проекта',
    hint: COMPLETED_STEP_DETAILS.hint,
    ctaLabel: COMPLETED_STEP_DETAILS.ctaLabel,
    toolId: 'trainer',
    isTrainer: true,
  }
}

/** Собирает обзор проекта (3 фазы, needs_review, current_stage, project_status) 1-в-1 с backend. */
export function computeProjectOverview(params: ComputeProjectOverviewParams): ProjectOverviewOut {
  const {
    project_id,
    title,
    onboarding_completed,
    onboarding,
    snapshots,
    backlog_items,
    sprints,
    extra_statuses,
  } = params

  const statuses: Record<string, OverviewModuleStatus> = {}
  for (const snap of snapshots) {
    statuses[snap.module_type] = normalizeModuleStatus(snap.status)
  }
  if (backlog_items !== undefined) {
    statuses.backlog = computeBacklogOverviewStatus(backlog_items)
  }
  if (sprints !== undefined) {
    statuses.sprint = computeSprintOverviewStatus(sprints)
  }
  if (extra_statuses) {
    for (const [modKey, modStatus] of Object.entries(extra_statuses)) {
      if (modStatus) statuses[modKey] = modStatus
    }
  }

  const needsReview = computeNeedsReviewMap(snapshots)
  const statusOf = (key: string): OverviewModuleStatus => statuses[key] ?? 'not_started'

  const phase1Modules: OverviewModuleOut[] = [
    { key: 'ikr', title: 'ИКР', status: statusOf('ikr'), needs_review: needsReview.ikr },
    {
      key: 'research_plan',
      title: 'План исследования',
      status: statusOf('research_plan'),
      needs_review: needsReview.research_plan,
    },
  ]
  const phase2Modules: OverviewModuleOut[] = [
    { key: 'smarter', title: 'SMARTER', status: statusOf('smarter'), needs_review: needsReview.smarter },
    { key: 'canvas', title: 'Lean Canvas', status: statusOf('canvas'), needs_review: needsReview.canvas },
    {
      key: 'story_map',
      title: 'User Story Map',
      status: statusOf('story_map'),
      needs_review: needsReview.story_map,
    },
  ]
  const phase3Modules: OverviewModuleOut[] = [
    { key: 'backlog', title: 'Бэклог', status: statusOf('backlog'), needs_review: false },
    { key: 'sprint', title: 'Спринт', status: statusOf('sprint'), needs_review: false },
  ]

  const countDone = (modules: readonly OverviewModuleOut[]) =>
    modules.filter(mod => mod.status === 'done').length

  const phases: OverviewPhaseOut[] = [
    {
      key: 'research',
      title: 'Исследование',
      done: countDone(phase1Modules),
      total: 2,
      modules: phase1Modules,
    },
    {
      key: 'design',
      title: 'Проектирование',
      done: countDone(phase2Modules),
      total: 3,
      modules: phase2Modules,
    },
    {
      key: 'implementation',
      title: 'Разработка',
      done: countDone(phase3Modules),
      total: 2,
      modules: phase3Modules,
    },
  ]

  let current_stage: string | null
  let recommended_step: string
  if (onboarding?.needs_idea_help === true && statusOf('ikr') !== 'done') {
    current_stage = 'general'
    recommended_step = 'Разобрать идею'
  } else {
    const nextStage = OVERVIEW_MODULE_ORDER.find(modKey => statusOf(modKey) !== 'done') ?? null
    current_stage = nextStage
    recommended_step = nextStage !== null ? RECOMMENDED_STEP_LABELS[nextStage] : 'Уточнить цели проекта'
  }

  let project_status: ProjectStatus
  if (OVERVIEW_MODULE_ORDER.every(modKey => statusOf(modKey) === 'done')) {
    project_status = 'completed'
  } else if (
    [...OVERVIEW_MODULE_ORDER, 'research_analysis'].every(modKey => statusOf(modKey) === 'not_started')
  ) {
    project_status = 'not_started'
  } else {
    project_status = 'in_progress'
  }

  return {
    project_id,
    title,
    onboarding_completed,
    recommended_step,
    current_stage,
    project_status,
    phases,
  }
}
