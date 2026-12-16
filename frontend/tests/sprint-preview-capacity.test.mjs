import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const vite = await createServer({
  root,
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false },
})
after(() => vite.close())

const [{ Trainer }, { Sprints }] = await Promise.all([
  vite.ssrLoadModule('/src/workspace/Trainer.tsx'),
  vite.ssrLoadModule('/src/workspace/Sprints.tsx'),
])

function renderTrainerSprintDraft(patchOverrides = {}) {
  return renderToStaticMarkup(createElement(Trainer, {
    dialog: {
      id: 'd-sprint',
      title: 'Планирование спринта',
      messages: [{
        id: 'm1',
        role: 'trainer',
        mode: 'sprint_plan',
        text: 'Черновик спринта готов.',
        draft: {
          id: 'dr-sprint',
          target_kind: 'sprint',
          status: 'pending',
          summary: 'Создать спринт',
          patch: {
            sprint_title: 'Спринт 1',
            goal: 'Запустить пилот',
            start_date: '2026-12-16',
            end_date: '2026-12-18',
            team_availability: { members: [], reserve_hours: 2, notes: '' },
            capacity_unit: 'hours',
            capacity_limit: 4,
            backlog_item_ids: ['b1', 'b2'],
            implementation_plan: [{ step: 'Шаг 1' }],
            definition_of_done: '',
            ...patchOverrides,
          },
        },
      }],
    },
    draft: '',
    materials: [],
    materialIds: [],
    draftErrors: {},
    draftOperations: new Map(),
    busy: false,
    mode: 'sprint_plan',
    onDraft: () => {},
    onMaterialIds: () => {},
    onSend: () => {},
    onApplyDraft: async () => {},
    onDismissDraft: async () => {},
    onManualFinding: () => {},
  }))
}

function renderSprintsWithSummary(summaryOverrides = {}) {
  return renderToStaticMarkup(createElement(Sprints, {
    sprints: [{
      id: 's1',
      title: 'Спринт 1',
      status: 'draft',
      goal: 'Запуск',
      start_date: '2026-12-16',
      end_date: '2026-12-18',
      capacity_unit: 'hours',
      capacity_limit: 4,
      team_availability: { members: [], reserve_hours: 0, notes: '' },
      implementation_plan: [],
      items: [],
      definition_of_done: '',
      capacity_summary: {
        capacity_unit: 'hours',
        capacity_limit: 4,
        raw_member_hours: 0,
        available_hours: 0,
        reserve_hours: 0,
        planned_total: 0,
        remaining_capacity: 4,
        over_capacity: false,
        unestimated_item_ids: [],
        unestimated_count: 0,
        ...summaryOverrides,
      },
      version: 1,
    }],
    activeSprintId: 's1',
    backlogItems: [],
    members: [],
    onSelectSprint: () => {},
    onChangeSprints: async () => ({}),
    onCreateSprint: async () => ({}),
  }))
}

test('Trainer: превью pending sprint-черновика показывает полные даты, резерв, число задач и пометку о нераспределённых часах', () => {
  const html = renderTrainerSprintDraft()
  assert.match(html, /16\.12\.2026 – 18\.12\.2026/)
  assert.match(html, /Резерв: 2 ч/)
  assert.match(html, /Задач: 2/)
  assert.match(html, /Часы по участникам ещё не распределены/)
})

test('Trainer: превью sprint-черновика с распределёнными участниками не показывает пометку о нераспределённых часах', () => {
  const html = renderTrainerSprintDraft({
    team_availability: {
      members: [{ user_id: 'u1', hours: 6 }],
      reserve_hours: 2,
      notes: '',
    },
  })
  assert.doesNotMatch(html, /Часы по участникам ещё не распределены/)
})

test('Sprints: при нулевых часах участников и заданном лимите показывает статус «не распределены» и лимит', () => {
  const html = renderSprintsWithSummary({ raw_member_hours: 0, capacity_limit: 4 })
  assert.match(html, /Часы по участникам:\s*<strong>не распределены<\/strong>/)
  assert.match(html, /4 ч/)
  assert.doesNotMatch(html, /Часы команды:\s*<strong>0 ч<\/strong>/)
})

test('Sprints: при распределённых часах команды по-прежнему показывает «Часы команды»', () => {
  const html = renderSprintsWithSummary({ raw_member_hours: 10, available_hours: 10, capacity_limit: 10 })
  assert.match(html, /Часы команды:\s*<strong>10 ч<\/strong>/)
})
