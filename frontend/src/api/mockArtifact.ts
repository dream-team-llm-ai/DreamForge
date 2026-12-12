import { checkVersion, MockApiError, pythonJsonByteLength, readStored, writeStored } from './mockStorage'
import type { ArtifactDataMap, ArtifactModule, ArtifactOut, ArtifactPutRequest, OverviewModuleStatus } from './types'

const canvasBlockKeys = [
  'problem', 'customer_segments', 'uvp', 'solution', 'channels',
  'revenue_streams', 'cost_structure', 'key_metrics', 'unfair_advantage',
] as const

const smarterCriteriaKeys = [
  'specific', 'measurable', 'achievable', 'relevant', 'time_bound', 'evaluate', 'reevaluate',
] as const

function hasText(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0
}

function hasItemText(items: unknown, keys: readonly string[]): boolean {
  return Array.isArray(items) && items.some(
    item => Boolean(item) && typeof item === 'object' && !Array.isArray(item) &&
      keys.some(key => hasText((item as Record<string, unknown>)[key])),
  )
}

function hasMeaningful(value: unknown): boolean {
  if (hasText(value)) return true
  if (typeof value === 'boolean') return false
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.some(hasMeaningful)
  if (value && typeof value === 'object') return Object.values(value).some(hasMeaningful)
  return false
}

function computeStoryMapStatus(data: Record<string, unknown>): OverviewModuleStatus {
  const roles = data.roles
  if (!Array.isArray(roles)) return 'not_started'
  let hasAnyText = false
  for (const role of roles) {
    if (!role || typeof role !== 'object' || Array.isArray(role)) continue
    const r = role as Record<string, unknown>
    const roleHasName = hasText(r.name)
    if (roleHasName) hasAnyText = true
    if (!Array.isArray(r.goals)) continue
    for (const goal of r.goals) {
      if (!goal || typeof goal !== 'object' || Array.isArray(goal)) continue
      const g = goal as Record<string, unknown>
      const goalHasTitle = hasText(g.title)
      if (goalHasTitle) hasAnyText = true
      if (!Array.isArray(g.tasks)) continue
      for (const task of g.tasks) {
        if (!task || typeof task !== 'object' || Array.isArray(task)) continue
        const t = task as Record<string, unknown>
        const taskHasTitle = hasText(t.title)
        if (roleHasName && goalHasTitle && taskHasTitle) return 'done'
        if (taskHasTitle || ['short_description', 'description', 'expected_result'].some(key => hasText(t[key]))) {
          hasAnyText = true
        }
      }
    }
  }
  return hasAnyText ? 'in_progress' : 'not_started'
}

/** Вычисляет статус артефакта по правилам backend/app/schemas/artifact.py. */
export function computeArtifactStatus(module: ArtifactModule, data: Record<string, unknown>): OverviewModuleStatus {
  switch (module) {
    case 'ikr': {
      const core = [
        hasText(data.level_1_self_service),
        hasText(data.level_2_no_system),
        hasText(data.level_3_no_need),
      ]
      const hasFunnel = hasItemText(data.funnel_levels, ['text'])
      if (core.every(Boolean)) return 'done'
      if (core.some(Boolean) || hasFunnel) return 'in_progress'
      return 'not_started'
    }
    case 'research_plan': {
      const mandatory5 = [
        hasMeaningful(data.goals),
        hasMeaningful(data.research_questions),
        hasMeaningful(data.target_audience),
        hasItemText(data.action_plan, ['action', 'deadline', 'owner', 'method']),
        hasText(data.expected_results),
      ]
      const hypKeys = ['statement', 'verification_method', 'success_criterion'] as const
      const rawHyp = data.hypotheses
      const hasAnyHyp = hasItemText(rawHyp, hypKeys)
      const hasBlankHyp = Array.isArray(rawHyp) && rawHyp.some(
        item => !(Boolean(item) && typeof item === 'object' && !Array.isArray(item) &&
          hypKeys.some(key => hasText((item as Record<string, unknown>)[key]))),
      )
      const hasMethods = hasMeaningful(data.methods)
      if (mandatory5.every(Boolean) && !hasBlankHyp) return 'done'
      if (mandatory5.some(Boolean) || hasAnyHyp || hasMethods) return 'in_progress'
      return 'not_started'
    }
    case 'canvas': {
      const filled = canvasBlockKeys.map(block => hasItemText(data[block], ['text']))
      if (filled.every(Boolean)) return 'done'
      if (filled.some(Boolean)) return 'in_progress'
      return 'not_started'
    }
    case 'story_map':
      return computeStoryMapStatus(data)
    case 'research_analysis': {
      const hasSummary = hasText(data.summary)
      const hasFindings = hasItemText(data.findings, ['text'])
      const hasActions = Array.isArray(data.next_actions) && data.next_actions.some(hasText)
      const hasVerdicts = hasItemText(data.hypothesis_verdicts, ['hypothesis', 'evidence'])
      if (hasSummary && hasFindings && hasActions) return 'done'
      if (hasSummary || hasFindings || hasActions || hasVerdicts) return 'in_progress'
      return 'not_started'
    }
    case 'smarter': {
      const filled = smarterCriteriaKeys.map(field => hasText(data[field]))
      const hasFinal = hasText(data.final_statement)
      if (filled.every(Boolean)) return 'done'
      if (filled.some(Boolean) || hasFinal) return 'in_progress'
      return 'not_started'
    }
  }
}

const DEFAULT_ARTIFACT_RESOURCES: Record<ArtifactModule, string> = {
  ikr: 'ikr',
  research_plan: 'research',
  research_analysis: 'researchAnalysis',
  smarter: 'smarter',
  canvas: 'canvas',
  story_map: 'story_map',
}

export interface ArtifactMeta {
  module_type: ArtifactModule
  status: OverviewModuleStatus
  version: number
  updated_at: string | null
}

function normalizeArtifactStatus(rawStatus: unknown): OverviewModuleStatus {
  if (rawStatus === 'done') return 'done'
  if (rawStatus === 'in_progress') return 'in_progress'
  return 'not_started'
}

/** Читает метаданные артефакта из localStorage для расчёта обзора и needs_review. */
export function readArtifactMeta(
  projectId: string,
  module: ArtifactModule,
  resource: string = DEFAULT_ARTIFACT_RESOURCES[module],
): ArtifactMeta {
  const raw = readStored<unknown>('dreamforge.' + resource + '.v1:' + projectId, null)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { module_type: module, status: 'not_started', version: 0, updated_at: null }
  }
  const record = raw as Record<string, unknown>
  if (record.module_type !== module || typeof record.version !== 'number' || !Number.isFinite(record.version)) {
    return { module_type: module, status: 'not_started', version: 0, updated_at: null }
  }
  return {
    module_type: module,
    status: normalizeArtifactStatus(record.status),
    version: record.version,
    updated_at: typeof record.updated_at === 'string' ? record.updated_at : null,
  }
}

export function artifactApi<M extends ArtifactModule>(
  module: M,
  resource: string = module,
  migrate?: (data: Record<string, unknown>) => ArtifactDataMap[M],
  validate?: (data: ArtifactDataMap[M]) => void,
) {
  function key(projectId: string) {
    return 'dreamforge.' + resource + '.v1:' + projectId
  }

  function read(projectId: string): ArtifactOut<M> {
    const raw = readStored<Record<string, unknown> | null>(key(projectId), null) ?? {}
    if (raw.module_type === module && typeof raw.version === 'number') {
      const { updated_at: _updatedAt, ...artifact } = raw
      return artifact as unknown as ArtifactOut<M>
    }
    const hasLegacyData = Object.keys(raw).length > 0
    return {
      id: hasLegacyData ? projectId + ':' + module : null,
      module_type: module,
      status: hasLegacyData ? 'in_progress' : 'not_started',
      version: hasLegacyData ? 1 : 0,
      data: hasLegacyData ? (migrate?.(raw) ?? raw as unknown as ArtifactDataMap[M]) : {},
    }
  }

  async function save(projectId: string, { expected_version, data }: ArtifactPutRequest<M>): Promise<ArtifactOut<M>> {
    const current = read(projectId)
    checkVersion(expected_version, current.version, 'ARTIFACT_VERSION_CONFLICT')
    validate?.(data as ArtifactDataMap[M])
    if (pythonJsonByteLength(data) > 65_536) {
      throw new MockApiError(422, 'VALIDATION_ERROR', 'Размер данных артефакта превышает допустимый лимит 64 КБ.')
    }
    const saved: ArtifactOut<M> = {
      id: current.id ?? crypto.randomUUID(), module_type: module,
      status: computeArtifactStatus(module, data as Record<string, unknown>),
      version: current.version + 1, data,
    }
    writeStored(key(projectId), { ...saved, updated_at: new Date().toISOString() })
    return saved
  }

  return { read, save }
}
