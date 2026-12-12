import type { ActionPlanItem, HypothesisItem, ResearchPlanData } from './types'
import { artifactApi } from './mockArtifact'
import { MockApiError } from './mockStorage'
import { normalizeResearchPlan, record } from './normalizers'

export type ResearchItem = { id: string; text: string }
export type Hypothesis = ResearchItem & { method: string; criterion: string; status?: HypothesisItem['status'] }
export type ResearchTask = ResearchItem & { deadline: string; owner: string; method?: ActionPlanItem['method']; status?: ActionPlanItem['status'] }
export type ResearchPlan = {
  goals: ResearchItem[]
  questions: ResearchItem[]
  hypotheses: Hypothesis[]
  audience: ResearchPlanData['target_audience']
  methods?: ResearchPlanData['methods']
  tasks: ResearchTask[]
  outcomes: string
  expanded: string | null
}

export const researchMethods = ['Опрос', 'Интервью', 'Наблюдение', 'Анализ данных', 'Эксперимент']

export const researchSuggestion: Hypothesis = {
  id: 'hypothesis-2',
  text: 'Не менее 50% опрошенных студентов сообщат, что готовы загрузить банковскую выписку для автоматического поиска подписок.',
  method: 'Опрос',
  criterion: 'Не менее 50% положительных ответов',
}

export function researchView(data: ResearchPlanData): ResearchPlan {
  return {
    goals: data.goals.map((text, index) => ({ id: 'goal-' + index, text })),
    questions: data.research_questions.map((text, index) => ({ id: 'question-' + index, text })),
    hypotheses: data.hypotheses.map((row, index) => ({
      id: 'hypothesis-' + (index + 1), text: row.statement, method: row.verification_method,
      criterion: row.success_criterion, status: row.status,
    })),
    audience: data.target_audience,
    tasks: data.action_plan.map((row, index) => ({ ...row, id: 'task-' + index, text: row.action })),
    outcomes: data.expected_results,
    methods: data.methods,
    expanded: null,
  }
}

export function researchDocument(plan: ResearchPlan): ResearchPlanData {
  return {
    goals: plan.goals.map(row => row.text),
    research_questions: plan.questions.map(row => row.text),
    hypotheses: plan.hypotheses.map(row => ({
      statement: row.text, verification_method: row.method, success_criterion: row.criterion, status: row.status,
    })),
    target_audience: plan.audience,
    action_plan: plan.tasks.map(row => ({
      action: row.text, deadline: row.deadline, owner: row.owner, method: row.method, status: row.status,
    })),
    expected_results: plan.outcomes,
    methods: plan.methods,
  }
}

function validateResearchPlan(data: ResearchPlanData) {
  if (data.goals.length > 50 || data.goals.some(item => item.length > 500)) {
    throw new MockApiError(422, 'VALIDATION_ERROR', 'Допустимо до 50 целей длиной не более 500 символов.')
  }
  if (data.research_questions.length > 50 || data.research_questions.some(item => item.length > 500)) {
    throw new MockApiError(422, 'VALIDATION_ERROR', 'Допустимо до 50 вопросов длиной не более 500 символов.')
  }
  if (data.hypotheses.length > 50 || data.hypotheses.some(item =>
    item.statement.length > 1000 || item.verification_method.length > 1000 || item.success_criterion.length > 1000,
  )) {
    throw new MockApiError(422, 'VALIDATION_ERROR', 'Допустимо до 50 гипотез, поля не длиннее 1000 символов.')
  }
  if (typeof data.target_audience === 'string' && data.target_audience.length > 4000) {
    throw new MockApiError(422, 'VALIDATION_ERROR', 'Описание целевой аудитории не должно превышать 4000 символов.')
  }
  if (data.action_plan.length > 50 || data.action_plan.some(item =>
    item.action.length > 1000 || item.deadline.length > 200 || item.owner.length > 200 ||
    (typeof item.method === 'string' && item.method.length > 200),
  )) {
    throw new MockApiError(422, 'VALIDATION_ERROR', 'Допустимо до 50 шагов плана, действие до 1000 символов, срок/ответственный/метод до 200.')
  }
  if (Array.isArray(data.methods) && (data.methods.length > 50 || data.methods.some(item => item.length > 500))) {
    throw new MockApiError(422, 'VALIDATION_ERROR', 'Допустимо до 50 методов исследования длиной не более 500 символов.')
  }
  if (data.expected_results.length > 4000) {
    throw new MockApiError(422, 'VALIDATION_ERROR', 'Ожидаемые результаты не должны превышать 4000 символов.')
  }
}

export const researchApi = artifactApi('research_plan', 'research', raw => {
  if (!Array.isArray(raw.questions)) return normalizeResearchPlan(raw)
  const items = (value: unknown) => Array.isArray(value) ? value.map(record) : []
  return normalizeResearchPlan({
    ...raw,
    goals: items(raw.goals).map(row => row.text),
    research_questions: items(raw.questions).map(row => row.text),
    hypotheses: items(raw.hypotheses).map(row => ({
      ...row, statement: row.text, verification_method: row.method, success_criterion: row.criterion,
    })),
    action_plan: items(raw.tasks).map(row => ({ ...row, action: row.text })),
    expected_results: raw.outcomes,
  })
}, validateResearchPlan)
