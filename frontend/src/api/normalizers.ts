import { CANVAS_BLOCK_KEYS, createEmptyCanvas } from './mockCanvas'
import type {
  ArtifactDataMap, ArtifactModule, ArtifactOut, CanvasData, IkrData, JsonObject, JsonValue,
  ResearchAnalysisData, ResearchPlanData, SmarterData, StoryMapData,
} from './types'

export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

const rows = (value: unknown, limit: number): unknown[] => Array.isArray(value) ? value.slice(0, limit) : []
const text = (value: unknown, limit = 4000) => typeof value === 'string' ? value.slice(0, limit) : ''
const texts = (value: unknown, count = 50, limit = 500) =>
  rows(value, count).filter(item => typeof item === 'string').map(item => item.slice(0, limit))

function uniqueRows(value: unknown, limit: number, seen = new Set<string>()): Array<Record<string, unknown> & { id: string }> {
  return rows(value, limit).flatMap(item => {
    const row = record(item)
    const id = text(row.id, 64).trim()
    if (!id || seen.has(id)) return []
    seen.add(id)
    return [{ ...row, id }]
  })
}

export function normalizeIkr(data: Record<string, unknown>): IkrData {
  return {
    level_1_self_service: text(data.level_1_self_service),
    level_2_no_system: text(data.level_2_no_system),
    level_3_no_need: text(data.level_3_no_need),
    funnel_levels: rows(data.funnel_levels ?? data.funnel, 20).map((value, index) => {
      const row = record(value)
      const order = row.order
      return {
        order: typeof order === 'number' && Number.isInteger(order) && order >= 1 && order <= 100 ? order : index + 1,
        text: text(typeof value === 'string' ? value : row.text, 2000),
      }
    }),
  }
}

function isJson(value: unknown, depth = 0): value is JsonValue {
  if (depth > 16) return false
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(item => isJson(item, depth + 1))
  return Boolean(value && typeof value === 'object' &&
    Object.values(record(value)).every(item => isJson(item, depth + 1)))
}

export function normalizeResearchPlan(data: Record<string, unknown>): ResearchPlanData {
  const audience = data.target_audience ?? data.audience
  return {
    goals: texts(data.goals),
    research_questions: texts(data.research_questions),
    hypotheses: rows(data.hypotheses, 50).map(value => {
      const row = record(value)
      const { status } = row
      return {
        statement: text(row.statement, 1000), verification_method: text(row.verification_method, 1000),
        success_criterion: text(row.success_criterion, 1000),
        status: status === 'unverified' || status === 'confirmed' || status === 'refuted' ? status : null,
      }
    }),
    target_audience: typeof audience === 'string' ? text(audience)
      : isJson(audience) && audience && typeof audience === 'object' && !Array.isArray(audience)
        ? audience satisfies JsonObject : '',
    action_plan: rows(data.action_plan, 50).map(value => {
      const row = record(value)
      const { status } = row
      return {
        action: text(row.action, 1000), deadline: text(row.deadline, 200), owner: text(row.owner, 200),
        method: typeof row.method === 'string' ? text(row.method, 200) : null,
        status: status === 'plan' || status === 'in_progress' || status === 'done' ? status : null,
      }
    }),
    expected_results: text(data.expected_results),
    methods: Array.isArray(data.methods) ? texts(data.methods) : null,
  }
}

export function normalizeResearchAnalysis(data: Record<string, unknown>): ResearchAnalysisData {
  return {
    summary: text(data.summary),
    findings: uniqueRows(data.findings, 50).map(row => ({
      id: row.id, text: text(row.text), cited_source_ids: texts(row.cited_source_ids, 20, 32),
    })),
    hypothesis_verdicts: rows(data.hypothesis_verdicts, 50).map(value => {
      const row = record(value)
      const { verdict } = row
      return {
        hypothesis: text(row.hypothesis, 1000), evidence: text(row.evidence, 1000),
        verdict: verdict === 'confirmed' || verdict === 'refuted' || verdict === 'inconclusive' ? verdict : 'unverified',
      }
    }),
    next_actions: texts(data.next_actions, 50, 1000),
  }
}

export function normalizeSmarter(data: Record<string, unknown>): SmarterData {
  return {
    specific: text(data.specific), measurable: text(data.measurable), achievable: text(data.achievable),
    relevant: text(data.relevant), time_bound: text(data.time_bound ?? data.timeBound),
    evaluate: text(data.evaluate), reevaluate: text(data.reevaluate),
    final_statement: typeof data.final_statement === 'string' ? text(data.final_statement) : null,
  }
}

export function normalizeCanvas(data: Record<string, unknown>): CanvasData {
  const result = createEmptyCanvas()
  for (const key of CANVAS_BLOCK_KEYS) {
    result[key] = uniqueRows(data[key], 50).map(row => ({ id: row.id, text: text(row.text, 2000) }))
  }
  return result
}

export function normalizeStoryMap(data: Record<string, unknown>): StoryMapData {
  const roleSeen = new Set<string>()
  const goalSeen = new Set<string>()
  const taskSeen = new Set<string>()
  let remaining = 500
  const takeNodes = (value: unknown, limit: number, seen: Set<string>) => {
    const nodes = uniqueRows(value, Math.min(remaining, limit), seen)
    remaining -= nodes.length
    return nodes
  }
  return {
    roles: takeNodes(data.roles, 20, roleSeen).map(role => ({
      id: role.id, name: text(role.name, 300),
      goals: takeNodes(role.goals, 30, goalSeen).map(goal => ({
        id: goal.id, title: text(goal.title, 300),
        tasks: takeNodes(goal.tasks, 50, taskSeen).map(task => ({
          id: task.id, title: text(task.title, 300), short_description: text(task.short_description, 500),
          description: text(task.description, 2000), expected_result: text(task.expected_result, 2000),
        })),
      })),
    })),
  }
}

const normalizers: { [M in ArtifactModule]: (data: Record<string, unknown>) => ArtifactDataMap[M] } = {
  ikr: normalizeIkr, research_plan: normalizeResearchPlan, research_analysis: normalizeResearchAnalysis,
  smarter: normalizeSmarter, canvas: normalizeCanvas, story_map: normalizeStoryMap,
}

export function normalizeArtifact<M extends ArtifactModule>(artifact: ArtifactOut<M>) {
  return { ...artifact, data: normalizers[artifact.module_type](record(artifact.data)) }
}
