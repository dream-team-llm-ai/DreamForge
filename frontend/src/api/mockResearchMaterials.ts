import { artifactApi } from './mockArtifact'
import { MockApiError, readStored, writeStored } from './mockStorage'
import type { MaterialCreate, MaterialUpdate } from './types'
import { pythonJsonByteLength } from './mockStorage'
import type {
  HypothesisVerdict,
  HypothesisVerdictItem,
  MaterialKind,
  MaterialOut,
  MaterialStatus,
  ResearchAnalysisData,
  ResearchFindingItem,
} from './types'

export const MAX_ARTIFACT_JSON_BYTES = 65_536
export const MAX_ANALYSIS_ITEMS = 50
export const MAX_MATERIAL_CONTENT = 100_000

export const MATERIAL_KIND_LABELS: Record<MaterialKind, string> = {
  note: 'Заметка',
  interview: 'Интервью',
  survey: 'Опрос',
}

export const MATERIAL_STATUS_LABELS: Record<MaterialStatus, string> = {
  planned: 'Запланировано',
  conducted: 'Проведено',
}

export const HYPOTHESIS_VERDICT_LABELS: Record<HypothesisVerdict, string> = {
  confirmed: 'Подтверждена',
  refuted: 'Опровергнута',
  inconclusive: 'Неоднозначно',
  unverified: 'Не проверена',
}

function hasOwn<T extends object>(dict: T, key: string): key is Extract<keyof T, string> {
  return Object.prototype.hasOwnProperty.call(dict, key)
}

function materialsKey(projectId: string) {
  return 'dreamforge.materials.v1:' + projectId
}

type MaterialStore = { sequence: number; items: MaterialOut[] }

function readMaterials(projectId: string): MaterialStore {
  const raw = readStored<MaterialStore | MaterialOut[]>(materialsKey(projectId), [])
  const rawItems = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.items) ? raw.items : [])
  const items = rawItems.filter(isValidMaterial).map(item => ({ ...item, project_id: projectId }))
  const maxCode = items.reduce((max, item) => Math.max(max, Number(/^[MR](\d+)$/.exec(item.code)?.[1] ?? 0)), 0)
  const storedSeq = !Array.isArray(raw) && raw && typeof raw.sequence === 'number' && Number.isFinite(raw.sequence) ? raw.sequence : 0
  return { sequence: Math.max(storedSeq, maxCode), items }
}

export function isValidMaterial(value: unknown): value is MaterialOut {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  if (
    typeof record.id !== 'string' ||
    !record.id.trim() ||
    typeof record.project_id !== 'string' ||
    typeof record.code !== 'string' ||
    !record.code.trim() ||
    typeof record.title !== 'string' ||
    !record.title.trim() ||
    typeof record.kind !== 'string' ||
    !hasOwn(MATERIAL_KIND_LABELS, record.kind) ||
    typeof record.status !== 'string' ||
    !hasOwn(MATERIAL_STATUS_LABELS, record.status) ||
    typeof record.content !== 'string' ||
    typeof record.created_at !== 'string'
  ) {
    return false
  }
  if (record.status === 'conducted' && !record.content.trim()) return false
  if (record.status === 'planned' && record.conducted_at !== null) return false
  if (record.conducted_at !== null && typeof record.conducted_at !== 'string') return false
  if (record.plan_action_ref !== null && typeof record.plan_action_ref !== 'string') return false
  if (record.created_by !== null && typeof record.created_by !== 'string') return false
  return true
}

function isValidFinding(value: unknown): value is ResearchFindingItem {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return (
    typeof record.id === 'string' &&
    record.id.trim().length > 0 &&
    typeof record.text === 'string' &&
    Array.isArray(record.cited_source_ids) &&
    record.cited_source_ids.every(code => typeof code === 'string')
  )
}

function isValidVerdict(value: unknown): value is HypothesisVerdictItem {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return (
    typeof record.hypothesis === 'string' &&
    typeof record.verdict === 'string' &&
    hasOwn(HYPOTHESIS_VERDICT_LABELS, record.verdict) &&
    typeof record.evidence === 'string'
  )
}

export function isValidResearchAnalysis(value: unknown): value is ResearchAnalysisData {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  if (
    typeof record.summary !== 'string' ||
    !Array.isArray(record.findings) ||
    !Array.isArray(record.hypothesis_verdicts) ||
    !Array.isArray(record.next_actions)
  ) {
    return false
  }
  if (
    record.findings.length > MAX_ANALYSIS_ITEMS ||
    record.hypothesis_verdicts.length > MAX_ANALYSIS_ITEMS ||
    record.next_actions.length > MAX_ANALYSIS_ITEMS
  ) {
    return false
  }
  if (!record.findings.every(isValidFinding)) return false
  if (!record.hypothesis_verdicts.every(isValidVerdict)) return false
  if (!record.next_actions.every(action => typeof action === 'string')) return false
  const ids = new Set<string>()
  for (const item of record.findings) {
    if (ids.has(item.id)) return false
    ids.add(item.id)
  }
  return pythonJsonByteLength(record) <= MAX_ARTIFACT_JSON_BYTES
}

function validateMaterial(material: MaterialOut): void {
  if (!isValidMaterial(material) || material.title.length > 255 || (material.plan_action_ref?.length ?? 0) > 255 || material.content.length > MAX_MATERIAL_CONTENT ||
      (material.conducted_at !== null && !Number.isFinite(Date.parse(material.conducted_at)))) {
    throw new MockApiError(422, 'VALIDATION_ERROR', 'Проверьте название, дату и содержимое материала.')
  }
}

export const materialsApi = {
  read(projectId: string): MaterialOut[] {
    return readMaterials(projectId).items
  },

  async createMaterial(projectId: string, userId: string, payload: MaterialCreate): Promise<MaterialOut> {
    const { items, sequence } = readMaterials(projectId)
    const kind = payload.kind ?? 'note'
    const nextSequence = sequence + 1
    const saved: MaterialOut = {
      id: crypto.randomUUID(), project_id: projectId, created_by: userId,
      code: (kind === 'note' ? 'M' : 'R') + String(nextSequence).padStart(2, '0'),
      title: payload.title.trim(), kind, status: payload.status ?? 'conducted', content: payload.content ?? '',
      conducted_at: payload.conducted_at ?? null, plan_action_ref: payload.plan_action_ref ?? null,
      created_at: new Date().toISOString(),
    }
    validateMaterial(saved)
    writeStored(materialsKey(projectId), { sequence: nextSequence, items: [...items, saved] })
    return saved
  },

  async updateMaterial(projectId: string, id: string, patch: MaterialUpdate): Promise<MaterialOut> {
    const { items, sequence } = readMaterials(projectId)
    const material = items.find(item => item.id === id)
    if (!material) throw new MockApiError(404, 'NOT_FOUND', 'Материал не найден.')
    const saved = { ...material, ...patch }
    validateMaterial(saved)
    writeStored(materialsKey(projectId), { sequence, items: items.map(item => item.id === id ? saved : item) })
    return saved
  },
}

export const researchAnalysisApi = artifactApi('research_analysis', 'researchAnalysis')
