import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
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

const load = name => vite.ssrLoadModule('/src/' + name)
const readSrc = name => readFileSync(join(root, 'src', name), 'utf8')

const [
  { ApiError },
  { Sprints, runSprintItemMutation },
  { commitSprintItemsChange },
  { Smarter, resolveCollapsedActiveField, resolveSmarterExpanded },
] = await Promise.all([
  load('api/client.ts'),
  load('workspace/Sprints.tsx'),
  load('workspace/hooks/useWorkspacePlanning.ts'),
  load('workspace/Smarter.tsx'),
])

function makeBacklogItem(overrides = {}) {
  return {
    id: 'b1',
    project_id: 'p1',
    title: 'Задача 1',
    description: '',
    type: 'feature',
    priority: 'high',
    status: 'todo',
    executor: 'human',
    assignee_user_id: null,
    epic: '',
    estimate_hours: 4,
    story_points: 3,
    executor_reason: '',
    acceptance_criteria: [],
    order: 1,
    version: 1,
    created_at: '2026-12-17T00:00:00Z',
    updated_at: '2026-12-17T00:00:00Z',
    ...overrides,
  }
}

function makeSprint(overrides = {}) {
  return {
    id: 's1',
    project_id: 'p1',
    number: 1,
    title: 'Спринт 1',
    status: 'draft',
    goal: 'Цель',
    start_date: '2026-12-17',
    end_date: '2026-12-24',
    capacity_unit: 'hours',
    capacity_limit: 10,
    team_availability: { members: [], reserve_hours: 0, notes: '' },
    implementation_plan: [],
    items: [],
    definition_of_done: '',
    capacity_summary: {
      capacity_unit: 'hours',
      capacity_limit: 10,
      raw_member_hours: 10,
      available_hours: 10,
      reserve_hours: 0,
      planned_total: 0,
      remaining_capacity: 10,
      over_capacity: false,
      unestimated_item_ids: [],
      unestimated_count: 0,
    },
    version: 1,
    created_at: '2026-12-17T00:00:00Z',
    updated_at: '2026-12-17T00:00:00Z',
    ...overrides,
  }
}

function renderSprints(propsOverrides = {}) {
  return renderToStaticMarkup(createElement(Sprints, {
    sprints: [makeSprint()],
    activeSprintId: 's1',
    backlogItems: [makeBacklogItem()],
    members: [],
    onSelectSprint: () => {},
    onChangeSprints: () => {},
    onCreateSprint: async () => {},
    ...propsOverrides,
  }))
}

test('P3-1: Sprints отображает стандартный индикатор сохранения в шапке', () => {
  const savingHtml = renderSprints({ saveStatus: 'saving' })
  assert.match(savingHtml, /artifact-save-status artifact-save-status--saving[^>]*>Сохраняется…</)

  const savedHtml = renderSprints({ saveStatus: 'saved' })
  assert.match(savedHtml, /artifact-save-status artifact-save-status--saved[^>]*>Сохранено</)

  const errorHtml = renderSprints({ saveStatus: 'error', error: 'Сбой' })
  assert.match(errorHtml, /artifact-save-status artifact-save-status--error[^>]*>Ошибка сохранения</)
})

test('P3-1: runSprintItemMutation не добавляет задачу до ответа, блокирует повторный вызов и показывает ошибку при reject', async () => {
  assert.equal(typeof runSprintItemMutation, 'function')

  const pending = new Set()
  const confirmedItems = []
  let actionError = ''
  let resolveAdd
  let rejectAdd

  const pendingPromise = runSprintItemMutation({
    itemId: 'b1',
    isPending: id => pending.has(id),
    markPending: (id, busy) => (busy ? pending.add(id) : pending.delete(id)),
    setError: msg => { actionError = msg },
    mutate: () => new Promise(resolve => { resolveAdd = resolve }),
    fallbackError: 'Не удалось добавить задачу в спринт.',
  })

  // Пока запрос в полёте: кнопка заблокирована, повторный клик игнорируется, подтверждённый список пуст
  assert.equal(pending.has('b1'), true)
  assert.equal(confirmedItems.length, 0)
  const duplicateIgnored = await runSprintItemMutation({
    itemId: 'b1',
    isPending: id => pending.has(id),
    markPending: (id, busy) => (busy ? pending.add(id) : pending.delete(id)),
    setError: msg => { actionError = msg },
    mutate: async () => { confirmedItems.push(makeBacklogItem()) },
    fallbackError: 'Не удалось добавить задачу в спринт.',
  })
  assert.equal(duplicateIgnored, false)
  assert.equal(confirmedItems.length, 0)

  resolveAdd()
  assert.equal(await pendingPromise, true)
  assert.equal(pending.has('b1'), false)
  assert.equal(actionError, '')

  // При reject: ошибка форматируется через formatSprintError, фантомная строка не остаётся
  const failedPromise = runSprintItemMutation({
    itemId: 'b2',
    isPending: id => pending.has(id),
    markPending: (id, busy) => (busy ? pending.add(id) : pending.delete(id)),
    setError: msg => { actionError = msg },
    mutate: () => new Promise((_resolve, reject) => { rejectAdd = reject }),
    fallbackError: 'Не удалось добавить задачу в спринт.',
  })
  assert.equal(pending.has('b2'), true)
  rejectAdd(new ApiError(422, 'SPRINT_CAPACITY_EXCEEDED', 'Превышена ёмкость', {
    planned_total: 12,
    capacity_limit: 10,
  }))
  assert.equal(await failedPromise, false)
  assert.equal(pending.has('b2'), false)
  assert.match(actionError, /Превышена ёмкость спринта \(12 из 10\)/)
  assert.equal(confirmedItems.length, 0)
})

test('P3-1: commitSprintItemsChange делает flush перед немедленным save(..., false) без debounce 450ms', async () => {
  assert.equal(typeof commitSprintItemsChange, 'function')

  const calls = []
  let confirmed = [makeSprint({ id: 's1', items: [] })]
  const item = makeBacklogItem({ id: 'b1' })

  await commitSprintItemsChange({
    sprintEditor: {
      flush: async () => {
        calls.push('flush')
      },
      save: async (next, optimistic) => {
        calls.push(['save', typeof next, optimistic])
        assert.equal(optimistic, false)
        confirmed = next(confirmed)
      },
    },
    sprintId: 's1',
    updateItems: items => [...items, item],
  })

  assert.deepEqual(calls, ['flush', ['save', 'function', false]])
  assert.deepEqual(confirmed[0].items.map(row => row.id), ['b1'])

  const contextSrc = readSrc('workspace/WorkspaceContext.tsx')
  const panelSrc = readSrc('workspace/WorkspacePanel.tsx')
  assert.match(contextSrc, /sprintSaveStatus:\s*planning\.sprintEditor\.saveStatus/)
  assert.match(contextSrc, /addSprintItem:\s*planning\.addSprintItem/)
  assert.match(contextSrc, /removeSprintItem:\s*planning\.removeSprintItem/)
  assert.match(panelSrc, /saveStatus=\{state\.sprintSaveStatus\}/)
  assert.match(panelSrc, /onAddSprintItem=\{actions\.addSprintItem\}/)
  assert.match(panelSrc, /onRemoveSprintItem=\{actions\.removeSprintItem\}/)
})

test('P4-1: resolveSmarterExpanded и SSR-рендер Smarter раскрывают activeField без вызова onChange', () => {
  assert.equal(typeof resolveSmarterExpanded, 'function')
  assert.equal(resolveSmarterExpanded('evaluate', 'time_bound'), 'time_bound')
  assert.equal(resolveSmarterExpanded('evaluate', null), 'evaluate')
  assert.equal(resolveSmarterExpanded('evaluate', 'unknown_field'), 'evaluate')
  assert.equal(resolveSmarterExpanded(null, 'specific'), 'specific')

  let onChangeCalled = false
  const html = renderToStaticMarkup(createElement(Smarter, {
    value: {
      criteria: {
        specific: 'Сделать прототип',
        measurable: '',
        achievable: '',
        relevant: '',
        time_bound: 'К 19 декабря',
        evaluate: 'Проверка на 5 пользователях',
        reevaluate: '',
      },
      expanded: 'evaluate',
    },
    activeField: 'time_bound',
    onChange: () => { onChangeCalled = true },
    error: '',
  }))

  assert.equal(onChangeCalled, false)
  assert.match(html, /id="smarter-toggle-time_bound"[^>]*aria-expanded="true"/)
  assert.match(html, /<div id="smarter-field-time_bound"><textarea/)
  assert.match(html, /id="smarter-toggle-evaluate"[^>]*aria-expanded="false"/)
  assert.match(html, /<div id="smarter-field-evaluate" hidden=""/)

  const panelSrc = readSrc('workspace/WorkspacePanel.tsx')
  const smarterSrc = readSrc('workspace/Smarter.tsx')
  assert.match(panelSrc, /activeField=\{state\.trainerMode === 'smarter' \? state\.activeField : null\}/)
  assert.match(smarterSrc, /scrollIntoView\(\{\s*block:\s*'nearest',\s*behavior:\s*reducedMotion \? 'auto' : 'smooth'\s*\}\)/)
})

test('P4-1: тоггл SMARTER не имеет onFocus-гонки и корректно подавляет activeField при ручном переключении/сворачивании', () => {
  assert.equal(typeof resolveCollapsedActiveField, 'function')

  const smarterSrc = readSrc('workspace/Smarter.tsx')
  const toggleBtnMatch = smarterSrc.match(/<button type="button" className="smarter-criterion-toggle"[\s\S]*?>/)
  assert.ok(toggleBtnMatch, 'Кнопка .smarter-criterion-toggle должна присутствовать')
  assert.doesNotMatch(toggleBtnMatch[0], /onFocus=/)
  assert.match(smarterSrc, /<textarea className="artifact-textarea"[\s\S]*?onFocus=\{\(\) => onFieldFocus\?\.\(id\)\}/)
  assert.match(smarterSrc, /if \(!expanded\) onFieldFocus\?\.\(id\)/)

  // Симуляция ручного цикла: активное поле time_bound -> клик по другому критерию specific -> сворачивание -> повторное открытие
  let activeField = 'time_bound'
  let valueExpanded = 'evaluate'
  let collapsed = null

  // 1) Открытие specific без смены activeField (например, standalone или Safari): time_bound подавляется
  const expandedBeforeOtherClick = resolveSmarterExpanded(valueExpanded, collapsed === activeField ? null : activeField) === 'specific'
  assert.equal(expandedBeforeOtherClick, false)
  collapsed = resolveCollapsedActiveField('specific', expandedBeforeOtherClick, activeField)
  valueExpanded = 'specific'
  assert.equal(collapsed, 'time_bound')
  assert.equal(resolveSmarterExpanded(valueExpanded, collapsed === activeField ? null : activeField), 'specific')

  // 2) Смена activeField на time_bound сбрасывает подавление, далее пользователь сворачивает time_bound кликом
  activeField = 'time_bound'
  collapsed = null
  const isTimeBoundExpanded = resolveSmarterExpanded(valueExpanded, activeField) === 'time_bound'
  assert.equal(isTimeBoundExpanded, true)
  collapsed = resolveCollapsedActiveField('time_bound', isTimeBoundExpanded, activeField)
  valueExpanded = null
  assert.equal(collapsed, 'time_bound')
  assert.equal(resolveSmarterExpanded(valueExpanded, collapsed === activeField ? null : activeField), null)

  // 3) Повторный клик по time_bound открывает его снова и снимает подавление
  collapsed = resolveCollapsedActiveField('time_bound', false, activeField)
  valueExpanded = 'time_bound'
  assert.equal(collapsed, null)
  assert.equal(resolveSmarterExpanded(valueExpanded, collapsed === activeField ? null : activeField), 'time_bound')
})

