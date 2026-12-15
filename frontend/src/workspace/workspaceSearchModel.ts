import { moduleKeyToToolId } from '../api/projects'
import type {
  ArtifactModule,
  BacklogItemOut,
  MaterialOut,
  SprintDetailOut,
  TeamReviewKind,
  TeamReviewOut,
} from '../api/types'
import { TEAM_REVIEW_KIND_LABELS } from '../api/teamReviews'
import { artifactLabels, fieldLabels } from './ProjectDocument'
import type { ResearchSubtab } from './Research'
import type { SprintsSubtab } from './Sprints'
import type { ToolId } from './panels'

export type WorkspaceSearchGroupKey =
  | 'section'
  | 'artifact'
  | 'material'
  | 'task'
  | 'sprint'
  | 'review'

export type ServerSearchHit = {
  kind: 'project' | 'artifact' | 'material' | 'task' | 'sprint' | 'review'
  id: string
  title: string
  project_id: string
  project_title: string
  onboarding_completed: boolean
  snippet?: string | null
  field_key?: string | null
}

export type WorkspaceSearchTarget =
  | {
      kind: 'section'
      tool: ToolId
      researchTab?: ResearchSubtab
      sprintsTab?: SprintsSubtab
      openTheoryDrawer?: boolean
    }
  | {
      kind: 'artifact'
      module: ArtifactModule
      tool: ToolId
      researchTab?: ResearchSubtab
      fieldKey?: string
    }
  | {
      kind: 'material'
      itemId: string
    }
  | {
      kind: 'task'
      itemId: string
    }
  | {
      kind: 'sprint'
      sprintId: string
    }
  | {
      kind: 'review'
      reviewId: string
    }

export type WorkspaceSearchOption = {
  optionId: string
  group: WorkspaceSearchGroupKey
  badge: string
  title: string
  snippet: string | null
  target: WorkspaceSearchTarget
}

export type WorkspaceSearchGroup = {
  key: WorkspaceSearchGroupKey
  label: string
  items: WorkspaceSearchOption[]
}

export type HighlightSegment = {
  text: string
  match: boolean
}

type SectionDescriptor = {
  optionId: string
  title: string
  badge: string
  keywords: string
  target: Extract<WorkspaceSearchTarget, { kind: 'section' }>
}

export const WORKSPACE_SECTION_ITEMS: readonly SectionDescriptor[] = [
  {
    optionId: 'section:overview',
    title: 'Обзор проекта',
    badge: 'Раздел',
    keywords: 'обзор проект прогресс готовность карточка итоги recap',
    target: { kind: 'section', tool: 'overview' },
  },
  {
    optionId: 'section:ikr',
    title: 'ИКР',
    badge: 'Артефакт',
    keywords: 'икр идеальный конечный результат уровни воронка триз',
    target: { kind: 'section', tool: 'ikr' },
  },
  {
    optionId: 'section:research-plan',
    title: 'План исследования',
    badge: 'Раздел',
    keywords: 'план исследования цели вопросы гипотезы аудитория методы шаги',
    target: { kind: 'section', tool: 'research', researchTab: 'plan' },
  },
  {
    optionId: 'section:research-materials',
    title: 'Материалы',
    badge: 'Раздел',
    keywords: 'материалы интервью заметки опросы источники респонденты',
    target: { kind: 'section', tool: 'research', researchTab: 'materials' },
  },
  {
    optionId: 'section:research-analysis',
    title: 'Анализ материалов',
    badge: 'Раздел',
    keywords: 'анализ синтез выводы вердикты цитаты карта последствий',
    target: { kind: 'section', tool: 'research', researchTab: 'analysis' },
  },
  {
    optionId: 'section:smarter',
    title: 'SMARTER',
    badge: 'Артефакт',
    keywords: 'smarter цель критерии измеримость достижимость срок',
    target: { kind: 'section', tool: 'smarter' },
  },
  {
    optionId: 'section:canvas',
    title: 'Lean Canvas',
    badge: 'Артефакт',
    keywords: 'lean canvas канва проблема решение сегменты метрики каналы доходы',
    target: { kind: 'section', tool: 'canvas' },
  },
  {
    optionId: 'section:stories',
    title: 'User Story Map',
    badge: 'Артефакт',
    keywords: 'user story map usm карта историй роли цели задачи',
    target: { kind: 'section', tool: 'stories' },
  },
  {
    optionId: 'section:backlog',
    title: 'Бэклог',
    badge: 'Разработка',
    keywords: 'бэклог задачи приоритеты эпики задание агенту agentbrief',
    target: { kind: 'section', tool: 'backlog' },
  },
  {
    optionId: 'section:sprints',
    title: 'Спринты',
    badge: 'Разработка',
    keywords: 'спринты планирование ёмкость цель план реализации dod',
    target: { kind: 'section', tool: 'sprints', sprintsTab: 'plan' },
  },
  {
    optionId: 'section:reviews',
    title: 'Встречи команды',
    badge: 'Разработка',
    keywords: 'встречи команды дейли демо ретро ретроспектива улучшения',
    target: { kind: 'section', tool: 'sprints', sprintsTab: 'reviews' },
  },
  {
    optionId: 'section:theory',
    title: 'Теория',
    badge: 'Справка',
    keywords: 'теория справка методичка подсказки обучение',
    target: { kind: 'section', tool: 'theory-ikr', openTheoryDrawer: true },
  },
  {
    optionId: 'section:trainer',
    title: 'ИИ-тренер',
    badge: 'Тренер',
    keywords: 'ии тренер чат диалог ассистент черновик',
    target: { kind: 'section', tool: 'trainer' },
  },
]

const GROUP_ORDER: ReadonlyArray<{ key: WorkspaceSearchGroupKey; label: string }> = [
  { key: 'section', label: 'Окна и разделы' },
  { key: 'artifact', label: 'Артефакты' },
  { key: 'material', label: 'Материалы' },
  { key: 'task', label: 'Задачи' },
  { key: 'sprint', label: 'Спринты' },
  { key: 'review', label: 'Встречи' },
]

function buildLocalSnippet(texts: Array<string | null | undefined>, needle: string): string | null {
  for (const raw of texts) {
    if (!raw) continue
    const normalized = raw.replace(/\s+/g, ' ').trim()
    if (!normalized) continue
    const idx = normalized.toLowerCase().indexOf(needle)
    if (idx < 0) continue
    if (normalized.length <= 105) return normalized
    if (idx + needle.length <= 104) return `${normalized.slice(0, 104).trimEnd()}…`
    const start = Math.max(0, idx - 32)
    const slice = normalized.slice(start, start + 102).trim()
    return `${start > 0 ? '…' : ''}${slice}${start + 102 < normalized.length ? '…' : ''}`
  }
  return null
}

const REVIEW_SEARCH_LABELS: Record<TeamReviewKind, string> = {
  daily: 'Дейли',
  demo: 'Демо',
  retro: 'Ретро',
}

function reviewKindLabel(kind: TeamReviewKind): string {
  return REVIEW_SEARCH_LABELS[kind] ?? kind
}

export function reviewTitle(review: Pick<TeamReviewOut, 'kind' | 'review_date'>): string {
  return `${reviewKindLabel(review.kind)} · ${review.review_date}`
}

export function splitHighlightSegments(text: string, query: string): HighlightSegment[] {
  const needle = query.trim().toLowerCase()
  if (!text || !needle) {
    return text ? [{ text, match: false }] : []
  }
  const lower = text.toLowerCase()
  const segments: HighlightSegment[] = []
  let cursor = 0
  while (cursor < text.length) {
    const found = lower.indexOf(needle, cursor)
    if (found < 0) {
      segments.push({ text: text.slice(cursor), match: false })
      break
    }
    if (found > cursor) {
      segments.push({ text: text.slice(cursor, found), match: false })
    }
    segments.push({ text: text.slice(found, found + needle.length), match: true })
    cursor = found + needle.length
  }
  return segments
}

export function buildLocalSearchOptions(
  query: string,
  data: {
    materials: MaterialOut[]
    backlog: BacklogItemOut[]
    sprints: SprintDetailOut[]
    teamReviews: TeamReviewOut[]
  },
): WorkspaceSearchOption[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []

  const options: WorkspaceSearchOption[] = []

  const sectionMatches: Array<{ rank: number; option: WorkspaceSearchOption }> = []
  for (const item of WORKSPACE_SECTION_ITEMS) {
    const titleLower = item.title.toLowerCase()
    const keywordsLower = item.keywords.toLowerCase()
    let rank = -1
    if (titleLower.startsWith(needle)) {
      rank = 0
    } else if (titleLower.includes(needle)) {
      rank = 1
    } else if (keywordsLower.includes(needle)) {
      rank = 2
    }
    if (rank >= 0) {
      sectionMatches.push({
        rank,
        option: {
          optionId: item.optionId,
          group: 'section',
          badge: item.badge,
          title: item.title,
          snippet: null,
          target: item.target,
        },
      })
    }
  }
  sectionMatches.sort((a, b) => a.rank - b.rank)
  for (const entry of sectionMatches) {
    options.push(entry.option)
  }

  for (const mat of data.materials) {
    const title = `${mat.code} · ${mat.title}`
    if (
      title.toLowerCase().includes(needle) ||
      mat.content.toLowerCase().includes(needle)
    ) {
      options.push({
        optionId: `material:${mat.id}`,
        group: 'material',
        badge: mat.code,
        title,
        snippet: buildLocalSnippet([mat.content], needle),
        target: { kind: 'material', itemId: mat.id },
      })
    }
  }

  for (const item of data.backlog) {
    if (
      item.title.toLowerCase().includes(needle) ||
      item.epic.toLowerCase().includes(needle) ||
      item.executor_reason.toLowerCase().includes(needle)
    ) {
      options.push({
        optionId: `task:${item.id}`,
        group: 'task',
        badge: item.epic.trim() || 'Бэклог',
        title: item.title,
        snippet: buildLocalSnippet([item.executor_reason, item.epic], needle),
        target: { kind: 'task', itemId: item.id },
      })
    }
  }

  for (const sprint of data.sprints) {
    const title = sprint.title.trim() || `Спринт ${sprint.number}`
    if (
      title.toLowerCase().includes(needle) ||
      sprint.goal.toLowerCase().includes(needle) ||
      sprint.definition_of_done.toLowerCase().includes(needle)
    ) {
      options.push({
        optionId: `sprint:${sprint.id}`,
        group: 'sprint',
        badge: `Спринт ${sprint.number}`,
        title,
        snippet: buildLocalSnippet([sprint.goal, sprint.definition_of_done], needle),
        target: { kind: 'sprint', sprintId: sprint.id },
      })
    }
  }

  for (const review of data.teamReviews) {
    const title = reviewTitle(review)
    const lines = [
      review.kind,
      TEAM_REVIEW_KIND_LABELS[review.kind],
      review.summary,
      review.review_date,
      ...review.items.completed,
      ...review.items.planned,
      ...review.items.blockers,
      ...review.items.demonstrated,
      ...review.items.feedback,
      ...review.items.improvements.map(imp => imp.action),
      ...review.items.improvements.map(imp => imp.outcome_note ?? ''),
    ]
    if (
      title.toLowerCase().includes(needle) ||
      lines.some(line => line.toLowerCase().includes(needle))
    ) {
      options.push({
        optionId: `review:${review.id}`,
        group: 'review',
        badge: reviewKindLabel(review.kind),
        title,
        snippet: buildLocalSnippet(lines, needle),
        target: { kind: 'review', reviewId: review.id },
      })
    }
  }

  return options
}

function serverHitToOption(hit: ServerSearchHit): WorkspaceSearchOption | null {
  if (hit.kind === 'project') return null

  if (hit.kind === 'artifact') {
    const module = hit.title as ArtifactModule
    const tool = moduleKeyToToolId(module)
    if (!tool) return null
    const researchTab: ResearchSubtab | undefined =
      module === 'research_analysis'
        ? 'analysis'
        : module === 'research_plan'
          ? 'plan'
          : undefined
    const fieldKey = hit.field_key ?? undefined
    const fieldTitle = fieldKey ? fieldLabels[fieldKey] ?? fieldKey : null
    return {
      optionId: `artifact:${hit.title}:${fieldKey ?? hit.id}`,
      group: 'artifact',
      badge: fieldTitle ?? 'Артефакт',
      title: artifactLabels[module] ?? hit.title,
      snippet: hit.snippet ?? null,
      target: { kind: 'artifact', module, tool, researchTab, fieldKey },
    }
  }

  if (hit.kind === 'material') {
    const code = hit.title.split(' · ')[0] || 'Материал'
    return {
      optionId: `material:${hit.id}`,
      group: 'material',
      badge: code,
      title: hit.title,
      snippet: hit.snippet ?? null,
      target: { kind: 'material', itemId: hit.id },
    }
  }

  if (hit.kind === 'task') {
    return {
      optionId: `task:${hit.id}`,
      group: 'task',
      badge: 'Задача',
      title: hit.title,
      snippet: hit.snippet ?? null,
      target: { kind: 'task', itemId: hit.id },
    }
  }

  if (hit.kind === 'sprint') {
    return {
      optionId: `sprint:${hit.id}`,
      group: 'sprint',
      badge: 'Спринт',
      title: hit.title,
      snippet: hit.snippet ?? null,
      target: { kind: 'sprint', sprintId: hit.id },
    }
  }

  return {
    optionId: `review:${hit.id}`,
    group: 'review',
    badge: 'Встреча',
    title: hit.title,
    snippet: hit.snippet ?? null,
    target: { kind: 'review', reviewId: hit.id },
  }
}

export function mergeAndGroupSearchOptions(
  localOptions: readonly WorkspaceSearchOption[],
  serverHits: readonly ServerSearchHit[],
): WorkspaceSearchGroup[] {
  const byId = new Map<string, WorkspaceSearchOption>()
  for (const option of localOptions) {
    byId.set(option.optionId, option)
  }
  for (const hit of serverHits) {
    const converted = serverHitToOption(hit)
    if (!converted) continue
    const existing = byId.get(converted.optionId)
    if (existing) {
      byId.set(converted.optionId, {
        ...existing,
        snippet: converted.snippet ?? existing.snippet,
        title: converted.title || existing.title,
      })
    } else {
      byId.set(converted.optionId, converted)
    }
  }

  const merged = Array.from(byId.values())
  return GROUP_ORDER
    .map(group => ({
      ...group,
      items: merged.filter(option => option.group === group.key).slice(0, 8),
    }))
    .filter(group => group.items.length > 0)
}
