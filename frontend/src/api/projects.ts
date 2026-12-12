import type { ToolId } from '../workspace/panels'
import { ApiError, apiRequest } from './client'
import type {
  OnboardingPayload,
  OverviewModuleStatus,
  ProjectCreate,
  ProjectOut,
  ProjectOverviewOut,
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
  isTrainer: boolean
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
}
