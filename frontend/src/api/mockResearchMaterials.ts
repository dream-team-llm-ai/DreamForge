import { pythonJsonByteLength } from './mockCanvas'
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

function materialsKey(email: string) {
  return `dreamforge.materials.v1:${email.trim().toLowerCase()}`
}

function analysisKey(email: string) {
  return `dreamforge.researchAnalysis.v1:${email.trim().toLowerCase()}`
}

export function nextMaterialCode(materials: readonly MaterialOut[], kind: MaterialKind): string {
  const prefix = kind === 'note' ? 'M' : 'R'
  let maxNumber = 0
  for (const item of materials) {
    const match = /^[MR](\d+)$/i.exec(item.code.trim())
    if (match) {
      const parsed = Number(match[1])
      if (Number.isFinite(parsed) && parsed > maxNumber) {
        maxNumber = parsed
      }
    }
  }
  return `${prefix}${String(maxNumber + 1).padStart(2, '0')}`
}

function demoMaterials(): MaterialOut[] {
  return [
    {
      id: 'mat-m01',
      project_id: 'demo-project',
      code: 'M01',
      title: 'Разбор сценариев учёта подписок в банковских приложениях',
      kind: 'note',
      status: 'conducted',
      conducted_at: '2026-12-06T10:00:00Z',
      plan_action_ref: 'Проанализировать конкурентов',
      created_by: 'user-ivan',
      content:
        'Студенты редко заходят в раздел автоплатежей банка, потому что списания за сервисы маскируются под обычные покупки в ленте и приходят без напоминания о продлении.',
      created_at: '2026-12-06T10:30:00Z',
    },
    {
      id: 'mat-r02',
      project_id: 'demo-project',
      code: 'R02',
      title: 'Интервью #1 — студент 2 курса о забытых подписках',
      kind: 'interview',
      status: 'conducted',
      conducted_at: '2026-12-07T15:20:00Z',
      plan_action_ref: 'Провести 5 интервью',
      created_by: 'user-anna',
      content:
        'Респондент отметил: «За последние три месяца я дважды забывал отключить пробный период и терял по 399 ₽. Проще загрузить выписку в PDF или CSV, чем руками вспоминать все сервисы, если данные не уходят третьим лицам».',
      created_at: '2026-12-07T16:00:00Z',
    },
    {
      id: 'mat-r03',
      project_id: 'demo-project',
      code: 'R03',
      title: 'Опрос 50 студентов о готовности загружать выписку',
      kind: 'survey',
      status: 'planned',
      conducted_at: null,
      plan_action_ref: 'Опросить 50 студентов',
      created_by: 'user-mikhail',
      content: '',
      created_at: '2026-12-08T09:00:00Z',
    },
  ]
}

function demoResearchAnalysis(): ResearchAnalysisData {
  return {
    summary:
      'По первым заметкам и интервью студенты регулярно теряют деньги из-за скрытых автопродлений и готовы проверять подписки по выписке при понятном объяснении приватности.',
    findings: [
      {
        id: 'fnd_01',
        text: 'Регулярные списания теряются в общей ленте операций, поэтому забытый пробный период замечают только после списания.',
        cited_source_ids: ['M01', 'R02'],
      },
      {
        id: 'fnd_02',
        text: 'Пользователи согласны на загрузку выписки PDF/CSV при условии локального или прозрачного разбора без передачи данных третьим лицам.',
        cited_source_ids: ['R02'],
      },
    ],
    hypothesis_verdicts: [
      {
        hypothesis:
          'Не менее 60% опрошенных студентов за последние три месяца хотя бы раз забывали отменить подписку до очередного списания.',
        verdict: 'inconclusive',
        evidence: 'Предварительно подтверждено в интервью R02; ожидается количественный опрос R03.',
      },
      {
        hypothesis: 'Студенты готовы предоставить банковскую выписку для поиска подписок.',
        verdict: 'confirmed',
        evidence: 'По интервью R02 загрузка PDF/CSV воспринимается проще ручного ввода.',
      },
    ],
    next_actions: [
      'Завершить опрос R03 в студенческих чатах и сравнить долю забытых подписок',
      'Добавить на экран загрузки выписки короткое пояснение о приватности данных',
    ],
  }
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

export const materialsApi = {
  read(email: string): MaterialOut[] {
    try {
      const raw = JSON.parse(localStorage.getItem(materialsKey(email)) ?? 'null')
      if (!Array.isArray(raw)) return demoMaterials()
      return raw.filter(isValidMaterial)
    } catch {
      return demoMaterials()
    }
  },

  save(email: string, materials: readonly MaterialOut[]): void {
    localStorage.setItem(materialsKey(email), JSON.stringify(materials))
  },
}

export const researchAnalysisApi = {
  read(email: string): ResearchAnalysisData {
    try {
      const raw = JSON.parse(localStorage.getItem(analysisKey(email)) ?? 'null')
      if (isValidResearchAnalysis(raw)) return raw
    } catch {
      // Demo analysis remains editable without local storage.
    }
    return demoResearchAnalysis()
  },

  save(email: string, data: ResearchAnalysisData): void {
    localStorage.setItem(analysisKey(email), JSON.stringify(data))
  },
}
