import { MockApiError, checkVersion, readStored, writeStored } from './mockStorage'
import type { SendMessageRequest } from './types'
import type { StageId } from '../workspace/panels'
import type { CriterionId, SmarterProposal } from './mockSmarter'
import { smarterCriteria, smarterSuggestion } from './mockSmarter'
import type { Hypothesis } from './mockResearch'
import { researchSuggestion } from './mockResearch'
import type {
  AgentStepOut,
  BacklogDraftPatch,
  CanvasData,
  DialogModule,
  DraftOut,
  EvidenceQuote,
  MaterialOut,
  ResearchAnalysisData,
  ResearchPlanData,
  SprintDraftPatch,
  StoryMapData,
  TeamReviewDraftPatch,
  TrainerMode,
} from './types'

type DialogStore = { revision: number; dialogs: Dialog[]; appliedDrafts?: string[] }

export type Message = {
  id: string
  role: 'user' | 'trainer'
  author_name?: string | null
  mode?: TrainerMode
  text: string
  attachment?: string
  material_ids?: string[]
  questions?: string[]
  quick_replies?: string[]
  cited_source_ids?: string[]
  evidence_quotes?: EvidenceQuote[]
  agent_steps?: AgentStepOut[]
  draft?: DraftOut | null
  applied_rationale?: string | null
}

export type Dialog = {
  id: string
  title: string
  scope?: StageId
  module_type?: DialogModule | null
  messages: Message[]
}

export const TRAINER_MODE_LABELS: Record<TrainerMode, string> = {
  general: 'Общий чат',
  ikr: 'ИКР',
  research_plan: 'План исследования',
  research_analysis: 'Анализ исследований',
  smarter: 'SMARTER',
  canvas: 'Lean Canvas',
  story_map: 'User Story Map',
  backlog: 'Бэклог',
  sprint: 'Спринты',
  team_review: 'Встречи команды',
}

export const starterPrompts = [
  { id: 'idea', title: 'Сформулировать ИКР', description: 'Определить ценность продукта' },
  { id: 'route', title: 'Посмотреть маршрут', description: 'Познакомиться с этапами работы' },
  { id: 'search', title: 'Разобрать идею проекта', description: 'Уточнить проблему и аудиторию' },
  { id: 'method', title: 'Как устроена разработка', description: 'Познакомиться с методиками' },
] as const

type Topic = typeof starterPrompts[number]['id']

const replies: Record<Topic, string> = {
  idea: 'Давайте сформулируем идеальный конечный результат. Представьте, что проблема уже решена. Какую пользу получает пользователь и какое действие больше не приходится выполнять вручную?',
  route: 'Маршрут состоит из трёх этапов. В исследовании сформулируем ИКР, соберём материалы и проведём анализ. В проектировании уточним цель SMARTER, Lean Canvas и User Story Map. В разработке соберём бэклог, спланируем спринт и проведём встречи команды. С какого этапа начнём?',
  search: 'Начнём с аудитории и проблемы. Кто сталкивается с ней чаще всего? Вспомните конкретную ситуацию и расскажите, как этот человек решает задачу сегодня.',
  method: 'Методики помогают перейти от идеи к проверяемому плану. ИКР описывает ценность продукта, SMARTER уточняет цель, а User Story Map показывает путь пользователя и помогает выбрать задачи для первой версии. Какую методику разберём на примере?',
}

export const modeGreetings: Partial<Record<TrainerMode, { greeting: string; prompts: string[] }>> = {
  ikr: {
    greeting:
      'Давайте сформулируем ИКР вашего проекта. Начнём с первого уровня: какую функцию должен самостоятельно выполнять ваш продукт?',
    prompts: ['Помоги составить ИКР', 'Покажи пример ИКР'],
  },
  research_plan: {
    greeting:
      'Опишите, что хотите проверить в исследовании. Я помогу уточнить гипотезу, способ проверки и критерий.',
    prompts: ['Уточни гипотезу', 'Помоги выбрать участников'],
  },
  research_analysis: {
    greeting:
      'Готов помочь синтезировать проведённые материалы M01/R02, проверить вердикты по гипотезам и наметить следующие шаги.',
    prompts: ['Собери выводы по M01 и R02', 'Проверь вердикты гипотез'],
  },
  smarter: {
    greeting: 'Какой критерий SMARTER сформулируем? Откройте его в редакторе и задайте вопрос.',
    prompts: ['Уточни измеримость (M)', 'Предложи финальную формулировку'],
  },
  canvas: {
    greeting: 'Начнём с Lean Canvas. Опишите сегмент пользователей, его главную проблему и ценность.',
    prompts: ['Помоги начать Lean Canvas', 'Уточни ценностное предложение'],
  },
  story_map: {
    greeting:
      'Построим карту пользовательских историй. Выберите роль, цель и минимальный сценарий для первой версии.',
    prompts: ['Помоги составить карту', 'Предложи сценарий для студента'],
  },
  backlog: {
    greeting:
      'Соберём бэклог с исполнителями (человек / ИИ-агент) и критериями приёмки. Какие задачи нужны для проверки главной гипотезы?',
    prompts: ['Предложи задачи для бэклога', 'Помоги расставить приоритеты'],
  },
  sprint: {
    greeting:
      'Давайте спланируем спринт с учётом доступности команды, резерва и лимита ёмкости. Какая главная цель спринта?',
    prompts: ['Помоги спланировать спринт', 'Сформируй черновик спринта'],
  },
  team_review: {
    greeting:
      'Помогу подвести итоги Daily, Demo или Retro и зафиксировать конкретные улучшения с ответственными и сроками.',
    prompts: ['Подготовь черновик ретроспективы', 'Сформулируй итоги демо'],
  },
}

export function stagePrompt(modeOrScope?: TrainerMode | StageId) {
  if (!modeOrScope) return undefined
  const mode =
    modeOrScope === 'research'
      ? 'research_plan'
      : modeOrScope === 'stories'
        ? 'story_map'
        : modeOrScope === 'sprints'
          ? 'sprint'
          : modeOrScope
  return modeGreetings[mode]
}

function dialogKey(projectId: string) {
  return `dreamforge.dialogs.v1:${projectId}`
}

function isLegacySmarterProposal(value: unknown): value is SmarterProposal {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return typeof record.criterion === 'string' && typeof record.text === 'string'
}

function isLegacyResearchProposal(value: unknown): value is Hypothesis {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return (
    typeof record.id === 'string' &&
    typeof record.text === 'string' &&
    typeof record.method === 'string' &&
    typeof record.criterion === 'string'
  )
}

function isValidQuote(value: unknown): value is EvidenceQuote {
  if (!value || typeof value !== 'object') return false
  const rec = value as Record<string, unknown>
  return typeof rec.source_id === 'string' && typeof rec.quote === 'string'
}

function isValidAgentStep(value: unknown): value is AgentStepOut {
  if (!value || typeof value !== 'object') return false
  const rec = value as Record<string, unknown>
  return typeof rec.type === 'string' && typeof rec.seq === 'number'
}

function isValidDraft(value: unknown): value is DraftOut {
  if (!value || typeof value !== 'object') return false
  const rec = value as Record<string, unknown>
  return (
    typeof rec.id === 'string' && rec.id.length > 0 &&
    typeof rec.status === 'string' &&
    typeof rec.artifact_type === 'string' &&
    typeof rec.target_kind === 'string' &&
    typeof rec.summary === 'string' &&
    Boolean(rec.patch) && typeof rec.patch === 'object' && !Array.isArray(rec.patch)
  )
}

function normalizeLegacyMessage(
  raw: unknown, index: number, dialogId = 'legacy', appliedDrafts: readonly string[] = [],
): Message | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  if ((record.role !== 'user' && record.role !== 'trainer') || typeof record.text !== 'string') {
    return null
  }
  const base: Message = {
    id: typeof record.id === 'string' && record.id ? record.id : `msg-${index}`,
    role: record.role,
    author_name: typeof record.author_name === 'string' ? record.author_name : null,
    mode: typeof record.mode === 'string' ? (record.mode as TrainerMode) : undefined,
    text: record.text,
    attachment: typeof record.attachment === 'string' ? record.attachment : undefined,
    material_ids: Array.isArray(record.material_ids)
      ? record.material_ids.filter((id): id is string => typeof id === 'string') : undefined,
    questions: Array.isArray(record.questions)
      ? record.questions.filter((q): q is string => typeof q === 'string').slice(0, 3)
      : undefined,
    quick_replies: Array.isArray(record.quick_replies)
      ? record.quick_replies.filter((q): q is string => typeof q === 'string').slice(0, 3)
      : undefined,
    cited_source_ids: Array.isArray(record.cited_source_ids)
      ? record.cited_source_ids.filter((id): id is string => typeof id === 'string')
      : undefined,
    evidence_quotes: Array.isArray(record.evidence_quotes)
      ? record.evidence_quotes.filter(isValidQuote)
      : undefined,
    agent_steps: Array.isArray(record.agent_steps)
      ? record.agent_steps.filter(isValidAgentStep)
      : undefined,
    draft: isValidDraft(record.draft)
      ? record.draft.status === 'applying'
        ? { ...record.draft, status: appliedDrafts.includes(record.draft.id) ? 'applied' : 'pending' }
        : record.draft
      : undefined,
    applied_rationale:
      typeof record.applied_rationale === 'string' ? record.applied_rationale : null,
  }

  if (!base.questions?.length && typeof record.reflection === 'string' && record.reflection.trim()) {
    base.questions = [record.reflection.trim()]
  }
  if (!base.draft && isLegacySmarterProposal(record.proposal)) {
    const criterion = smarterCriteria.find(item => item.id === record.proposal && item.id)
    const meta = criterion ?? smarterCriteria.find(item => item.id === (record.proposal as SmarterProposal).criterion)
    const prop = record.proposal as SmarterProposal
    base.draft = {
      id: `legacy-smarter-${dialogId}-${index}`,
      status: 'pending',
      artifact_type: 'smarter',
      target_kind: 'artifact',
      target_id: null,
      scope: 'field',
      target_field: prop.criterion,
      target_label: meta ? `${meta.letter} — ${meta.label}` : prop.criterion,
      summary: 'Предложенная формулировка критерия SMARTER',
      patch: { [prop.criterion]: prop.text },
      base_revisions: { smarter: 1 },
      cited_source_ids: [],
    }
  }
  if (!base.draft && isLegacyResearchProposal(record.researchProposal)) {
    const prop = record.researchProposal as Hypothesis
    base.draft = {
      id: `legacy-research-${dialogId}-${index}`,
      status: 'pending',
      artifact_type: 'research_plan',
      target_kind: 'artifact',
      target_id: null,
      scope: 'field',
      target_field: 'hypotheses',
      target_label: 'Гипотезы исследования',
      summary: 'Уточнённая гипотеза с методом и критерием проверки',
      patch: {
        hypotheses: [
          {
            statement: prop.text,
            verification_method: prop.method,
            success_criterion: prop.criterion,
            status: 'unverified',
          },
        ],
      },
      base_revisions: { research_plan: 1 },
      cited_source_ids: [],
    }
  }
  return base
}

function buildResearchHypothesisDraft(
  existingHypotheses: readonly ResearchPlanData['hypotheses'][number][] = [],
  sourceCodes: readonly string[] = [],
): DraftOut {
  const nextItem: ResearchPlanData['hypotheses'][number] = {
    statement: researchSuggestion.text,
    verification_method: researchSuggestion.method,
    success_criterion: researchSuggestion.criterion,
    status: 'unverified',
  }
  const targetIndex = existingHypotheses.findIndex(item => item.statement === researchSuggestion.text)
  const replaceIndex = targetIndex >= 0 ? targetIndex : existingHypotheses.length > 1 ? 1 : -1
  const hypotheses = existingHypotheses.map((item, idx) =>
    idx === replaceIndex ? { ...item, ...nextItem, status: item.status ?? 'unverified' } : item,
  )
  if (replaceIndex < 0) hypotheses.push(nextItem)
  return {
    id: `draft-research-${crypto.randomUUID().slice(0, 8)}`,
    status: 'pending',
    artifact_type: 'research_plan',
    target_kind: 'artifact',
    target_id: null,
    scope: 'field',
    target_field: 'hypotheses',
    target_label: 'Гипотеза 2 — проверяемый критерий',
    summary: sourceCodes.length
      ? `Уточнение второй гипотезы с опорой на ${sourceCodes.join(', ')}`
      : 'Уточнение второй гипотезы с проверяемым критерием',
    patch: { hypotheses } as unknown as DraftOut['patch'],
    base_revisions: { research_plan: 1 },
    cited_source_ids: [...sourceCodes],
  }
}

function buildSmarterDraft(criterionId: CriterionId, projectName: string): DraftOut {
  const suggestion = smarterSuggestion(criterionId, projectName)
  const meta = smarterCriteria.find(item => item.id === criterionId)
  const backendField = criterionId
  return {
    id: `draft-smarter-${crypto.randomUUID().slice(0, 8)}`,
    status: 'pending',
    artifact_type: 'smarter',
    target_kind: 'artifact',
    target_id: null,
    scope: 'field',
    target_field: backendField,
    target_label: meta ? `${meta.letter} — ${meta.label}` : criterionId,
    summary: `Уточнение критерия ${meta?.letter ?? criterionId} под продукт`,
    patch: { [backendField]: suggestion.text },
    base_revisions: { smarter: 1 },
    cited_source_ids: [],
  }
}

function buildBacklogDraft(sourceCodes: readonly string[] = []): DraftOut {
  const patch: BacklogDraftPatch = {
    operation: 'upsert_items',
    base_item_versions: {},
    items: [
      {
        id: null,
        title: 'Добавить экран приватности перед загрузкой PDF/CSV выписки',
        item_type: 'story',
        priority: 'high',
        status: 'todo',
        epic: 'Онбординг и доверие',
        assignee_user_id: null,
        executor: 'human',
        executor_reason: 'Требуется согласование UX-текста и дизайн-токенов',
        estimate_hours: 3,
        story_points: 3,
        acceptance_criteria: [
          'Перед загрузкой показано явное пояснение о локальном разборе операций',
          'Проверено на 3 интервью-тестах без вопросов о передаче данных',
        ],
      },
      {
        id: null,
        title: 'Настроить парсер регулярных списаний за 28–31 день',
        item_type: 'task',
        priority: 'critical',
        status: 'todo',
        epic: 'Ядро анализа',
        assignee_user_id: null,
        executor: 'agent',
        executor_reason: 'Чёткая спецификация форматов и критериев точности',
        estimate_hours: 4,
        story_points: 5,
        acceptance_criteria: [
          'Точность выделения подписок >= 90% на тестовом наборе',
          'Время разбора выписки <= 60 секунд',
        ],
      },
    ],
    duplicate_warnings: [],
  }
  return {
    id: `draft-backlog-${crypto.randomUUID().slice(0, 8)}`,
    status: 'pending',
    artifact_type: 'backlog',
    target_kind: 'backlog',
    target_id: null,
    scope: 'full',
    target_field: null,
    target_label: 'Бэклог продукта (2 задачи)',
    summary: sourceCodes.length
      ? `Добавить задачи MVP по итогам анализа ${sourceCodes.join(', ')} и критерия точности`
      : 'Добавить задачи MVP и критерии точности парсинга',
    patch: patch as unknown as DraftOut['patch'],
    base_revisions: { backlog_version: 1 },
    cited_source_ids: [...sourceCodes],
  }
}

function buildSprintDraft(): DraftOut {
  const patch: SprintDraftPatch = {
    sprint_title: 'Спринт 1 — Сквозной разбор выписки',
    goal: 'Проверить сквозной сценарий загрузки PDF/CSV и обнаружения забытых подписок',
    start_date: '2026-12-10',
    end_date: '2026-12-17',
    team_availability: {
      members: [],
      reserve_hours: 0,
      notes: '',
    },
    capacity_unit: 'hours',
    capacity_limit: null,
    backlog_item_ids: [],
    implementation_plan: [
      {
        action: 'Реализовать модуль поиска регулярных списаний (ИИ-агент)',
        executor: 'agent',
        assignee_user_id: null,
        deadline: '2026-12-13',
      },
      {
        action: 'Собрать экран загрузки с пояснением о приватности',
        executor: 'human',
        assignee_user_id: null,
        deadline: '2026-12-15',
      },
    ],
    definition_of_done: 'Пройдены тесты парсера и сквозная проверка с 5 студентами.',
  }
  return {
    id: `draft-sprint-${crypto.randomUUID().slice(0, 8)}`,
    status: 'pending',
    artifact_type: 'sprint',
    target_kind: 'sprint',
    target_id: 'sprint-1',
    scope: 'full',
    target_field: null,
    target_label: 'План спринта',
    summary: 'Цель, доступность команды и план работы с ИИ-агентом',
    patch: patch as unknown as DraftOut['patch'],
    base_revisions: { sprint: 1 },
    cited_source_ids: ['R02'],
  }
}

function buildTeamReviewDraft(sprintId: string | null): DraftOut {
  const patch: TeamReviewDraftPatch = {
    kind: 'retro',
    sprint_id: sprintId,
    review_date: '2026-12-12',
    summary: 'Итоги первой итерации: парсер и UX приватности согласованы, нужно ускорить ревью тестов.',
    items: {
      completed: ['Описаны граничные форматы выписок и критерии приёмки MVP'],
      planned: ['Прогнать контрольную проверку на 5 реальных обезличенных выписках'],
      blockers: [],
      demonstrated: [],
      feedback: ['Команде помогло раннее деление задач на human и agent'],
      improvements: [
        {
          action: 'Фиксировать тестовые примеры вместе с описанием задачи до старта разработки',
          owner_user_id: null,
          due_date: '2026-12-15',
        },
      ],
    },
  }
  return {
    id: `draft-review-${crypto.randomUUID().slice(0, 8)}`,
    status: 'pending',
    artifact_type: 'team_review',
    target_kind: 'team_review',
    target_id: null,
    scope: 'full',
    target_field: null,
    target_label: 'Заметка встречи Retro',
    summary: 'Сводка ретроспективы и улучшение процесса тестирования',
    patch: patch as unknown as DraftOut['patch'],
    base_revisions: {},
    cited_source_ids: [],
  }
}

function readDialogStore(projectId: string): DialogStore {
  const stored = readStored<Dialog[] | DialogStore>(dialogKey(projectId), [])
  if (Array.isArray(stored)) return { revision: 0, dialogs: stored, appliedDrafts: [] }
  const dialogs = stored && Array.isArray(stored.dialogs) ? stored.dialogs : []
  const revision = stored && typeof stored.revision === 'number' && Number.isFinite(stored.revision) ? stored.revision : 0
  const appliedDrafts = stored && Array.isArray(stored.appliedDrafts)
    ? stored.appliedDrafts.filter((id): id is string => typeof id === 'string') : []
  return { revision, dialogs, appliedDrafts }
}

export const trainerApi = {
  readDialogs(projectId: string): Dialog[] {
    try {
      const { dialogs: saved, appliedDrafts = [] } = readDialogStore(projectId)
      const normalized: Dialog[] = []
      for (const rawDialog of saved) {
        if (!rawDialog || typeof rawDialog !== 'object') continue
        const rec = rawDialog as Record<string, unknown>
        if (typeof rec.id !== 'string' || typeof rec.title !== 'string' || !Array.isArray(rec.messages)) {
          continue
        }
        const messages = rec.messages
          .map((msg, idx) => normalizeLegacyMessage(msg, idx, rec.id as string, appliedDrafts))
          .filter((msg): msg is Message => msg !== null)
        normalized.push({
          id: rec.id,
          title: rec.title,
          scope: typeof rec.scope === 'string' ? (rec.scope as StageId) : undefined,
          module_type: typeof rec.module_type === 'string' ? (rec.module_type as DialogModule) : null,
          messages,
        })
      }
      return normalized
    } catch {
      return []
    }
  },

  revision(projectId: string): number {
    return readDialogStore(projectId).revision
  },

  async saveDialogs(projectId: string, expected_revision: number, dialogs: Dialog[]) {
    const store = readDialogStore(projectId)
    checkVersion(expected_revision, store.revision, 'WORKSPACE_VERSION_CONFLICT')
    const saved: DialogStore = { revision: store.revision + 1, dialogs, appliedDrafts: store.appliedDrafts }
    writeStored(dialogKey(projectId), saved)
    return saved
  },

  hasAppliedDraft(projectId: string, draftId: string): boolean {
    return (readDialogStore(projectId).appliedDrafts ?? []).includes(draftId)
  },

  async commitDraftResolution(
    projectId: string, dialogId: string, draftId: string,
    status: 'applied' | 'dismissed', rationale?: string,
  ) {
    const store = readDialogStore(projectId)
    const current = trainerApi.readDialogs(projectId)
    const target = current.find(dialog => dialog.id === dialogId)
    if (!target) throw new MockApiError(404, 'NOT_FOUND', 'Диалог не найден.')
    const nextDialogs = current.map(dialog => dialog.id === dialogId ? {
      ...dialog,
      messages: dialog.messages.map(msg => msg.draft?.id === draftId ? {
        ...msg, draft: { ...msg.draft, status },
        applied_rationale: status === 'applied' ? rationale ?? null : msg.applied_rationale,
      } : msg),
    } : dialog)
    const applied = store.appliedDrafts ?? []
    const appliedDrafts = status === 'applied' && !applied.includes(draftId) ? [...applied, draftId] : applied
    const saved: DialogStore = { revision: store.revision + 1, dialogs: nextDialogs, appliedDrafts }
    writeStored(dialogKey(projectId), saved)
    return saved
  },

  async reply({ request, projectName, topic, materials, revisions, sprintId, researchPlan, researchAnalysis, canvas, storyMap }: {
    request: SendMessageRequest
    projectName: string
    topic?: Topic
    materials: MaterialOut[]
    revisions: DraftOut['base_revisions']
    sprintId: string | null
    memberIds?: string[]
    researchPlan?: ResearchPlanData
    researchAnalysis?: ResearchAnalysisData
    canvas?: CanvasData
    storyMap?: StoryMapData
  }): Promise<Message> {
    if (!request.content.trim() || request.content.trim().length > 4000 || (request.material_ids?.length ?? 0) > 20) {
      throw new MockApiError(422, 'VALIDATION_ERROR', 'Введите от 1 до 4000 символов и прикрепите до 20 материалов.')
    }
    const selected = (request.material_ids ?? []).map(code => materials.find(item => item.code === code))
    if (selected.some(item => !item)) {
      throw new MockApiError(422, 'SOURCE_NOT_IN_PROJECT', 'Прикреплённый материал не найден в проекте.')
    }
    const selectedCriterion = smarterCriteria.find(item => item.id === request.active_field)?.id
    const reply = await buildMockReply({
      content: request.content, mode: request.mode, projectName, topic, selectedCriterion,
      materials: selected.length ? selected.filter((item): item is MaterialOut => Boolean(item)) : materials,
      materialCodes: request.material_ids ?? [], sprintId, researchPlan, researchAnalysis, canvas, storyMap,
    })
    const allowed = new Set((selected.length ? selected : materials).map(item => item?.code))
    const keep = (codes?: string[]) => codes?.filter(code => allowed.has(code))
    return {
      ...reply,
      cited_source_ids: keep(reply.cited_source_ids),
      evidence_quotes: reply.evidence_quotes?.filter(quote => allowed.has(quote.source_id)),
      agent_steps: reply.agent_steps?.map(step => ({ ...step, source_codes: keep(step.source_codes ?? undefined) })),
      draft: reply.draft ? {
        ...reply.draft,
        target_id: reply.draft.target_kind === 'sprint' ? request.target_id ?? null : reply.draft.target_id,
        base_revisions: revisionsForDraft(reply.draft, revisions),
        cited_source_ids: keep(reply.draft.cited_source_ids) ?? [],
      } : reply.draft,
    }
  },
}

function revisionsForDraft(draft: DraftOut, revisions: DraftOut['base_revisions']): DraftOut['base_revisions'] {
  switch (draft.target_kind) {
    case 'artifact': return { artifact: revisions[draft.artifact_type] ?? 0 }
    case 'backlog': return { backlog_version: revisions.backlog_version ?? 0 }
    case 'sprint': return { backlog_version: revisions.backlog_version ?? 0, sprint: revisions.sprint ?? 0 }
    case 'team_review': return { team_review: revisions.team_review ?? 0 }
  }
}

async function buildMockReply({
    content,
    materialCodes,
    sprintId,
    projectName,
    mode,
    topic,
    selectedCriterion,
    materials = [],
    researchPlan,
    researchAnalysis,
    canvas,
    storyMap,
  }: {
    content: string
    materialCodes: string[]
    sprintId: string | null
    projectName: string
    mode: TrainerMode
    topic?: Topic
    selectedCriterion?: CriterionId | null
    materials?: readonly MaterialOut[]
    researchPlan?: ResearchPlanData
    researchAnalysis?: ResearchAnalysisData
    canvas?: CanvasData
    storyMap?: StoryMapData
  }): Promise<Message> {
    const text = content.toLocaleLowerCase('ru')
    const id = `msg-${crypto.randomUUID().slice(0, 8)}`
    const prefixAttachment = materialCodes.length ? 'Материалы: ' + materialCodes.join(', ') + '. ' : ''

    if (mode === 'research_plan') {
      const sources = materials.filter(item => item.status === 'conducted').slice(0, 3)
      const codes = sources.map(item => item.code)
      if (text.includes('участник') || text.includes('выборк')) {
        return {
          id,
          role: 'trainer',
          mode,
          text: `${prefixAttachment}Наберите студентов с разным опытом платных подписок из 2–3 учебных сообществ. Перед массовым опросом проверьте формулировки на 3 пилотных респондентах.`,
          questions: ['Какой канал рекрутинга даст вам первые 5 интервью быстрее всего?'],
          quick_replies: ['Уточни вторую гипотезу', 'Перейти к материалам'],
        }
      }
      return {
        id,
        role: 'trainer',
        mode,
        text: `${prefixAttachment}Уточните, кого вы опрашиваете, что измеряете и какой порог подтвердит гипотезу. Подготовил черновик гипотезы.`,
        agent_steps: [
          {
            type: 'tool_call',
            seq: 1,
            label_ru: 'Чтение материалов проекта',
            tool_name: 'get_materials',
            status: 'ok',
            source_codes: codes,
            duration_ms: 28,
          },
          {
            type: 'tool_call',
            seq: 2,
            label_ru: 'Проверка черновика',
            tool_name: 'validate_draft',
            status: 'ok',
            source_codes: codes,
            duration_ms: 8,
          },
        ],
        cited_source_ids: codes,
        evidence_quotes: sources.map(item => ({ source_id: item.code, quote: item.content.slice(0, 140) })),
        draft: buildResearchHypothesisDraft(researchPlan?.hypotheses ?? [], codes),
        questions: ['Достаточно ли выборки в 50 студентов для проверки этой гипотезы?'],
        quick_replies: ['Помоги выбрать участников', 'Собери выводы по материалам'],
      }
    }

    if (mode === 'research_analysis') {
      const conducted = materials.filter(item => item.status === 'conducted')
      const citedCodes = conducted.slice(0, 3).map(item => item.code)
      const quotes: EvidenceQuote[] = conducted
        .slice(0, 2)
        .map(item => ({ source_id: item.code, quote: item.content.slice(0, 140) }))
      if (!citedCodes.length) {
        return { id, role: 'trainer', mode, text: prefixAttachment + 'Для анализа добавьте проведённые материалы с текстом.' }
      }
      const activeCodes = citedCodes
      return {
        id,
        role: 'trainer',
        mode,
        text: `${prefixAttachment}Свёл ключевые наблюдения из проведённых материалов (${activeCodes.join(', ')}) в структуру анализа с вердиктами по гипотезам:`,
        agent_steps: [
          {
            type: 'tool_call',
            seq: 1,
            label_ru: 'Чтение проведённых материалов',
            tool_name: 'get_materials',
            status: 'ok',
            source_codes: activeCodes,
            duration_ms: 34,
          },
          {
            type: 'tool_call',
            seq: 2,
            label_ru: 'Проверка цитат и структуры анализа',
            tool_name: 'validate_draft',
            status: 'ok',
            source_codes: activeCodes,
            duration_ms: 11,
          },
        ],
        cited_source_ids: activeCodes,
        evidence_quotes: quotes,
        draft: {
          id: `draft-analysis-${crypto.randomUUID().slice(0, 8)}`,
          status: 'pending',
          artifact_type: 'research_analysis',
          target_kind: 'artifact',
          target_id: null,
          scope: 'full',
          target_field: null,
          target_label: 'Синтез и анализ исследований',
          summary: `Синтез выводов и вердиктов по источникам ${activeCodes.join(', ')}`,
          patch: {
            summary: 'Материалы для анализа: ' + conducted.slice(0, 3).map(item => item.title).join(', '),
            findings: conducted.slice(0, 3).map((item, index) => ({
              id: 'fnd_0' + (index + 1), text: item.content.slice(0, 400), cited_source_ids: [item.code],
            })),
            hypothesis_verdicts: researchAnalysis?.hypothesis_verdicts ?? [],
            next_actions: ['Сопоставить наблюдения с гипотезами плана исследования'],
          } as unknown as DraftOut['patch'],
          base_revisions: { research_analysis: 1 },
          cited_source_ids: activeCodes,
        },
        questions: ['Какой вывод вы считаете самым рискованным для первой версии MVP?'],
        quick_replies: ['Уточни цель SMARTER', 'Перенести в задачи бэклога'],
      }
    }

    if (mode === 'smarter') {
      const criterion =
        [...smarterCriteria]
          .reverse()
          .find(
            item =>
              text.includes(item.name.toLowerCase()) ||
              text.includes(item.label.toLocaleLowerCase('ru').slice(0, 7)),
          )?.id ??
        selectedCriterion ??
        'measurable'
      return {
        id,
        role: 'trainer',
        mode,
        text: `${prefixAttachment}Подготовил формулировку для выбранного критерия SMARTER. Примените черновик и при необходимости скорректируйте детали:`,
        agent_steps: [
          {
            type: 'tool_call',
            seq: 1,
            label_ru: 'Загрузка артефакта SMARTER',
            tool_name: 'get_artifact',
            status: 'ok',
            duration_ms: 15,
          },
          {
            type: 'tool_call',
            seq: 2,
            label_ru: 'Валидация патча поля',
            tool_name: 'validate_draft',
            status: 'ok',
            duration_ms: 5,
          },
        ],
        draft: buildSmarterDraft(criterion, projectName),
        questions: ['Сможет ли команда уложиться в этот показатель до 19 декабря?'],
        quick_replies: ['Следующий критерий', 'Перейти к Lean Canvas'],
      }
    }

    if (mode === 'ikr') {
      const isExample = text.includes('пример')
      return {
        id,
        role: 'trainer',
        mode,
        text: isExample
          ? `${prefixAttachment}Пример для сервиса подписок: на уровне 1 сервис сам выявляет регулярные списания из выписки, на уровне 2 банк предупреждает заранее без отдельного сервиса, на уровне 3 забытых продлений не возникает.`
          : `${prefixAttachment}Сформулировал первый уровень ИКР — какую пользу пользователь получает напрямую от системы:`,
        agent_steps: [
          {
            type: 'tool_call',
            seq: 1,
            label_ru: 'Проверка артефакта ИКР',
            tool_name: 'get_artifact',
            status: 'ok',
            duration_ms: 14,
          },
        ],
        draft: {
          id: `draft-ikr-${crypto.randomUUID().slice(0, 8)}`,
          status: 'pending',
          artifact_type: 'ikr',
          target_kind: 'artifact',
          target_id: null,
          scope: 'field',
          target_field: 'level_1_self_service',
          target_label: 'Уровень 1 — Система сама делает полезное',
          summary: 'Формулировка базовой ценности ИКР для первого уровня',
          patch: {
            level_1_self_service:
              'Сервис самостоятельно находит все регулярные подписки по выписке и предупреждает о списании за 2 дня.',
          },
          base_revisions: { ikr: 1 },
          cited_source_ids: [],
        },
        questions: ['Какое ручное действие пользователя исчезает на этом уровне?'],
        quick_replies: ['Покажи пример ИКР', 'Помоги с воронкой ценности'],
      }
    }

    if (mode === 'canvas') {
      const canvasSources = materials.filter(item => item.status === 'conducted').slice(0, 2).map(item => item.code)
      const existingUvp = canvas?.uvp ?? []
      if (existingUvp.length >= 50) {
        return {
          id,
          role: 'trainer',
          mode,
          text: `${prefixAttachment}В блоке УЦП уже достигнут максимум 50 карточек. Освободите слот или уточните существующие карточки, чтобы добавить новую формулировку.`,
          cited_source_ids: canvasSources,
          questions: ['Какую из существующих карточек УЦП стоит объединить или убрать?'],
          quick_replies: ['Уточни каналы привлечения', 'Перейти к User Story Map'],
        }
      }
      const newCard = {
        id: `canvas-uvp-${crypto.randomUUID().slice(0, 6)}`,
        text: 'Все активные подписки и ближайшие списания из PDF/CSV за 60 секунд без доступа к карте',
      }
      return {
        id,
        role: 'trainer',
        mode,
        text: canvasSources.length
          ? `${prefixAttachment}Собрал предложение для блока УЦП (UVP) Lean Canvas с опорой на ${canvasSources.join(', ')}:`
          : `${prefixAttachment}Собрал предложение для блока УЦП (UVP) Lean Canvas с фокусом на скорость и приватность:`,
        agent_steps: [
          {
            type: 'tool_call',
            seq: 1,
            label_ru: 'Загрузка Lean Canvas',
            tool_name: 'get_artifact',
            status: 'ok',
            duration_ms: 16,
          },
        ],
        cited_source_ids: canvasSources,
        draft: {
          id: `draft-canvas-${crypto.randomUUID().slice(0, 8)}`,
          status: 'pending',
          artifact_type: 'canvas',
          target_kind: 'artifact',
          target_id: null,
          scope: 'field',
          target_field: 'uvp',
          target_label: 'Уникальное ценностное предложение',
          summary: 'Дополнить блок УЦП фокусом на скорость и приватность',
          patch: {
            uvp: [...existingUvp, newCard],
          } as unknown as DraftOut['patch'],
          base_revisions: { canvas: 1 },
          cited_source_ids: canvasSources,
        },
        questions: ['Какое нечестное преимущество удержит пользователей от ухода к таблице?'],
        quick_replies: ['Уточни каналы привлечения', 'Перейти к User Story Map'],
      }
    }

    if (mode === 'story_map') {
      const existingRoles = storyMap?.roles ?? []
      const existingNodes = existingRoles.reduce(
        (sum, role) => sum + 1 + role.goals.reduce((goalSum, goal) => goalSum + 1 + goal.tasks.length, 0),
        0,
      )
      if (existingRoles.length >= 20 || existingNodes + 3 > 500) {
        return {
          id,
          role: 'trainer',
          mode,
          text: `${prefixAttachment}Достигнут лимит User Story Map (до 20 ролей и до 500 узлов). Упростите дерево, чтобы добавить новую роль без потери существующих данных.`,
          questions: ['Какую ветку USM можно объединить перед добавлением нового сценария?'],
          quick_replies: ['Сформируй задачи в бэклог'],
        }
      }
      const roleUid = crypto.randomUUID().slice(0, 6)
      const newRole = {
        id: `usm-role-${roleUid}`,
        name: 'Студент с регулярными подписками',
        goals: [
          {
            id: `usm-goal-${roleUid}`,
            title: 'Найти забытые автосписания',
            tasks: [
              {
                id: `usm-task-${roleUid}`,
                title: 'Загрузить выписку PDF/CSV',
                short_description: 'Безопасный импорт операций за месяц',
                description:
                  'Пользователь выбирает файл выписки, видит пояснение о локальной обработке и запускает поиск подписок.',
                expected_result: 'Через ≤ 1 мин отображён список найденных подписок.',
              },
            ],
          },
        ],
      }
      return {
        id,
        role: 'trainer',
        mode,
        text: `${prefixAttachment}Предлагаю дополнить User Story Map коротким сквозным сценарием загрузки выписки:`,
        agent_steps: [
          {
            type: 'tool_call',
            seq: 1,
            label_ru: 'Чтение дерева User Story Map',
            tool_name: 'get_artifact',
            status: 'ok',
            duration_ms: 19,
          },
        ],
        draft: {
          id: `draft-usm-${crypto.randomUUID().slice(0, 8)}`,
          status: 'pending',
          artifact_type: 'story_map',
          target_kind: 'artifact',
          target_id: null,
          scope: 'full',
          target_field: null,
          target_label: 'Сценарий «Импорт и контроль выписки»',
          summary: 'Добавить роль «Студент с подписками» и задачу импорта CSV/PDF',
          patch: {
            roles: [...existingRoles, newRole],
          } as unknown as DraftOut['patch'],
          base_revisions: { story_map: 1 },
          cited_source_ids: [],
        },
        questions: ['Какие шаги этого пути можно отложить после защиты MVP?'],
        quick_replies: ['Сформируй задачи в бэклог'],
      }
    }

    if (mode === 'backlog') {
      const backlogSources = materials.filter(item => item.status === 'conducted').slice(0, 2).map(item => item.code)
      return {
        id,
        role: 'trainer',
        mode,
        text: `${prefixAttachment}Собрал два элемента бэклога с разделением на задачи для человека и для ИИ-агента:`,
        agent_steps: [
          {
            type: 'tool_call',
            seq: 1,
            label_ru: 'Анализ текущего бэклога',
            tool_name: 'list_backlog',
            status: 'ok',
            duration_ms: 21,
          },
          {
            type: 'tool_call',
            seq: 2,
            label_ru: 'Проверка дубликатов и оценки',
            tool_name: 'validate_draft',
            status: 'ok',
            duration_ms: 10,
          },
        ],
        cited_source_ids: backlogSources,
        draft: buildBacklogDraft(backlogSources),
        questions: ['Готовы ли критерии приёмки парсера к делегированию ИИ-агенту?'],
        quick_replies: ['Спланировать первый спринт', 'Проверить оценки часов'],
      }
    }

    if (mode === 'sprint') {
      const sprintSources = materials.filter(item => item.status === 'conducted').slice(0, 1).map(item => item.code)
      return {
        id,
        role: 'trainer',
        mode,
        text: `${prefixAttachment}Подготовил сбалансированный черновик спринта с учётом доступности команды:`,
        agent_steps: [
          {
            type: 'tool_call',
            seq: 1,
            label_ru: 'Загрузка спринта и бэклога',
            tool_name: 'get_sprint',
            status: 'ok',
            duration_ms: 24,
          },
          {
            type: 'tool_call',
            seq: 2,
            label_ru: 'Расчёт ёмкости спринта',
            tool_name: 'validate_draft',
            status: 'ok',
            duration_ms: 9,
          },
        ],
        cited_source_ids: sprintSources,
        draft: buildSprintDraft(),
        questions: ['Все ли участники подтвердили свои доступные часы на эту неделю?'],
        quick_replies: ['Подготовить повестку Retro'],
      }
    }

    if (mode === 'team_review') {
      return {
        id,
        role: 'trainer',
        mode,
        text: `${prefixAttachment}Собрал структуру итогов встречи команды (Retro) с договорённостью по улучшению процесса:`,
        agent_steps: [
          {
            type: 'tool_call',
            seq: 1,
            label_ru: 'Чтение активного спринта и встреч',
            tool_name: 'get_sprint',
            status: 'ok',
            duration_ms: 19,
          },
        ],
        draft: buildTeamReviewDraft(sprintId),
        questions: ['Кто возьмёт на контроль проверку улучшений до конца недели?'],
        quick_replies: ['Сформировать заметку Demo', 'Вернуться к спринту'],
      }
    }

    const inferred =
      topic ??
      (text.includes('икр') ? 'idea' : undefined) ??
      (text.includes('маршрут') ? 'route' : undefined) ??
      (text.includes('методик') ? 'method' : undefined)
    const answer = inferred
      ? replies[inferred]
      : `Для проекта «${projectName}» начнём с проверяемой гипотезы. Кто столкнулся с проблемой в последний раз, что произошло и как человек решил её сейчас?`
    return {
      id,
      role: 'trainer',
      mode: 'general',
      text: `${prefixAttachment}${answer}`,
      questions: ['Какой этап PDLC разберём первым?'],
      quick_replies: ['Сформулировать ИКР', 'Посмотреть маршрут'],
    }
}
