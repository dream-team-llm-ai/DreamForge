import type { ToolId } from '../workspace/panels'
import { ApiError, apiRequest } from './client'
import type {
  OnboardingPayload,
  OverviewModuleOut,
  OverviewModuleStatus,
  ProjectCreate,
  ProjectOut,
  ProjectOverviewOut,
  ProjectRecapOut,
  ProjectStatus,
  ProjectUpdate,
} from './types'

export type Project = ProjectOut
export const projectDescriptionLimit = 500

export type ProjectOverviewModuleKey =
  | 'ikr'
  | 'research_plan'
  | 'research_analysis'
  | 'smarter'
  | 'canvas'
  | 'story_map'
  | 'backlog'
  | 'sprint'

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

export const OVERVIEW_MODULE_TITLES: Record<ProjectOverviewModuleKey, string> = {
  ikr: 'ИКР',
  research_plan: 'План исследования',
  research_analysis: 'Анализ исследования',
  smarter: 'SMARTER',
  canvas: 'Lean Canvas',
  story_map: 'User Story Map',
  backlog: 'Бэклог',
  sprint: 'Спринт',
}

export const OVERVIEW_IN_PROGRESS_HINTS: Record<ProjectOverviewModuleKey, string> = {
  ikr: 'Для завершения заполните все три уровня ИКР.',
  research_plan: 'Для завершения заполните цели, вопросы, аудиторию, план действий и ожидаемые результаты.',
  research_analysis: 'Для завершения зафиксируйте итог, выводы и следующие действия.',
  smarter: 'Для завершения заполните все 7 критериев цели.',
  canvas: 'Для завершения заполните основные блоки Lean Canvas.',
  story_map: 'Для завершения добавьте роли, цели и задачи на карту.',
  backlog: 'Для завершения добавьте и оцените хотя бы одну задачу в часах или SP.',
  sprint: 'Для завершения соберите и запустите спринт с задачами.',
}

export interface OverviewReviewAlert {
  targetKey: string
  targetTitle: string
  triggerKey: ProjectOverviewModuleKey | null
  triggerTitle: string | null
  toolId: ToolId | null
  reason: string
  actionLabel: string
}

export interface OverviewModuleDisplay {
  badgeKind: 'review' | 'status'
  badgeLabel: string
  statusClass: OverviewModuleStatus
  note: string | null
  triggerTitle: string | null
}

/** Определяет приоритетный бейдж строки маршрута на Обзоре без конфликта «Готово» и «Нужно пересмотреть». */
export function getOverviewModuleDisplay(mod: OverviewModuleOut): OverviewModuleDisplay {
  if (!mod.needs_review) {
    const badgeLabel =
      mod.key === 'backlog' && mod.status === 'done'
        ? 'Есть оценённая задача'
        : OVERVIEW_STATUS_LABELS[mod.status]
    const note =
      mod.status === 'in_progress' && Object.hasOwn(OVERVIEW_IN_PROGRESS_HINTS, mod.key)
        ? OVERVIEW_IN_PROGRESS_HINTS[mod.key as ProjectOverviewModuleKey]
        : null
    return {
      badgeKind: 'status',
      badgeLabel,
      statusClass: mod.status,
      note,
      triggerTitle: null,
    }
  }

  const rawTrigger = mod.review_trigger
  const triggerKey =
    typeof rawTrigger === 'string' &&
    rawTrigger !== mod.key &&
    Object.hasOwn(OVERVIEW_MODULE_TITLES, rawTrigger)
      ? (rawTrigger as ProjectOverviewModuleKey)
      : null
  const triggerTitle = triggerKey ? OVERVIEW_MODULE_TITLES[triggerKey] : null

  let note: string
  if (mod.status === 'done') {
    note = triggerTitle
      ? `Заполнено ранее — обновился «${triggerTitle}»`
      : 'Заполнено ранее — обновился предыдущий этап'
  } else if (mod.status === 'in_progress') {
    note = triggerTitle
      ? `В работе — обновился «${triggerTitle}»`
      : 'В работе — обновился предыдущий этап'
  } else {
    note = triggerTitle
      ? `Обновился «${triggerTitle}»`
      : 'Обновился предыдущий этап'
  }

  return {
    badgeKind: 'review',
    badgeLabel: 'Нужно пересмотреть',
    statusClass: mod.status,
    note,
    triggerTitle,
  }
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

export interface RecommendedStepCopy {
  title: string
  hint: string
  ctaLabel: string
  toolId: ToolId
  moduleKey?: string
  isTrainer: boolean
  isReviewWarning?: boolean
}

function formatNeedsReviewCount(count: number): string {
  const mod10 = count % 10
  const mod100 = count % 100
  return `${count} ${mod10 === 1 && mod100 !== 11 ? 'требует' : 'требуют'} пересмотра`
}

function buildReviewTargetDetails(target: OverviewModuleOut): OverviewReviewAlert {
  const targetTitle =
    target.title.trim() ||
    (Object.hasOwn(OVERVIEW_MODULE_TITLES, target.key)
      ? OVERVIEW_MODULE_TITLES[target.key as ProjectOverviewModuleKey]
      : target.key)

  const rawTrigger = target.review_trigger
  const triggerKey =
    typeof rawTrigger === 'string' &&
    rawTrigger !== target.key &&
    Object.hasOwn(OVERVIEW_MODULE_TITLES, rawTrigger)
      ? (rawTrigger as ProjectOverviewModuleKey)
      : null
  const triggerTitle = triggerKey ? OVERVIEW_MODULE_TITLES[triggerKey] : null

  let reason = 'Обновился один из предыдущих этапов — проверьте актуальность раздела.'
  if (triggerTitle) {
    if (target.key === 'canvas' && triggerKey === 'research_analysis') {
      reason = `Раздел «${triggerTitle}» обновился позже «${targetTitle}» — стоит сверить выводы и блоки Canvas.`
    } else if (target.key === 'canvas') {
      reason = `Раздел «${triggerTitle}» обновился позже «${targetTitle}» — стоит сверить блоки Canvas.`
    } else {
      reason = `Раздел «${triggerTitle}» обновился позже «${targetTitle}» — проверьте актуальность раздела.`
    }
  }

  return {
    targetKey: target.key,
    targetTitle,
    triggerKey,
    triggerTitle,
    toolId: moduleKeyToToolId(target.key),
    reason,
    actionLabel: `Пересмотреть ${targetTitle}`,
  }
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

/** Возвращает локализованную серверную причину и прямое действие для устаревшего раздела. */
export function getOverviewReviewAlert(overview: ProjectOverviewOut): OverviewReviewAlert | null {
  const reviewModules = overview.phases.flatMap(phase => phase.modules).filter(mod => mod.needs_review)
  if (!reviewModules.length) return null

  const target = reviewModules.find(mod => mod.key === 'canvas') ?? reviewModules[0]
  return buildReviewTargetDetails(target)
}

/** Возвращает локализованный заголовок, подсказку и CTA для рекомендованного шага. */
export function getRecommendedStepCopy(overview: ProjectOverviewOut): RecommendedStepCopy {
  const modules = overview.phases.flatMap(phase => phase.modules)
  const completed = overview.phases.reduce((acc, phase) => acc + phase.done, 0)
  const reviewModules = modules.filter(mod => mod.needs_review)
  const stage = overview.current_stage
  if (reviewModules.length > 0 && ((modules.length > 0 && completed >= modules.length) || !stage)) {
    const firstReview = reviewModules[0]
    const details = buildReviewTargetDetails(firstReview)
    return {
      title: `${completed} из ${modules.length} заполнено · ${formatNeedsReviewCount(reviewModules.length)}`,
      hint: details.reason,
      ctaLabel: `Пересмотреть ${details.targetTitle}`,
      toolId: details.toolId ?? 'overview',
      moduleKey: firstReview.key,
      isTrainer: false,
      isReviewWarning: true,
    }
  }

  if (stage === 'general') {
    const details = RECOMMENDED_STEP_DETAILS.general
    return {
      title: overview.recommended_step || 'Разобрать идею',
      hint: details.hint,
      ctaLabel: details.ctaLabel,
      toolId: 'trainer',
      isTrainer: true,
      isReviewWarning: false,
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
      isReviewWarning: false,
    }
  }
  return {
    title: overview.recommended_step || 'Уточнить цели проекта',
    hint: COMPLETED_STEP_DETAILS.hint,
    ctaLabel: COMPLETED_STEP_DETAILS.ctaLabel,
    toolId: 'trainer',
    isTrainer: true,
    isReviewWarning: false,
  }
}

/** Возвращает человекочитаемое название модуля для персонального recap. */
export function getRecapModuleTitle(moduleKey: string): string {
  return Object.hasOwn(OVERVIEW_MODULE_TITLES, moduleKey)
    ? OVERVIEW_MODULE_TITLES[moduleKey as ProjectOverviewModuleKey]
    : moduleKey
}

/** HTTP-клиент проектов, онбординга и обзора фаз PDLC. */
export const projectApi = {
  /** Загружает список доступных текущему пользователю проектов. */
  listProjects(signal?: AbortSignal): Promise<ProjectOut[]> {
    return apiRequest<ProjectOut[]>('/projects', { signal })
  },

  /** Создаёт новый проект. */
  createProject(payload: ProjectCreate): Promise<ProjectOut> {
    return apiRequest<ProjectOut>('/projects', {
      method: 'POST',
      body: {
        title: payload.title.trim(),
        ...(payload.description !== undefined ? { description: payload.description } : {}),
      },
    })
  },

  /** Загружает карточку проекта по идентификатору. */
  getProject(projectId: string, signal?: AbortSignal): Promise<ProjectOut> {
    return apiRequest<ProjectOut>(`/projects/${projectId}`, { signal })
  },

  /** Обновляет название и/или описание проекта (строго без лишних полей и null). */
  updateProject(
    projectId: string,
    patch: ProjectUpdate & { name?: string },
  ): Promise<ProjectOut> {
    const body: ProjectUpdate = {}
    const nextTitle = patch.title ?? patch.name
    if (nextTitle !== undefined && nextTitle !== null) {
      body.title = nextTitle
    }
    if (patch.description !== undefined && patch.description !== null) {
      body.description = patch.description
    }
    return apiRequest<ProjectOut>(`/projects/${projectId}`, {
      method: 'PATCH',
      body,
    })
  },

  /** Сохраняет анкету онбординга с проверкой серверных ограничений длины полей. */
  completeOnboarding(projectId: string, payload: OnboardingPayload): Promise<ProjectOut> {
    if (payload.idea_summary !== undefined && payload.idea_summary.length > 2000) {
      return Promise.reject(
        new ApiError(422, 'VALIDATION_ERROR', 'Описание идеи не должно превышать 2000 символов.'),
      )
    }
    if (payload.team_info !== undefined && payload.team_info.length > 500) {
      return Promise.reject(
        new ApiError(422, 'VALIDATION_ERROR', 'Информация о команде не должна превышать 500 символов.'),
      )
    }
    if (payload.experience_level !== undefined && payload.experience_level.length > 1000) {
      return Promise.reject(
        new ApiError(422, 'VALIDATION_ERROR', 'Уровень опыта не должен превышать 1000 символов.'),
      )
    }
    const body: OnboardingPayload = {
      ...(payload.idea_summary !== undefined ? { idea_summary: payload.idea_summary } : {}),
      ...(payload.needs_idea_help !== undefined ? { needs_idea_help: payload.needs_idea_help } : {}),
      ...(payload.team_info !== undefined ? { team_info: payload.team_info } : {}),
      ...(payload.experience_level !== undefined ? { experience_level: payload.experience_level } : {}),
    }
    return apiRequest<ProjectOut>(`/projects/${projectId}/onboarding`, {
      method: 'PUT',
      body,
    })
  },

  /** Загружает вычисляемый обзор фаз PDLC и рекомендованный шаг. */
  getOverview(projectId: string, signal?: AbortSignal): Promise<ProjectOverviewOut> {
    return apiRequest<ProjectOverviewOut>(`/projects/${projectId}/overview`, { signal })
  },

  /** Загружает персональную сводку «Что изменилось для меня» без истории визитов и LLM. */
  getRecap(projectId: string, signal?: AbortSignal): Promise<ProjectRecapOut> {
    return apiRequest<ProjectRecapOut>(`/projects/${projectId}/recap`, { signal })
  },
}
