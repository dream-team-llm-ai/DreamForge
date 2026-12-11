import type { StageId } from '../workspace/panels'
import type { CriterionId, SmarterProposal } from './mockSmarter'
import { smarterCriteria, smarterSuggestion } from './mockSmarter'
import type { Hypothesis } from './mockResearch'
import { researchSuggestion } from './mockResearch'
import type {
  AgentStepOut,
  BacklogDraftPatch,
  DialogModule,
  DraftOut,
  EvidenceQuote,
  MaterialOut,
  SprintDraftPatch,
  TeamReviewDraftPatch,
  TrainerMode,
} from './types'

export type Message = {
  id: string
  role: 'user' | 'trainer'
  author_name?: string | null
  mode?: TrainerMode
  text: string
  attachment?: string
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

function dialogKey(email: string) {
  return `dreamforge.dialogs.v1:${email.trim().toLowerCase()}`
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

function normalizeLegacyMessage(raw: unknown, index: number): Message | null {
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
      ? (record.evidence_quotes as EvidenceQuote[])
      : undefined,
    agent_steps: Array.isArray(record.agent_steps)
      ? (record.agent_steps as AgentStepOut[])
      : undefined,
    draft: (record.draft as DraftOut | null | undefined) ?? undefined,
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
      id: `legacy-smarter-${index}`,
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
      id: `legacy-research-${index}`,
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
            id: prop.id,
            statement: prop.text,
            verification_method: prop.method,
            success_criterion: prop.criterion,
          },
        ],
      },
      base_revisions: { research_plan: 1 },
      cited_source_ids: [],
    }
  }
  return base
}

function buildResearchHypothesisDraft(): DraftOut {
  return {
    id: `draft-research-${crypto.randomUUID().slice(0, 8)}`,
    status: 'pending',
    artifact_type: 'research_plan',
    target_kind: 'artifact',
    target_id: null,
    scope: 'field',
    target_field: 'hypotheses',
    target_label: 'Гипотеза 2 — проверяемый критерий',
    summary: 'Уточнение второй гипотезы с опорой на интервью R02',
    patch: {
      hypothesis_id: researchSuggestion.id,
      statement: researchSuggestion.text,
      verification_method: researchSuggestion.method,
      success_criterion: researchSuggestion.criterion,
    },
    base_revisions: { research_plan: 1 },
    cited_source_ids: ['R02'],
  }
}

function buildSmarterDraft(criterionId: CriterionId, projectName: string): DraftOut {
  const suggestion = smarterSuggestion(criterionId, projectName)
  const meta = smarterCriteria.find(item => item.id === criterionId)
  const backendField = criterionId === 'timeBound' ? 'time_bound' : criterionId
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

function buildBacklogDraft(): DraftOut {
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
    summary: 'Добавить задачи MVP по итогам анализа R02 и критерия точности',
    patch: patch as unknown as DraftOut['patch'],
    base_revisions: { backlog_version: 1 },
    cited_source_ids: ['M01', 'R02'],
  }
}

function buildSprintDraft(): DraftOut {
  const patch: SprintDraftPatch = {
    sprint_title: 'Спринт 1 — Сквозной разбор выписки',
    goal: 'Проверить сквозной сценарий загрузки PDF/CSV и обнаружения забытых подписок',
    start_date: '2026-12-10',
    end_date: '2026-12-17',
    team_availability: {
      members: [
        { user_id: 'user-anna', hours: 16 },
        { user_id: 'user-mikhail', hours: 16 },
        { user_id: 'user-ivan', hours: 12 },
      ],
      reserve_hours: 8,
      notes: 'Учтён учебный резерв перед зачётной неделей',
    },
    capacity_unit: 'hours',
    capacity_limit: 36,
    backlog_item_ids: [],
    implementation_plan: [
      {
        action: 'Реализовать модуль поиска регулярных списаний (ИИ-агент)',
        executor: 'agent',
        assignee_user_id: 'user-mikhail',
        deadline: '2026-12-13',
      },
      {
        action: 'Собрать экран загрузки с пояснением о приватности',
        executor: 'human',
        assignee_user_id: 'user-elena',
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
    target_label: 'План спринта 1 (36 ч)',
    summary: 'Цель, доступность команды и план работы с ИИ-агентом',
    patch: patch as unknown as DraftOut['patch'],
    base_revisions: { sprint: 1 },
    cited_source_ids: ['R02'],
  }
}

function buildTeamReviewDraft(): DraftOut {
  const patch: TeamReviewDraftPatch = {
    kind: 'retro',
    sprint_id: 'sprint-1',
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
          owner_user_id: 'user-ivan',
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

export const trainerApi = {
  researchDemo(): Dialog {
    return {
      id: 'demo-research',
      title: 'Проверка гипотез',
      scope: 'research',
      module_type: 'research_plan',
      messages: [
        {
          id: 'demo-research-u1',
          role: 'user',
          author_name: 'Анна Петрова',
          mode: 'research_plan',
          text: 'Проверь мои гипотезы для сервиса поиска подписок с учётом материалов.',
        },
        {
          id: 'demo-research-a1',
          role: 'trainer',
          mode: 'research_plan',
          text: 'Первую гипотезу можно проверить опросом. Во второй стоит измерять заявленную готовность загружать выписку и опираться на барьер приватности из интервью R02:',
          agent_steps: [
            {
              type: 'tool_call',
              seq: 1,
              label_ru: 'Чтение материалов исследования',
              tool_name: 'get_materials',
              status: 'ok',
              source_codes: ['R02'],
              duration_ms: 42,
            },
            {
              type: 'tool_call',
              seq: 2,
              label_ru: 'Проверка схемы и цитат черновика',
              tool_name: 'validate_draft',
              status: 'ok',
              source_codes: ['R02'],
              duration_ms: 9,
            },
          ],
          cited_source_ids: ['R02'],
          evidence_quotes: [
            {
              source_id: 'R02',
              quote:
                'Проще загрузить выписку в PDF или CSV, чем руками вспоминать все сервисы, если данные не уходят третьим лицам',
            },
          ],
          draft: buildResearchHypothesisDraft(),
          questions: [
            'Будут ли ответы 50 студентов отражать мнение всей целевой аудитории?',
            'Как вы сформулируете сообщение о приватности перед загрузкой выписки?',
          ],
          quick_replies: ['Помоги выбрать участников', 'Перейти к анализу материалов'],
        },
      ],
    }
  },

  smarterDemo(projectName: string): Dialog {
    const subscriptionDemo = /подпис/i.test(projectName)
    return {
      id: 'demo-smarter',
      title: 'Измеримый критерий',
      scope: 'smarter',
      module_type: 'smarter',
      messages: [
        {
          id: 'demo-smarter-u1',
          role: 'user',
          author_name: 'Анна Петрова',
          mode: 'smarter',
          text: subscriptionDemo
            ? 'Помоги сформулировать измеримый критерий для сервиса поиска подписок.'
            : `Помоги сформулировать измеримый критерий для проекта «${projectName}».`,
        },
        {
          id: 'demo-smarter-a1',
          role: 'trainer',
          mode: 'smarter',
          text: subscriptionDemo
            ? 'Предлагаю зафиксировать два измеримых порога: точность распознавания подписок и время обработки выписки.'
            : 'Предлагаю оценить долю пользователей, которые проходят основной сценарий самостоятельно.',
          agent_steps: [
            {
              type: 'tool_call',
              seq: 1,
              label_ru: 'Загрузка карточки SMARTER',
              tool_name: 'get_artifact',
              status: 'ok',
              duration_ms: 18,
            },
            {
              type: 'tool_call',
              seq: 2,
              label_ru: 'Проверка черновика',
              tool_name: 'validate_draft',
              status: 'ok',
              duration_ms: 6,
            },
          ],
          draft: buildSmarterDraft('measurable', projectName),
          questions: ['На скольких тестовых выписках вы проверите точность до защиты?'],
          quick_replies: ['Уточнить достижимость (A)', 'Проверить связку с Canvas'],
        },
      ],
    }
  },

  readDialogs(email: string): Dialog[] {
    try {
      const saved = JSON.parse(localStorage.getItem(dialogKey(email)) ?? 'null')
      if (!Array.isArray(saved)) return []
      const normalized: Dialog[] = []
      for (const rawDialog of saved) {
        if (!rawDialog || typeof rawDialog !== 'object') continue
        const rec = rawDialog as Record<string, unknown>
        if (typeof rec.id !== 'string' || typeof rec.title !== 'string' || !Array.isArray(rec.messages)) {
          continue
        }
        const messages = rec.messages
          .map((msg, idx) => normalizeLegacyMessage(msg, idx))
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

  saveDialogs(email: string, dialogs: Dialog[]) {
    localStorage.setItem(dialogKey(email), JSON.stringify(dialogs))
  },

  async reply({
    question,
    projectName,
    mode,
    topic,
    selectedCriterion,
    materials = [],
  }: {
    question: Message
    projectName: string
    mode: TrainerMode
    topic?: Topic
    selectedCriterion?: CriterionId | null
    materials?: readonly MaterialOut[]
  }): Promise<Message> {
    const text = question.text.toLocaleLowerCase('ru')
    const id = `msg-${crypto.randomUUID().slice(0, 8)}`
    const prefixAttachment = question.attachment
      ? `В деморежиме доступно имя вложения «${question.attachment}». `
      : ''

    if (mode === 'research_plan') {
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
        text: `${prefixAttachment}Уточните, кого вы опрашиваете, что измеряете и какой порог подтвердит гипотезу. Подготовил черновик на основе интервью R02:`,
        agent_steps: [
          {
            type: 'tool_call',
            seq: 1,
            label_ru: 'Чтение материалов проекта',
            tool_name: 'get_materials',
            status: 'ok',
            source_codes: ['R02'],
            duration_ms: 28,
          },
          {
            type: 'tool_call',
            seq: 2,
            label_ru: 'Проверка черновика',
            tool_name: 'validate_draft',
            status: 'ok',
            source_codes: ['R02'],
            duration_ms: 8,
          },
        ],
        cited_source_ids: ['R02'],
        evidence_quotes: [
          {
            source_id: 'R02',
            quote:
              'Проще загрузить выписку в PDF или CSV, чем руками вспоминать все сервисы, если данные не уходят третьим лицам',
          },
        ],
        draft: buildResearchHypothesisDraft(),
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
      const activeCodes = citedCodes.length ? citedCodes : ['M01', 'R02']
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
            summary:
              'Проведённые заметки и интервью подтверждают потерю подписок в ленте операций и запрос на приватный разбор выписки.',
            findings: [
              {
                id: 'fnd_01',
                text: 'Маскировка автосписаний в банковской ленте мешает заметить окончание пробного периода.',
                cited_source_ids: activeCodes,
              },
            ],
            hypothesis_verdicts: [
              {
                hypothesis: 'Студенты готовы предоставить банковскую выписку для поиска подписок.',
                verdict: 'confirmed',
                evidence: `Подтверждено в материалах ${activeCodes.join(', ')} при условии прозрачной приватности.`,
              },
            ],
            next_actions: ['Завершить опрос R03 для количественной проверки доли пользователей'],
          },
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
      return {
        id,
        role: 'trainer',
        mode,
        text: `${prefixAttachment}Собрал предложение для блока УЦП (UVP) Lean Canvas с опорой на интервью R02:`,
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
        cited_source_ids: ['R02'],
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
            uvp: [
              {
                id: `canvas-uvp-${crypto.randomUUID().slice(0, 6)}`,
                text: 'Все активные подписки и ближайшие списания из PDF/CSV за 60 секунд без доступа к карте',
              },
            ],
          },
          base_revisions: { canvas: 1 },
          cited_source_ids: ['R02'],
        },
        questions: ['Какое нечестное преимущество удержит пользователей от ухода к таблице?'],
        quick_replies: ['Уточни каналы привлечения', 'Перейти к User Story Map'],
      }
    }

    if (mode === 'story_map') {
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
            roles: [
              {
                id: 'usm-role-demo',
                name: 'Студент с регулярными подписками',
                goals: [
                  {
                    id: 'usm-goal-demo',
                    title: 'Найти забытые автосписания',
                    tasks: [
                      {
                        id: 'usm-task-demo',
                        title: 'Загрузить выписку PDF/CSV',
                        short_description: 'Безопасный импорт операций за месяц',
                        description:
                          'Пользователь выбирает файл выписки, видит пояснение о локальной обработке и запускает поиск подписок.',
                        expected_result: 'Через ≤ 1 мин отображён список найденных подписок.',
                      },
                    ],
                  },
                ],
              },
            ],
          },
          base_revisions: { story_map: 1 },
          cited_source_ids: [],
        },
        questions: ['Какие шаги этого пути можно отложить после защиты MVP?'],
        quick_replies: ['Сформируй задачи в бэклог'],
      }
    }

    if (mode === 'backlog') {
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
        cited_source_ids: ['M01', 'R02'],
        draft: buildBacklogDraft(),
        questions: ['Готовы ли критерии приёмки парсера к делегированию ИИ-агенту?'],
        quick_replies: ['Спланировать первый спринт', 'Проверить оценки часов'],
      }
    }

    if (mode === 'sprint') {
      return {
        id,
        role: 'trainer',
        mode,
        text: `${prefixAttachment}Подготовил сбалансированный черновик спринта с учётом доступности команды и 8 часов резерва:`,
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
        cited_source_ids: ['R02'],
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
        draft: buildTeamReviewDraft(),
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
  },
}
