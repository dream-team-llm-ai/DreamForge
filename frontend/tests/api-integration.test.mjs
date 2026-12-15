import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const vite = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false } })
after(() => vite.close())

const load = name => vite.ssrLoadModule('/src/' + name)

const storage = new Map()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return storage.size },
    key: index => Array.from(storage.keys())[index] ?? null,
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: key => storage.delete(key),
  },
})

let fetchQueue = []
let fetchCalls = []
const originalFetch = globalThis.fetch

function mockFetch(handler) {
  fetchQueue.push(handler)
}

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

Object.defineProperty(globalThis, 'fetch', {
  configurable: true,
  value: async (url, init = {}) => {
    fetchCalls.push({ url: String(url), init })
    const next = fetchQueue.shift()
    if (!next) {
      throw new Error(`Неожиданный вызов fetch: ${init.method ?? 'GET'} ${url}`)
    }
    return next(String(url), init)
  },
})

after(() => {
  Object.defineProperty(globalThis, 'fetch', { configurable: true, value: originalFetch })
})

const [
  clientMod, accountMod, membersMod, projectsMod, artifactsMod, backlogMod, sprintsMod, reviewsMod,
  trainerMod, panelsMod, workspaceMod,
] = await Promise.all([
  load('api/client.ts'),
  load('api/account.ts'),
  load('api/members.ts'),
  load('api/projects.ts'),
  load('api/artifacts.ts'),
  load('api/backlog.ts'),
  load('api/sprints.ts'),
  load('api/teamReviews.ts'),
  load('api/trainer.ts'),
  load('workspace/panels.ts'),
  load('workspace/workspaceStorage.ts'),
])

beforeEach(() => {
  storage.clear()
  fetchQueue = []
  fetchCalls = []
  clientMod.clearAccessToken()
  clientMod.setUnauthorizedHandler(null)
})

test('client: отправляет Bearer-токен, парсит ErrorResponse и Retry-After, не отправляет Content-Type без body', async () => {
  clientMod.setAccessToken('jwt-token-1')
  assert.equal(storage.get(clientMod.TOKEN_STORAGE_KEY), 'jwt-token-1')

  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/projects/p1/drafts/d1/apply')
    assert.equal(init.method, 'POST')
    assert.equal(init.headers.Authorization, 'Bearer jwt-token-1')
    assert.equal(init.headers['Content-Type'], undefined)
    assert.equal(init.body, undefined)
    return jsonResponse({
      draft_status: 'applied',
      target: { kind: 'artifact', module: 'ikr' },
      artifact_version: 2,
      updated_data: {},
      rationale: null,
    })
  })

  const applied = await clientMod.apiRequest('/projects/p1/drafts/d1/apply', { method: 'POST' })
  assert.equal(applied.draft_status, 'applied')

  mockFetch(() => jsonResponse(
    { error: { code: 'LLM_BUSY', message: 'Модель занята', details: { queue: 3 } } },
    429,
    { 'Retry-After': '7' },
  ))

  await assert.rejects(
    () => clientMod.apiRequest('/projects/p1/dialogs/d1/messages', { method: 'POST', body: { text: 'hi' } }),
    err => {
      assert.ok(err instanceof clientMod.ApiError)
      assert.equal(err.status, 429)
      assert.equal(err.code, 'LLM_BUSY')
      assert.equal(err.message, 'Модель занята')
      assert.deepEqual(err.details, { queue: 3 })
      assert.equal(err.retryAfterSeconds, 7)
      return true
    },
  )
})

test('client: пустой 200 и JSON-скаляр считаются ошибкой протокола, 204 допускается', async () => {
  for (const body of [undefined, null, false, 'текст']) {
    mockFetch(() => jsonResponse(body))
    await assert.rejects(clientMod.apiRequest('/projects'), { code: 'INTERNAL_ERROR', status: 200 })
  }
  mockFetch(() => jsonResponse(undefined, 204))
  assert.equal(await clientMod.apiRequest('/projects/p1/backlog/item', { method: 'DELETE' }), undefined)
})

test('client: таймаут выбрасывает LLM_TIMEOUT, а 401 на /auth/me и /auth/login обрабатываются по-разному', async () => {
  mockFetch((_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => {
      reject(new DOMException('Aborted', 'AbortError'))
    })
  }))

  await assert.rejects(
    () => clientMod.apiRequest('/health', { timeoutMs: 15 }),
    err => err instanceof clientMod.ApiError && err.status === 0 && err.code === 'LLM_TIMEOUT',
  )

  let unauthorizedCalls = []
  clientMod.setUnauthorizedHandler(token => unauthorizedCalls.push(token))
  clientMod.setAccessToken('expired-jwt')

  mockFetch(() => jsonResponse({ error: { code: 'AUTH_INVALID_CREDENTIALS', message: 'Неверный пароль' } }, 401))
  await assert.rejects(
    () => accountMod.accountApi.login({ email: 'u@example.com', password: 'wrong' }),
    err => err instanceof clientMod.ApiError && err.status === 401 && err.code === 'AUTH_INVALID_CREDENTIALS',
  )
  assert.equal(unauthorizedCalls.length, 0)
  assert.equal(clientMod.getAccessToken(), 'expired-jwt')

  mockFetch(() => jsonResponse({ error: { code: 'AUTH_TOKEN_EXPIRED', message: 'Токен истёк' } }, 401))
  await assert.rejects(
    () => accountMod.accountApi.me(),
    err => err instanceof clientMod.ApiError && err.status === 401 && err.code === 'AUTH_TOKEN_EXPIRED',
  )
  assert.deepEqual(unauthorizedCalls, ['expired-jwt'])
  assert.equal(clientMod.getAccessToken(), null)
})

test('account + members: вход, сохранение профиля с новым токеном и управление участниками', async () => {
  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/auth/login')
    assert.equal(init.headers.Authorization, undefined)
    return jsonResponse({
      access_token: 'fresh-jwt',
      token_type: 'bearer',
      user: { id: 'u1', name: 'Анна', email: 'anna@example.com', created_at: '2026-12-12T00:00:00Z' },
    })
  })
  const authRes = await accountMod.accountApi.login({ email: 'anna@example.com', password: 'secret-password' })
  assert.equal(authRes.access_token, 'fresh-jwt')
  assert.equal(accountMod.accountApi.hasToken(), true)
  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/auth/me')
    assert.equal(init.method, 'PATCH')
    assert.deepEqual(JSON.parse(init.body), { name: 'Новое имя', avatar_url: null })
    return jsonResponse({ ...authRes, access_token: 'changed-jwt', user: { ...authRes.user, name: 'Новое имя' } })
  })
  const updated = await accountMod.accountApi.updateProfile({ name: 'Новое имя', avatar_url: null })
  assert.equal(updated.user.name, 'Новое имя')
  assert.equal(clientMod.getAccessToken(), 'changed-jwt')

  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/projects/p1/members')
    assert.equal(init.method, 'POST')
    assert.equal(init.headers.Authorization, 'Bearer changed-jwt')
    return jsonResponse({
      user_id: 'u2',
      name: 'Борис',
      email: 'boris@example.com',
      role: 'member',
      joined_at: '2026-12-12T01:00:00Z',
    }, 201)
  })
  const added = await membersMod.membersApi.addMember('p1', { email: 'boris@example.com' })
  assert.equal(added.user_id, 'u2')
  assert.equal(membersMod.MAX_PROJECT_MEMBERS, 7)
})

test('account: отменённый ответ login и register не меняет JWT', async () => {
  clientMod.setAccessToken('current-session')
  const payload = { email: 'anna@example.com', password: 'secret-password' }

  for (const [action, input] of [['login', payload], ['register', { ...payload, name: 'Анна' }]]) {
    const controller = new AbortController()
    mockFetch((_url, init) => {
      controller.abort()
      assert.equal(init.signal.aborted, true)
      return jsonResponse({ access_token: 'stale-session' })
    })
    await assert.rejects(accountMod.accountApi[action](input, controller.signal), { name: 'AbortError' })
    assert.equal(clientMod.getAccessToken(), 'current-session')
  }
})

test('trainer: ошибка GET истории после подтверждённого POST не повторяет отправку', async () => {
  const calls = []
  mockFetch((url, init) => {
    calls.push(init.method)
    assert.equal(url, '/api/v1/projects/p1/dialogs/d1/messages')
    assert.equal(JSON.parse(init.body).client_message_id, 'cm-stable')
    return jsonResponse({})
  })
  mockFetch((url, init) => {
    calls.push(init.method)
    assert.equal(url, '/api/v1/projects/p1/dialogs/d1')
    return jsonResponse({ error: { code: 'RATE_LIMITED', message: 'Повторите позже' } }, 429)
  })
  await assert.rejects(trainerMod.sendTurnWithRecovery({
    projectId: 'p1',
    dialogId: 'd1',
    isFirst: false,
    payload: { client_message_id: 'cm-stable', content: 'Вопрос', mode: 'general' },
    onAccepted: () => calls.push('accepted'),
    retryDelayMsOverride: 0,
  }), { status: 429, code: 'RATE_LIMITED' })
  assert.deepEqual(calls, ['POST', 'accepted', 'GET'])
  assert.equal(fetchCalls.length, 2)
})

test('projects: PATCH маппит name -> title, опускает undefined/null, getRecommendedStepCopy обрабатывает general и этапы', async () => {
  clientMod.setAccessToken('jwt-proj')
  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/projects/p1')
    assert.equal(init.method, 'PATCH')
    const parsed = JSON.parse(init.body)
    assert.deepEqual(parsed, { title: 'Новое название' })
    assert.equal('name' in parsed, false)
    assert.equal('description' in parsed, false)
    return jsonResponse({
      id: 'p1',
      title: 'Новое название',
      description: '',
      onboarding_completed: false,
      onboarding: { idea_summary: '', needs_idea_help: true, team_info: '', experience_level: '' },
      backlog_version: 0,
      created_at: '2026-12-12T00:00:00Z',
      updated_at: '2026-12-12T00:00:00Z',
    })
  })

  const updated = await projectsMod.projectApi.updateProject('p1', {
    name: 'Новое название',
    description: undefined,
  })
  assert.equal(updated.title, 'Новое название')

  await assert.rejects(
    () => projectsMod.projectApi.completeOnboarding('p1', { team_info: 'x'.repeat(501) }),
    err => err instanceof clientMod.ApiError && err.status === 422 && err.code === 'VALIDATION_ERROR',
  )

  const copyGeneral = projectsMod.getRecommendedStepCopy({
    project_id: 'p1',
    title: 'Проект',
    onboarding_completed: true,
    recommended_step: 'Разобрать идею',
    current_stage: 'general',
    project_status: 'not_started',
    phases: [],
  })
  assert.equal(copyGeneral.toolId, 'trainer')
  assert.equal(copyGeneral.isTrainer, true)
  assert.equal(projectsMod.moduleKeyToToolId('research_plan'), 'research')
  assert.equal(projectsMod.OVERVIEW_STATUS_LABELS.done, 'Готово')
})

test('projects + ProjectOverview: review_trigger формирует серверную причину, приоритет Canvas, нейтральный фолбэк и чистое состояние без needs_review', async () => {
  const { ProjectOverview } = await load('workspace/ProjectOverview.tsx')
  const project = {
    id: 'p-review',
    title: 'Проект',
    description: '',
    onboarding_completed: true,
    onboarding: { idea_summary: 'Идея', needs_idea_help: false, team_info: '', experience_level: '' },
    backlog_version: 0,
    created_at: '2026-12-10T10:00:00Z',
    updated_at: '2026-12-10T10:00:00Z',
  }
  const makeOverview = (designModules, researchModules = [
    { key: 'ikr', title: 'ИКР', status: 'done', needs_review: false, review_trigger: null },
    { key: 'research_plan', title: 'План исследования', status: 'done', needs_review: false, review_trigger: null },
  ]) => ({
    project_id: project.id,
    title: project.title,
    onboarding_completed: true,
    recommended_step: 'Заполнить Lean Canvas',
    current_stage: 'canvas',
    project_status: 'in_progress',
    phases: [
      { key: 'research', title: 'Исследование', done: 2, total: 2, modules: researchModules },
      { key: 'design', title: 'Проектирование', done: 1, total: 3, modules: designModules },
    ],
  })

  // 1. Нет needs_review -> alert === null, спокойное сообщение, нет review-класса и кнопки «Пересмотреть ...».
  const cleanOverview = makeOverview([
    { key: 'smarter', title: 'SMARTER', status: 'done', needs_review: false, review_trigger: null },
    { key: 'canvas', title: 'Lean Canvas', status: 'done', needs_review: false, review_trigger: null },
    { key: 'story_map', title: 'User Story Map', status: 'not_started', needs_review: false, review_trigger: null },
  ])
  assert.equal(projectsMod.getOverviewReviewAlert(cleanOverview), null)
  const cleanHtml = renderToStaticMarkup(createElement(ProjectOverview, {
    project,
    members: [],
    overview: cleanOverview,
    onOpenTeam: () => {},
    onOpen: () => {},
    onSave: async () => {},
  }))
  assert.match(cleanHtml, /Качество заполненных разделов проверяет команда\./)
  assert.doesNotMatch(cleanHtml, /overview-team-strip--review/)
  assert.doesNotMatch(cleanHtml, /Пересмотреть /)

  // 2. smarter и canvas оба требуют пересмотра -> приоритет у canvas + точная причина research_analysis.
  const canvasPriorityOverview = makeOverview([
    { key: 'smarter', title: 'SMARTER', status: 'done', needs_review: true, review_trigger: 'research_analysis' },
    { key: 'canvas', title: 'Lean Canvas', status: 'in_progress', needs_review: true, review_trigger: 'research_analysis' },
    { key: 'story_map', title: 'User Story Map', status: 'not_started', needs_review: false, review_trigger: null },
  ])
  const canvasAlert = projectsMod.getOverviewReviewAlert(canvasPriorityOverview)
  assert.deepEqual(canvasAlert, {
    targetKey: 'canvas',
    targetTitle: 'Lean Canvas',
    triggerKey: 'research_analysis',
    triggerTitle: 'Анализ исследования',
    toolId: 'canvas',
    reason: 'Раздел «Анализ исследования» обновился позже «Lean Canvas» — стоит сверить выводы и блоки Canvas.',
    actionLabel: 'Пересмотреть Lean Canvas',
  })
  const canvasHtml = renderToStaticMarkup(createElement(ProjectOverview, {
    project,
    members: [],
    overview: canvasPriorityOverview,
    onOpenTeam: () => {},
    onOpen: () => {},
    onSave: async () => {},
  }))
  assert.match(canvasHtml, /overview-team-strip--review/)
  assert.match(canvasHtml, /Раздел «Анализ исследования» обновился позже «Lean Canvas» — стоит сверить выводы и блоки Canvas\./)
  assert.equal((canvasHtml.match(/class="overview-secondary overview-review-action"/g) ?? []).length, 1)
  assert.match(canvasHtml, />Пересмотреть Lean Canvas</)

  // 3. canvas с review_trigger: 'research_plan'.
  const planTriggerAlert = projectsMod.getOverviewReviewAlert(makeOverview([
    { key: 'canvas', title: 'Lean Canvas', status: 'in_progress', needs_review: true, review_trigger: 'research_plan' },
  ]))
  assert.equal(
    planTriggerAlert?.reason,
    'Раздел «План исследования» обновился позже «Lean Canvas» — стоит сверить блоки Canvas.',
  )

  // 4. Только story_map с review_trigger: 'canvas'.
  const storyAlert = projectsMod.getOverviewReviewAlert(makeOverview([
    { key: 'smarter', title: 'SMARTER', status: 'done', needs_review: false, review_trigger: null },
    { key: 'canvas', title: 'Lean Canvas', status: 'done', needs_review: false, review_trigger: null },
    { key: 'story_map', title: 'User Story Map', status: 'in_progress', needs_review: true, review_trigger: 'canvas' },
  ]))
  assert.equal(storyAlert?.toolId, 'stories')
  assert.equal(storyAlert?.actionLabel, 'Пересмотреть User Story Map')
  assert.equal(
    storyAlert?.reason,
    'Раздел «Lean Canvas» обновился позже «User Story Map» — проверьте актуальность раздела.',
  )

  // 5. Отсутствующий / null / неизвестный / самоссылающийся триггер -> нейтральный фолбэк.
  for (const badTrigger of [undefined, null, 'unknown_module', 'canvas']) {
    const fallbackAlert = projectsMod.getOverviewReviewAlert(makeOverview([
      { key: 'canvas', title: 'Lean Canvas', status: 'done', needs_review: true, review_trigger: badTrigger },
    ]))
    assert.equal(
      fallbackAlert?.reason,
      'Обновился один из предыдущих этапов — проверьте актуальность раздела.',
    )
    assert.equal(fallbackAlert?.actionLabel, 'Пересмотреть Lean Canvas')
  }
})

test('artifacts: version 0 с {} нормализуется без PUT, SMARTER шлёт time_bound, ResearchPlan round-trip', async () => {
  clientMod.setAccessToken('jwt-art')

  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/projects/p1/artifacts/canvas')
    assert.equal(init.method, 'GET')
    return jsonResponse({ id: null, module_type: 'canvas', status: 'not_started', version: 0, data: {} })
  })
  const emptyCanvas = await artifactsMod.canvasApi.get('p1')
  assert.equal(emptyCanvas.version, 0)
  assert.deepEqual(emptyCanvas.data, artifactsMod.createEmptyCanvas())
  assert.equal(fetchCalls.length, 1)

  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/projects/p1/artifacts/smarter')
    assert.equal(init.method, 'PUT')
    const sent = JSON.parse(init.body)
    assert.equal(sent.expected_version, 1)
    assert.equal(sent.data.time_bound, 'К 19 декабря')
    assert.equal('timeBound' in sent.data, false)
    return jsonResponse({
      id: 'a-smarter',
      module_type: 'smarter',
      status: 'in_progress',
      version: 2,
      data: sent.data,
    })
  })
  const savedSmarter = await artifactsMod.smarterApi.save('p1', {
    expected_version: 1,
    data: {
      specific: 'MVP',
      measurable: '80%',
      achievable: 'Команда',
      relevant: 'Студенты',
      time_bound: 'К 19 декабря',
      evaluate: '5 тестов',
      reevaluate: 'Раз в неделю',
      final_statement: null,
    },
  })
  assert.equal(savedSmarter.version, 2)
  assert.equal(savedSmarter.data.time_bound, 'К 19 декабря')

  const planView = {
    goals: [{ id: 'g1', text: 'Проверить спрос' }],
    questions: [{ id: 'q1', text: 'Сколько подписок?' }],
    hypotheses: [{ id: 'h1', text: '50% студентов', method: 'Опрос', criterion: '>= 50%', status: 'unverified' }],
    audience: 'Студенты 18-23',
    methods: ['Опрос'],
    tasks: [{ id: 't1', text: 'Провести опрос', deadline: '2026-12-15', owner: 'Анна', method: 'Опрос', status: 'plan' }],
    outcomes: 'Отчёт',
    expanded: null,
  }
  const planDoc = artifactsMod.researchDocument(planView)
  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/projects/p1/artifacts/research_plan')
    assert.equal(init.method, 'PUT')
    return jsonResponse({ id: 'a-rp', module_type: 'research_plan', status: 'done', version: 1, data: JSON.parse(init.body).data })
  })
  const savedPlan = await artifactsMod.researchApi.save('p1', { expected_version: 0, data: planDoc })
  const backToView = artifactsMod.researchView(savedPlan.data)
  assert.equal(backToView.goals[0].text, 'Проверить спрос')
  assert.equal(backToView.hypotheses[0].criterion, '>= 50%')
  assert.equal(artifactsMod.CANVAS_BLOCK_META.length, 9)
})

test('backlog + sprints + teamReviews: REST-методы, listDetails через Promise.all и доменные хелперы', async () => {
  clientMod.setAccessToken('jwt-work')

  const item1 = {
    id: 'b1',
    project_id: 'p1',
    title: 'Парсер выписки',
    item_type: 'task',
    priority: 'high',
    status: 'todo',
    epic: 'Ядро',
    assignee_user_id: null,
    executor: 'agent',
    executor_reason: 'Чёткая спецификация',
    estimate_hours: 4,
    story_points: 5,
    acceptance_criteria: ['Точность >= 90%'],
    position: 0,
    version: 1,
    created_at: '2026-12-12T00:00:00Z',
    updated_at: '2026-12-12T00:00:00Z',
  }

  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/projects/p1/backlog/b1/agent-brief')
    assert.equal(init.method, 'POST')
    return jsonResponse({
      item_id: 'b1',
      executor: 'agent',
      title: 'Парсер выписки',
      brief_markdown: '# Парсер выписки',
      acceptance_criteria: ['Точность >= 90%'],
      context_summary: 'Готово',
    })
  })
  const brief = await backlogMod.backlogApi.agentBrief('p1', 'b1')
  assert.equal(brief.item_id, 'b1')

  const previewBrief = backlogMod.buildAgentBrief(item1, [])
  assert.ok(previewBrief.brief_markdown.includes('# Парсер выписки'))

  const sprintSummary = {
    id: 's1',
    project_id: 'p1',
    number: 1,
    title: 'Спринт 1',
    status: 'draft',
    goal: 'MVP',
    start_date: '2026-12-12',
    end_date: '2026-12-19',
    team_availability: { members: [{ user_id: 'u1', hours: 10 }], reserve_hours: 2, notes: '' },
    capacity_unit: 'hours',
    capacity_limit: 8,
    implementation_plan: [],
    definition_of_done: 'Тесты пройдены',
    version: 1,
    capacity_summary: sprintsMod.computeSprintCapacity({
      capacity_unit: 'hours',
      capacity_limit: null,
      team_availability: { members: [{ user_id: 'u1', hours: 10 }], reserve_hours: 2, notes: '' },
      items: [item1],
    }),
    created_at: '2026-12-12T00:00:00Z',
    updated_at: '2026-12-12T00:00:00Z',
  }

  mockFetch(url => {
    assert.equal(url, '/api/v1/projects/p1/sprints')
    return jsonResponse([sprintSummary])
  })
  mockFetch(url => {
    assert.equal(url, '/api/v1/projects/p1/sprints/s1')
    return jsonResponse({ ...sprintSummary, items: [item1] })
  })
  const details = await sprintsMod.sprintsApi.listDetails('p1')
  assert.equal(details.length, 1)
  assert.equal(details[0].items[0].id, 'b1')
  assert.equal(sprintsMod.canStartSprint(details[0], details), true)

  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/projects/p1/team-reviews')
    assert.equal(init.method, 'POST')
    return jsonResponse({
      id: 'r1',
      project_id: 'p1',
      sprint_id: 's1',
      kind: 'retro',
      review_date: '2026-12-12',
      author_user_id: 'u1',
      version: 1,
      summary: 'Итоги',
      items: reviewsMod.emptyReviewItems(),
      created_at: '2026-12-12T00:00:00Z',
      updated_at: '2026-12-12T00:00:00Z',
    }, 201)
  })
  const createdReview = await reviewsMod.teamReviewsApi.create('p1', { kind: 'retro', sprint_id: 's1' })
  assert.equal(createdReview.id, 'r1')
})

test('trainer: sendTurnWithRecovery обрабатывает first-message, 409 polling, 429 Retry-After, applyDraft и 409 DRAFT_STALE', async () => {
  clientMod.setAccessToken('jwt-trainer')
  const userMsg = {
    id: 'um1',
    client_message_id: 'cm-1',
    author_user_id: 'u1',
    author_name: 'Анна',
    content: 'Помоги с ИКР',
    mode: 'ikr',
    active_field: null,
    target_id: null,
    material_ids: ['M01'],
    created_at: '2026-12-12T00:00:00Z',
  }
  const assistantMsg = {
    id: 'am1',
    turn_id: 't1',
    reply_to_id: 'um1',
    reply: 'Готов черновик ИКР',
    questions: ['Какое ручное действие исчезает?'],
    quick_replies: ['Уточни уровень 2'],
    cited_source_ids: ['M01'],
    evidence_quotes: [{ source_id: 'M01', quote: 'Цитата' }],
    agent_steps: [{ type: 'tool_call', seq: 1, label_ru: 'Чтение материалов', tool_name: 'get_materials', status: 'ok' }],
    draft: {
      id: 'dr1',
      status: 'pending',
      artifact_type: 'ikr',
      target_kind: 'artifact',
      target_id: null,
      scope: 'field',
      target_field: 'level_1_self_service',
      target_label: 'Уровень 1',
      summary: 'Черновик',
      patch: { level_1_self_service: 'Сервис сам находит подписки' },
      base_revisions: { ikr: 0 },
      cited_source_ids: ['M01'],
    },
    created_at: '2026-12-12T00:00:02Z',
  }

  // 1) 429 LLM_BUSY -> retry with same client_message_id -> 409 GENERATION_IN_PROGRESS -> poll running -> poll succeeded
  const statuses = []
  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/projects/p1/dialogs/d1/messages')
    assert.equal(JSON.parse(init.body).client_message_id, 'cm-1')
    return jsonResponse({ error: { code: 'LLM_BUSY', message: 'Модель занята' } }, 429, { 'Retry-After': '1' })
  })
  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/projects/p1/dialogs/d1/messages')
    assert.equal(JSON.parse(init.body).client_message_id, 'cm-1')
    return jsonResponse({ error: { code: 'GENERATION_IN_PROGRESS', message: 'Ответ ещё формируется' } }, 409)
  })
  mockFetch(url => {
    assert.equal(url, '/api/v1/projects/p1/dialogs/d1')
    return jsonResponse({
      id: 'd1',
      title: 'ИКР',
      module_type: 'ikr',
      turns: [{ user_message: userMsg, assistant_message: null, run_status: 'running' }],
    })
  })
  mockFetch(url => {
    assert.equal(url, '/api/v1/projects/p1/dialogs/d1')
    return jsonResponse({
      id: 'd1',
      title: 'ИКР',
      module_type: 'ikr',
      turns: [{ user_message: userMsg, assistant_message: assistantMsg, run_status: 'succeeded' }],
    })
  })

  const settled = await trainerMod.sendTurnWithRecovery({
    projectId: 'p1',
    dialogId: 'd1',
    isFirst: false,
    payload: { client_message_id: 'cm-1', content: 'Помоги с ИКР', mode: 'ikr', material_ids: ['M01'] },
    onStatus: msg => statuses.push(msg),
    retryDelayMsOverride: 5,
    pollIntervalMs: 5,
  })
  assert.equal(settled.turns[0].run_status, 'succeeded')
  assert.equal(statuses.length, 2)

  const view = trainerMod.dialogDetailToView(settled)
  assert.equal(view.scope, 'ikr')
  assert.equal(view.messages.length, 2)
  assert.equal(view.messages[0].author_name, 'Анна')
  assert.equal(view.messages[1].draft.id, 'dr1')
  assert.equal(view.messages[1].run_status, 'succeeded')

  // 2) first-message 200 -> getDialog
  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/projects/p1/dialogs/first-message')
    assert.equal(JSON.parse(init.body).dialog_id, '00000000-0000-4000-8000-000000000001')
    return jsonResponse({ user_message: userMsg, assistant_message: assistantMsg })
  })
  mockFetch(url => {
    assert.equal(url, '/api/v1/projects/p1/dialogs/00000000-0000-4000-8000-000000000001')
    return jsonResponse({
      id: '00000000-0000-4000-8000-000000000001',
      title: 'Старт',
      module_type: 'ikr',
      turns: [{ user_message: userMsg, assistant_message: assistantMsg, run_status: 'succeeded' }],
    })
  })
  const firstResult = await trainerMod.sendTurnWithRecovery({
    projectId: 'p1',
    dialogId: '00000000-0000-4000-8000-000000000001',
    isFirst: true,
    payload: {
      dialog_id: '00000000-0000-4000-8000-000000000001',
      client_message_id: 'cm-first',
      content: 'Старт',
      mode: 'ikr',
      module_type: 'ikr',
    },
  })
  assert.equal(firstResult.id, '00000000-0000-4000-8000-000000000001')

  // 3) applyDraft with rationale and 409 DRAFT_STALE
  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/projects/p1/drafts/dr1/apply')
    assert.deepEqual(JSON.parse(init.body), { rationale: 'Принято командой' })
    return jsonResponse({
      draft_status: 'applied',
      target: { kind: 'artifact', module: 'ikr' },
      artifact_version: 2,
      updated_data: {},
      rationale: 'Принято командой',
    })
  })
  const applied = await trainerMod.trainerApi.applyDraft('p1', 'dr1', '  Принято командой  ')
  assert.equal(applied.rationale, 'Принято командой')

  mockFetch(() => jsonResponse({ error: { code: 'DRAFT_STALE', message: 'Артефакт обновился' } }, 409))
  await assert.rejects(
    () => trainerMod.trainerApi.applyDraft('p1', 'dr1'),
    err => err instanceof clientMod.ApiError && err.status === 409 && err.code === 'DRAFT_STALE',
  )
})

test('workspaceStorage + panels: revision 0 -> initialLayout, раздельные visited и theorySeen, инварианты workspaceDocument', async () => {
  const emptySaved = {
    project_id: 'p1',
    schema_version: 1,
    revision: 0,
    state: {
      panels: [],
      active_panel_id: null,
      maximized_panel_id: null,
      sidebar_collapsed: false,
      active_dialog_id: null,
      theory_positions: {},
      trainer_seen_tools: ['ikr'],
    },
    updated_at: null,
  }

  const restored = workspaceMod.restoreWorkspace(emptySaved, ['research_plan'])
  assert.equal(restored.revision, 0)
  assert.deepEqual(restored.layout.panels, panelsMod.initialLayout.panels)
  assert.deepEqual(restored.layout.visited, ['ikr'])
  assert.deepEqual(restored.layout.theorySeen, ['research'])

  // Теория открывается явно, а посещение редактора не меняет отметку о теории.
  const afterIkr = panelsMod.updateLayout(restored.layout, { type: 'open', tool: 'ikr' })
  assert.equal(afterIkr.panels.length, 1)
  assert.deepEqual(afterIkr.panels[0].tabs, ['trainer', 'ikr'])
  assert.deepEqual(afterIkr.theorySeen, ['research'])
  const withTheory = panelsMod.updateLayout(afterIkr, { type: 'open', tool: 'theory-ikr', section: 'ikr' })
  assert.deepEqual(withTheory.theorySeen, ['research', 'ikr'])

  const afterResearch = panelsMod.updateLayout(withTheory, { type: 'open', tool: 'research' })
  assert.equal(afterResearch.panels.length, 2)
  assert.equal(afterResearch.panels[1].tabs.includes('trainer'), true)
  assert.equal(afterResearch.panels.some(p => p.tabs.includes('theory-research')), false)
  assert.deepEqual(afterResearch.visited, ['ikr', 'research'])
  const allStages = panelsMod.stageIds.reduce(
    (layout, tool) => panelsMod.updateLayout(layout, { type: 'open', tool }), afterResearch,
  )
  assert.equal(panelsMod.tabCount(allStages), 9)
  const researchAgain = panelsMod.updateLayout(allStages, { type: 'open', tool: 'research', panel: 'right' })
  assert.equal(researchAgain.panels.find(panel => panel.id === researchAgain.focused).active, 'research')

  const doc = workspaceMod.workspaceDocument(
    {
      layout: afterResearch,
      split: 62,
      collapsed: false,
      projectExpanded: true,
      historyOpen: false,
      activeDialogs: {},
    },
    'd1',
    ['smarter'],
  )
  assert.equal(doc.active_dialog_id, 'd1')
  assert.deepEqual(doc.trainer_seen_tools, ['smarter', 'ikr', 'research_plan'])
  assert.equal(doc.panels.reduce((sum, p) => sum + p.tabs.length, 0) <= 10, true)

  clientMod.setAccessToken('jwt-ws')
  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/users/me/preferences')
    assert.equal(init.method, 'PUT')
    assert.deepEqual(JSON.parse(init.body), { theory_seen_tools: ['ikr', 'research_plan'] })
    return jsonResponse({ theory_seen_tools: ['ikr', 'research_plan'], updated_at: '2026-12-12T00:00:00Z' })
  })
  const prefs = await workspaceMod.saveUserPreferences(['ikr', 'research'])
  assert.deepEqual(prefs.theory_seen_tools, ['ikr', 'research_plan'])

  // Проверка отсутствия обращений к localStorage в workspaceStorage
  assert.equal(storage.size, 1) // Только JWT-токен в localStorage!
})

test('edge-cases: NETWORK_ERROR, HTTP-date Retry-After, 409 DIALOG_ALREADY_EXISTS и restoreWorkspace с revision > 0', async () => {
  mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
  await assert.rejects(
    () => clientMod.apiRequest('/health'),
    err => err instanceof clientMod.ApiError && err.status === 0 && err.code === 'NETWORK_ERROR',
  )

  const futureDate = new Date(Date.now() + 10_000).toUTCString()
  assert.ok((clientMod.parseRetryAfter(futureDate) ?? 0) >= 1)
  assert.equal(clientMod.parseRetryAfter('0'), null)

  clientMod.setAccessToken('jwt-edge')
  mockFetch(() => jsonResponse({ error: { code: 'DIALOG_ALREADY_EXISTS', message: 'Уже существует' } }, 409))
  mockFetch(url => {
    assert.equal(url, '/api/v1/projects/p1/dialogs/00000000-0000-4000-8000-000000000002')
    return jsonResponse({
      id: '00000000-0000-4000-8000-000000000002',
      title: 'Существующий',
      module_type: 'smarter',
      turns: [{
        user_message: {
          id: 'u1',
          client_message_id: 'cm-dup',
          author_user_id: 'user-1',
          author_name: null,
          content: 'Привет',
          mode: 'smarter',
          active_field: null,
          target_id: null,
          material_ids: [],
          created_at: '2026-12-12T00:00:00Z',
        },
        assistant_message: {
          id: 'a1',
          turn_id: 't1',
          reply_to_id: 'u1',
          reply: 'Ответ',
          questions: [],
          quick_replies: [],
          cited_source_ids: [],
          evidence_quotes: [],
          agent_steps: [],
          draft: null,
          created_at: '2026-12-12T00:00:01Z',
        },
        run_status: 'succeeded',
      }],
    })
  })
  const dupResult = await trainerMod.sendTurnWithRecovery({
    projectId: 'p1',
    dialogId: '00000000-0000-4000-8000-000000000002',
    isFirst: true,
    payload: {
      dialog_id: '00000000-0000-4000-8000-000000000002',
      client_message_id: 'cm-dup',
      content: 'Привет',
      mode: 'smarter',
    },
    pollIntervalMs: 5,
  })
  assert.equal(dupResult.turns[0].assistant_message.reply, 'Ответ')

  const restoredNonZero = workspaceMod.restoreWorkspace({
    project_id: 'p1',
    schema_version: 1,
    revision: 4,
    state: {
      panels: [
        { id: 'left', width_ratio: 0.4, active_tab_id: 'smarter', tabs: [{ id: 'smarter', kind: 'tool', module_key: 'smarter' }] },
        { id: 'right', width_ratio: 0.6, active_tab_id: 'trainer', tabs: [{ id: 'trainer', kind: 'trainer', module_key: null }] },
      ],
      active_panel_id: 'right',
      maximized_panel_id: 'right',
      sidebar_collapsed: true,
      active_dialog_id: 'd-42',
      theory_positions: { 'theory-smarter': { section_id: 'smarter', scroll_y: 240 } },
      trainer_seen_tools: ['smarter'],
    },
    updated_at: '2026-12-12T00:00:00Z',
  }, ['smarter'], 'smarter')
  assert.equal(restoredNonZero.revision, 4)
  assert.equal(restoredNonZero.split, 40)
  assert.equal(restoredNonZero.collapsed, true)
  assert.equal(restoredNonZero.layout.maximized, 'right')
  assert.equal(restoredNonZero.layout.theoryScroll['theory-smarter'], 240)
  assert.equal(restoredNonZero.activeDialogs.smarter, 'd-42')
  assert.equal(restoredNonZero.activeDialogs.general, undefined)

  // Ratchet: DIALOG_ALREADY_EXISTS когда новый client_message_id ещё не попал в диалог -> досылает POST /messages
  mockFetch(() => jsonResponse({ error: { code: 'DIALOG_ALREADY_EXISTS', message: 'Уже существует' } }, 409))
  mockFetch(url => {
    assert.equal(url, '/api/v1/projects/p1/dialogs/00000000-0000-4000-8000-000000000003')
    return jsonResponse({
      id: '00000000-0000-4000-8000-000000000003',
      title: 'Первый',
      module_type: 'ikr',
      turns: [{
        user_message: {
          id: 'u-old',
          client_message_id: 'cm-old',
          author_user_id: 'user-1',
          author_name: null,
          content: 'Старый текст',
          mode: 'ikr',
          active_field: null,
          target_id: null,
          material_ids: [],
          created_at: '2026-12-12T00:00:00Z',
        },
        assistant_message: {
          id: 'a-old',
          turn_id: 't-old',
          reply_to_id: 'u-old',
          reply: 'Старый ответ',
          questions: [],
          quick_replies: [],
          cited_source_ids: [],
          evidence_quotes: [],
          agent_steps: [],
          draft: null,
          created_at: '2026-12-12T00:00:01Z',
        },
        run_status: 'succeeded',
      }],
    })
  })
  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/projects/p1/dialogs/00000000-0000-4000-8000-000000000003/messages')
    assert.equal(init.method, 'POST')
    assert.equal(JSON.parse(init.body).client_message_id, 'cm-new')
    return jsonResponse({ user_message: { id: 'u-new' }, assistant_message: { id: 'a-new', reply: 'Новый ответ' } })
  })
  mockFetch(url => {
    assert.equal(url, '/api/v1/projects/p1/dialogs/00000000-0000-4000-8000-000000000003')
    return jsonResponse({
      id: '00000000-0000-4000-8000-000000000003',
      title: 'Первый',
      module_type: 'ikr',
      turns: [{
        user_message: {
          id: 'u-new',
          client_message_id: 'cm-new',
          author_user_id: 'user-1',
          author_name: null,
          content: 'Отредактированный вопрос',
          mode: 'ikr',
          active_field: null,
          target_id: null,
          material_ids: [],
          created_at: '2026-12-12T00:00:02Z',
        },
        assistant_message: {
          id: 'a-new',
          turn_id: 't-new',
          reply_to_id: 'u-new',
          reply: 'Новый ответ',
          questions: [],
          quick_replies: [],
          cited_source_ids: [],
          evidence_quotes: [],
          agent_steps: [],
          draft: null,
          created_at: '2026-12-12T00:00:03Z',
        },
        run_status: 'succeeded',
      }],
    })
  })
  const recoveredFollowup = await trainerMod.sendTurnWithRecovery({
    projectId: 'p1',
    dialogId: '00000000-0000-4000-8000-000000000003',
    isFirst: true,
    payload: {
      dialog_id: '00000000-0000-4000-8000-000000000003',
      client_message_id: 'cm-new',
      content: 'Отредактированный вопрос',
      mode: 'ikr',
    },
    pollIntervalMs: 5,
  })
  assert.equal(recoveredFollowup.turns.at(-1)?.assistant_message?.reply, 'Новый ответ')

  const retryPayload = {
    dialog_id: '00000000-0000-4000-8000-000000000003',
    client_message_id: 'cm-new',
    content: 'Отредактированный вопрос',
    mode: 'ikr',
  }
  const [lastTurn] = recoveredFollowup.turns
  mockFetch(() => jsonResponse({ error: { code: 'DIALOG_ALREADY_EXISTS', message: 'Уже существует' } }, 409))
  mockFetch(() => jsonResponse({
    ...recoveredFollowup,
    turns: [{ ...lastTurn, assistant_message: null, run_status: 'failed' }],
  }))
  mockFetch((url, init) => {
    assert.match(url, /\/messages$/)
    assert.equal(JSON.parse(init.body).client_message_id, retryPayload.client_message_id)
    return jsonResponse(lastTurn)
  })
  mockFetch(() => jsonResponse(recoveredFollowup))
  const retried = await trainerMod.sendTurnWithRecovery({
    projectId: 'p1', dialogId: retryPayload.dialog_id, isFirst: true, payload: retryPayload,
  })
  assert.equal(retried.turns.length, 1)
  assert.equal(retried.turns[0].run_status, 'succeeded')
})

test('SSR рендер компонентов и pure-хелперы (ProjectOverview, ProjectSwitcher, AccountMenu, Canvas, StoryMap, ResearchMaterials, Sprints)', async () => {
  const [
    { Canvas },
    { StoryMap },
    { materialPayload, ResearchAnalysisView },
    { ProjectOverview },
    { ProjectSwitcher },
    { AccountMenu },
  ] = await Promise.all([
    load('workspace/Canvas.tsx'),
    load('workspace/StoryMap.tsx'),
    load('workspace/ResearchMaterials.tsx'),
    load('workspace/ProjectOverview.tsx'),
    load('workspace/ProjectSwitcher.tsx'),
    load('AccountMenu.tsx'),
  ])

  for (const Component of [Canvas, StoryMap]) {
    assert.ok(renderToStaticMarkup(createElement(Component, { value: {}, onChange: () => {} })).length > 0)
  }

  const originalMaterial = {
    id: 'm1',
    project_id: 'p1',
    code: 'R01',
    title: 'Интервью',
    kind: 'interview',
    status: 'conducted',
    conducted_at: '2026-12-10T08:15:00Z',
    plan_action_ref: null,
    created_by: 'u1',
    content: 'Текст',
    created_at: '2026-12-10T08:15:00Z',
  }
  const patch = materialPayload({
    ...originalMaterial,
    title: 'Новое название',
    conducted_at: '2026-12-10',
    plan_action_ref: '',
  }, originalMaterial)
  assert.deepEqual(patch, { title: 'Новое название' })

  const analysisHtml = renderToStaticMarkup(createElement(ResearchAnalysisView, {
    materials: [originalMaterial],
    planHypotheses: [],
    onChange: () => {},
    analysis: {
      summary: '',
      findings: [{ id: 'a', text: 'Наблюдение', cited_source_ids: [originalMaterial.code, 'R02'] }],
      hypothesis_verdicts: [],
      next_actions: [],
    },
  }))
  assert.match(analysisHtml, /источник не найден/)
  assert.match(analysisHtml, /R02/)

  assert.throws(() => sprintsMod.computeSprintCapacity({
    capacity_unit: 'sp',
    capacity_limit: null,
    team_availability: { members: [], reserve_hours: 0, notes: '' },
    items: [],
  }), { code: 'VALIDATION_ERROR' })

  const project = {
    id: 'p-ssr',
    title: 'Туту',
    description: 'Тест',
    onboarding_completed: true,
    onboarding: { idea_summary: 'Идея', needs_idea_help: false, team_info: '', experience_level: '' },
    backlog_version: 0,
    created_at: '2026-12-10T10:00:00Z',
    updated_at: '2026-12-10T10:00:00Z',
  }
  const overview = {
    project_id: project.id,
    title: project.title,
    onboarding_completed: true,
    recommended_step: 'Составить план исследования',
    current_stage: 'research_plan',
    project_status: 'in_progress',
    phases: [
      {
        key: 'discovery',
        title: 'Исследование и проблема',
        done: 1,
        total: 2,
        modules: [
          { key: 'ikr', title: 'ИКР', status: 'done', needs_review: false },
          { key: 'research_plan', title: 'План исследования', status: 'in_progress', needs_review: true },
        ],
      },
    ],
  }
  const overviewHtml = renderToStaticMarkup(createElement(ProjectOverview, {
    project,
    members: [],
    overview,
    onOpenTeam: () => {},
    onOpen: () => {},
    onSave: async () => {},
  }))
  assert.match(overviewHtml, /1 из 2/)
  assert.match(overviewHtml, /Нужно пересмотреть/)
  assert.match(overviewHtml, /Готово/)
  assert.match(overviewHtml, /Составить план исследования/)
  assert.match(overviewHtml, /Для командной работы рекомендуется 5–7 участников\. Сейчас в проекте 0\./)

  const switcherExpanded = renderToStaticMarkup(createElement(ProjectSwitcher, {
    currentProject: project,
    collapsed: false,
    onLoadProjects: async () => [project],
    onSelectProject: () => {},
    onCreateProject: () => {},
    onOpenProjects: () => {},
  }))
  assert.match(switcherExpanded, /Туту/)
  assert.match(switcherExpanded, /aria-controls="workspace-project-switcher"/)

  const switcherCollapsed = renderToStaticMarkup(createElement(ProjectSwitcher, {
    currentProject: project,
    collapsed: true,
    onLoadProjects: async () => [project],
    onSelectProject: () => {},
    onCreateProject: () => {},
    onOpenProjects: () => {},
  }))
  assert.match(switcherCollapsed, /aria-label="Проект: Туту"/)

  const profileInitial = { id: 'u1', name: 'Денис', email: 'denis@example.test', created_at: '2026-12-10T10:00:00Z', avatar_url: null }
  const menuInitialHtml = renderToStaticMarkup(createElement(AccountMenu, { profile: profileInitial, onLogout: () => {} }))
  assert.match(menuInitialHtml, /Денис/)
  assert.doesNotMatch(menuInitialHtml, /<img /)

  const menuAvatarHtml = renderToStaticMarkup(createElement(AccountMenu, {
    profile: { ...profileInitial, avatar_url: 'data:image/png;base64,iVBORw0KGgo=' },
  }))
  assert.match(menuAvatarHtml, /<img src="data:image\/png;base64,/)
})

test('trainer: поля всех артефактов и выбранная встреча меняют payload и ключ повтора', async () => {
  const { trainerTurnPayload } = await load('workspace/hooks/useWorkspaceTrainer.ts')
  const selectedFields = {
    ikr: ['level_1_self_service', 'level_2_no_system', 'level_3_no_need', 'funnel_levels'],
    research_plan: ['goals', 'research_questions', 'hypotheses', 'target_audience', 'methods', 'action_plan', 'expected_results'],
    research_analysis: ['summary', 'findings', 'hypothesis_verdicts', 'next_actions'],
    smarter: ['specific', 'measurable', 'time_bound'],
    canvas: ['problem', 'solution', 'key_metrics', 'uvp', 'unfair_advantage', 'channels', 'customer_segments', 'cost_structure', 'revenue_streams'],
    story_map: ['roles'],
  }
  const targets = { sprint: 's1', team_review: 'review1' }
  for (const [mode, fields] of Object.entries(selectedFields)) {
    const keys = new Set()
    for (const field of [...fields, null]) {
      const { payload, key } = trainerTurnPayload('dialog1', 'Уточни формулировку', mode, field, targets, ['R01'])
      assert.deepEqual(payload, {
        content: 'Уточни формулировку', mode, active_field: field, target_id: null, material_ids: ['R01'],
      })
      assert.equal(JSON.parse(key)[3], field)
      keys.add(key)
    }
    assert.equal(keys.size, fields.length + 1)
  }
  const existing = trainerTurnPayload('dialog1', 'Подведи итоги', 'team_review', null, targets, [])
  const created = trainerTurnPayload('dialog1', 'Подведи итоги', 'team_review', null, { ...targets, team_review: null }, [])
  assert.equal(existing.payload.target_id, 'review1')
  assert.equal(created.payload.target_id, null)
  assert.notEqual(existing.key, created.key)
  const retry = trainerTurnPayload('dialog1', 'Анализ', 'research_analysis', null, targets, ['M02'], ['M01'], true)
  assert.deepEqual(retry.payload.material_ids, ['M01'])
  const retryWithoutSources = trainerTurnPayload('dialog1', 'Анализ', 'research_analysis', null, targets, ['M02'], [], true)
  assert.deepEqual(retryWithoutSources.payload.material_ids, [])
})

test('trainer: быстрый ответ переносит актуальные источники того же режима', async () => {
  const { quickReplySourceIds } = await load('workspace/Trainer.tsx')
  const { trainerTurnPayload } = await load('workspace/hooks/useWorkspaceTrainer.ts')
  const messages = [
    { role: 'trainer', mode: 'research_analysis', cited_source_ids: ['R99'] },
    { role: 'user', mode: 'research_analysis', material_ids: ['R01', 'R03'] },
    {
      role: 'trainer', mode: 'research_analysis', cited_source_ids: ['R01'],
      agent_steps: [{ source_codes: ['R02', 'R03', 'R01'] }],
    },
  ]
  const materials = [
    { code: 'R01', status: 'conducted' },
    { code: 'R02', status: 'conducted' },
    { code: 'R03', status: 'planned' },
  ]
  const inherited = quickReplySourceIds(messages, 2, 'research_analysis', materials)
  assert.deepEqual(inherited, ['R01', 'R02'])
  assert.equal(quickReplySourceIds(messages, 0, 'research_analysis', materials), undefined)
  assert.equal(quickReplySourceIds(messages, 2, 'research_plan', materials), undefined)
  const prepare = ids => trainerTurnPayload('dialog1', 'Подготовить черновик анализа', 'research_analysis',
    'findings', { sprint: null, team_review: null }, ids, inherited)
  const automatic = prepare([])
  const manual = prepare(['R04'])
  assert.deepEqual(automatic.payload.material_ids, ['R01', 'R02'])
  assert.deepEqual(manual.payload.material_ids, ['R04'])
  assert.notEqual(automatic.key, manual.key)
})

test('trainer: показывает предупреждения, резерв спринта, цель встречи и статус материалов', async () => {
  const { Trainer } = await load('workspace/Trainer.tsx')
  const kinds = ['backlog', 'sprint', 'team_review']
  const patches = [
    {
      operation: 'upsert_items', items: [{ title: 'Проверить выписки' }],
      duplicate_warnings: [{ title: 'Проверить выписки', existing_item_id: 'b1', message: 'В бэклоге уже есть похожая задача.' }],
    },
    {
      sprint_title: 'Спринт №1', capacity_unit: 'hours', capacity_limit: null,
      team_availability: { members: [], reserve_hours: 0 },
    },
    { kind: 'retro', review_date: '2026-12-12' },
  ]
  const messages = kinds.map((kind, index) => ({
    id: 'm' + index, role: 'trainer', mode: kind, text: 'Обсудим предложение.',
    draft: {
      id: 'draft' + index, status: 'pending', target_kind: kind, artifact_type: kind,
      target_id: [null, 's1', 'review1'][index], summary: 'Черновик', patch: patches[index],
    },
  }))
  const props = {
    dialog: { id: 'dialog', messages },
    draft: '', materialIds: [], materials: [
      { id: 'material1', code: 'R01', title: 'Проведённое интервью', status: 'conducted' },
      { id: 'material2', code: 'R02', title: 'Будущий опрос', status: 'planned' },
    ],
    reviews: [{ id: 'review1', kind: 'retro', review_date: '2026-12-11' }],
    draftErrors: {}, draftOperations: new Map(), busy: false,
  }
  const html = renderToStaticMarkup(createElement(Trainer, {
    ...props, mode: 'research_analysis', activeField: 'summary',
  }))
  assert.match(html, /В бэклоге уже есть похожая задача\.[\s\S]*Применить/)
  assert.match(html, /По доступности текущего спринта/)
  assert.doesNotMatch(html, /Ёмкость: 0 ч/)
  assert.match(html, /Изменение встречи · .* · 2026-12-11/)
  assert.match(html, /Анализ исследований · Итог/)
  assert.match(html, /aria-label="Сбросить выбранное поле"/)
  assert.match(html, /<option(?=[^>]*value="R02")(?=[^>]*disabled)[^>]*>R02 · Будущий опрос \(запланирован\)/)
  const planHtml = renderToStaticMarkup(createElement(Trainer, { ...props, mode: 'research_plan' }))
  assert.match(planHtml, /<option value="R02">R02 · Будущий опрос \(запланирован\)/)
  const savedLink = renderToStaticMarkup(createElement(Trainer, {
    ...props, mode: 'research_analysis', materialIds: ['R02'],
  }))
  assert.match(savedLink, /R02 · Будущий опрос/)
})

test('trainer: предлагает повтор и ручной вывод после анализа без черновика', async () => {
  const { Trainer, failedAnalysisRequest } = await load('workspace/Trainer.tsx')
  const request = { id: 'u1', role: 'user', mode: 'research_analysis', text: 'Проанализируй M01', material_ids: ['M01'] }
  const answer = { id: 'a1', role: 'trainer', mode: 'research_analysis', text: 'Попробуем ещё раз позже.', draft: null }
  assert.equal(failedAnalysisRequest([request, answer], 1), request)
  assert.equal(failedAnalysisRequest([request, { ...answer, draft: { id: 'd1' } }], 1), undefined)
  assert.equal(failedAnalysisRequest([{ ...request, text: 'Что такое анализ?' }, answer], 1), undefined)
  const html = renderToStaticMarkup(createElement(Trainer, {
    dialog: { id: 'd1', title: 'Анализ M01', messages: [request, answer] },
    draft: '', materialIds: [], materials: [], draftErrors: {}, draftOperations: new Map(),
    busy: false, mode: 'research_analysis',
  }))
  assert.match(html, /Диалог: Анализ M01/)
  assert.match(html, /Повторить/)
  assert.match(html, /Ввести вывод вручную/)
})

test('trainer: в research_analysis всегда показывает повтор и ручной ввод под последним ответом без draft', async () => {
  const { Trainer, latestResearchAnalysisFallback } = await load('workspace/Trainer.tsx')
  const { trainerTurnPayload } = await load('workspace/hooks/useWorkspaceTrainer.ts')
  const request1 = { id: 'u1', role: 'user', mode: 'research_analysis', text: 'Что можно извлечь из M01?', material_ids: ['M01'] }
  const answer1 = { id: 'a1', role: 'trainer', mode: 'research_analysis', text: 'Вывод по M01 уже сохранён в анализе исследований.', draft: null }

  assert.deepEqual(latestResearchAnalysisFallback([request1, answer1], 1), { request: request1 })
  assert.equal(latestResearchAnalysisFallback([request1, { ...answer1, draft: { id: 'd1' } }], 1), undefined)

  const request2 = { id: 'u2', role: 'user', mode: 'research_analysis', text: 'Обнови синтез', material_ids: ['M02'] }
  const answer2 = { id: 'a2', role: 'trainer', mode: 'research_analysis', text: 'Черновик сформирован.', draft: { id: 'd2' } }
  assert.equal(latestResearchAnalysisFallback([request1, answer1, request2, answer2], 1), undefined)
  assert.equal(latestResearchAnalysisFallback([request1, answer1, request2, answer2], 3), undefined)

  const html = renderToStaticMarkup(createElement(Trainer, {
    dialog: { id: 'd1', title: 'Анализ M01', messages: [request1, answer1] },
    draft: '', materialIds: [], materials: [], draftErrors: {}, draftOperations: new Map(),
    busy: false, mode: 'research_analysis',
  }))
  assert.match(html, /Повторить анализ/)
  assert.match(html, /Ввести вывод вручную/)

  const orphanAnswerHtml = renderToStaticMarkup(createElement(Trainer, {
    dialog: { id: 'd1', title: 'Без user', messages: [answer1] },
    draft: '', materialIds: [], materials: [], draftErrors: {}, draftOperations: new Map(),
    busy: false, mode: 'research_analysis',
  }))
  assert.doesNotMatch(orphanAnswerHtml, /Повторить анализ/)
  assert.match(orphanAnswerHtml, /Ввести вывод вручную/)

  const otherModeHtml = renderToStaticMarkup(createElement(Trainer, {
    dialog: { id: 'd1', title: 'Общий', messages: [{ ...request1, mode: 'general' }, { ...answer1, mode: 'general' }] },
    draft: '', materialIds: [], materials: [], draftErrors: {}, draftOperations: new Map(),
    busy: false, mode: 'general',
  }))
  assert.doesNotMatch(otherModeHtml, /Ввести вывод вручную/)

  const retryPayload = trainerTurnPayload('d1', request1.text, 'research_analysis', null, { sprint: null, team_review: null }, ['M02'], request1.material_ids, true)
  assert.deepEqual(retryPayload.payload.material_ids, ['M01'])
})

test('trainer: formatEvidenceQuote не добавляет второй слой кавычек к уже закавыченным цитатам', async () => {
  const { Trainer, formatEvidenceQuote } = await load('workspace/Trainer.tsx')
  assert.equal(formatEvidenceQuote('Текст.'), '«Текст.»')
  assert.equal(formatEvidenceQuote('«Текст.»'), '«Текст.»')
  assert.equal(formatEvidenceQuote('«Текст».'), '«Текст».')
  assert.equal(formatEvidenceQuote('"Текст"'), '"Текст"')
  assert.equal(formatEvidenceQuote('"Текст".'), '"Текст".')
  assert.equal(formatEvidenceQuote('„Текст“'), '„Текст“')
  assert.equal(formatEvidenceQuote('“Текст”'), '“Текст”')
  assert.equal(formatEvidenceQuote('"'), '«"»')
  assert.equal(
    formatEvidenceQuote('«Функция быстрой отмены нужна сразу» — сказал студент на интервью.'),
    '«Функция быстрой отмены нужна сразу» — сказал студент на интервью.',
  )
  assert.equal(
    formatEvidenceQuote('«Функция "быстрой отмены" нужна сразу», иначе брошу.'),
    '«Функция "быстрой отмены" нужна сразу», иначе брошу.',
  )
  assert.equal(formatEvidenceQuote('«Незакрытая цитата'), '«Незакрытая цитата')

  const html = renderToStaticMarkup(createElement(Trainer, {
    dialog: {
      id: 'd-quote',
      title: 'Цитата',
      messages: [
        { id: 'u1', role: 'user', mode: 'research_analysis', text: 'Проанализируй R01' },
        {
          id: 'a1',
          role: 'trainer',
          mode: 'research_analysis',
          text: 'Нашла подтверждение.',
          cited_source_ids: ['R01'],
          evidence_quotes: [{ source_id: 'R01', quote: '«Текст цитаты». ' }],
          draft: null,
        },
      ],
    },
    draft: '',
    materialIds: [],
    materials: [],
    draftErrors: {},
    draftOperations: new Map(),
    busy: false,
    mode: 'research_analysis',
  }))
  assert.ok(!html.includes('««'), 'Should not double-quote already quoted snippet')
  assert.ok(html.includes('«Текст цитаты».'))
})

test('trainer: renderTrainerMarkdown форматирует заголовки, списки, жирный текст и безопасно экранирует HTML', async () => {
  const { Trainer } = await load('workspace/Trainer.tsx')
  const html = renderToStaticMarkup(createElement(Trainer, {
    dialog: {
      id: 'd-md',
      title: 'Markdown',
      messages: [
        { id: 'u1', role: 'user', mode: 'general', text: '**Пользовательский текст** остаётся обычным' },
        {
          id: 'a1',
          role: 'trainer',
          mode: 'general',
          text: '### Отличия ИКР и SMARTER\n- **ИКР** — Идеальный конечный результат\n- `SMARTER` — измеримая цель\n1. Сформулируй образ\n2. Проверь <script>alert(1)</script>',
          draft: null,
        },
      ],
    },
    draft: '',
    materialIds: [],
    materials: [],
    draftErrors: {},
    draftOperations: new Map(),
    busy: false,
    mode: 'general',
  }))
  assert.ok(html.includes('class="trainer-md-heading"'))
  assert.ok(html.includes('<strong>ИКР</strong>'))
  assert.ok(html.includes('<code class="trainer-md-code">SMARTER</code>'))
  assert.ok(html.includes('<ul class="trainer-md-list">'))
  assert.ok(html.includes('<ol class="trainer-md-list">'))
  assert.ok(!html.includes('### Отличия'))
  assert.ok(!html.includes('<script>alert(1)</script>'))
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
  assert.ok(html.includes('**Пользовательский текст** остаётся обычным'))

  const hookSource = readFileSync(join(root, 'src/workspace/hooks/useWorkspaceTrainer.ts'), 'utf8')
  assert.ok(hookSource.includes('resetFailedFirst'))
  assert.ok(hookSource.includes('lastFailedDraftRef'))
})

test('research: текст отслеживается до сохранения, анализ доступен с карточки проведённого материала', async () => {
  const { ResearchMaterialsView, hasMaterialChanges } = await load('workspace/ResearchMaterials.tsx')
  const original = {
    id: 'material1', code: 'R01', kind: 'interview', title: 'Интервью', status: 'conducted',
    content: 'Сохранённый текст', conducted_at: '2026-12-12', plan_action_ref: '',
  }
  assert.equal(hasMaterialChanges(original, { ...original }), false)
  assert.equal(hasMaterialChanges({ ...original, content: 'Несохранённый текст' }, original), true)
  assert.equal(hasMaterialChanges({ ...original, content: 'Сохранённый текст' }, original), false)
  assert.equal(hasMaterialChanges(null, original), false)
  const html = renderToStaticMarkup(createElement(ResearchMaterialsView, {
    materials: [original, { ...original, id: 'material2', code: 'R02', status: 'planned' }],
    editor: { draft: null, initial: null, saving: false },
    setEditor: () => {},
    onAnalyze: () => {},
  }))
  assert.equal((html.match(/Анализировать с тренером/g) ?? []).length, 1)
  assert.match(html, /Код присваивается автоматически по типу материала/)
  assert.match(html, /При редактировании код сохраняется/)
  const reopened = renderToStaticMarkup(createElement(ResearchMaterialsView, {
    materials: [original],
    editor: { draft: { ...original, content: 'Несохранённый текст' }, initial: original, saving: false },
    setEditor: () => {},
  }))
  assert.match(reopened, /<textarea[^>]*>Несохранённый текст<\/textarea>/)
})

test('trainer: диалог и polling допускают пропущенные массивы в ответе', async () => {
  const dialog = { id: 'd1', title: 'История', module_type: null }
  const settled = {
    ...dialog,
    turns: [{
      user_message: { id: 'u1', client_message_id: 'c1', content: 'Вопрос' },
      assistant_message: { id: 'a1', reply: 'Ответ' },
      run_status: 'succeeded',
    }],
  }
  assert.deepEqual(trainerMod.dialogDetailToView(dialog).messages, [])
  mockFetch(() => jsonResponse(dialog))
  mockFetch(() => jsonResponse(settled))
  const detail = await trainerMod.pollDialogUntilSettled('p1', 'd1', 'c1', {
    intervalMs: 1,
    timeoutMs: 1000,
    requireExactMatch: true,
  })
  const [user, assistant] = trainerMod.dialogDetailToView(detail).messages
  assert.deepEqual(user.material_ids, [])
  for (const field of ['questions', 'quick_replies', 'cited_source_ids', 'evidence_quotes', 'agent_steps']) {
    assert.deepEqual(assistant[field], [], field)
  }
  assert.equal(fetchCalls.length, 2)
})

test('trainer: polling ждёт конечный статус нужного хода', async () => {
  const pending = { user_message: { client_message_id: 'target' }, assistant_message: null, run_status: null }
  const other = { user_message: { client_message_id: 'other' }, run_status: 'succeeded' }
  const failed = { ...pending, run_status: 'failed' }
  mockFetch(() => jsonResponse({ turns: [other] }))
  mockFetch(() => jsonResponse({ turns: [pending, other] }))
  mockFetch(() => jsonResponse({ turns: [failed, other] }))

  const detail = await trainerMod.pollDialogUntilSettled('p1', 'd1', 'target', {
    intervalMs: 1,
    timeoutMs: 1000,
    requireExactMatch: true,
  })
  assert.deepEqual(detail.turns[0], failed)
  assert.equal(fetchCalls.length, 3)
})

test('backlog: прямой вызов API ограничивает длину q до 200 символов', async () => {
  const query = 'я'.repeat(200)
  mockFetch(url => {
    assert.equal(new URLSearchParams(url.split('?')[1]).get('q'), query)
    return jsonResponse({ backlog_version: 1, items: [] })
  })
  await backlogMod.backlogApi.list('p1', { q: `  ${query}лишнее  ` })
})

test('OpenAPI query-фильтры (backlog/materials/team-reviews), formatSprintError и formatMemberError', async () => {
  clientMod.setAccessToken('jwt-work')

  mockFetch(url => {
    assert.equal(
      url,
      '/api/v1/projects/p1/backlog?q=%D0%BF%D0%B0%D1%80%D1%81%D0%B5%D1%80&type=task&priority=high&status=todo&executor=agent',
    )
    return jsonResponse({ backlog_version: 4, items: [] })
  })
  const filteredBacklog = await backlogMod.backlogApi.list('p1', {
    q: ' парсер ',
    type: 'task',
    priority: 'high',
    status: 'todo',
    executor: 'agent',
  })
  assert.equal(filteredBacklog.backlog_version, 4)

  mockFetch(url => {
    assert.equal(url, '/api/v1/projects/p1/backlog')
    return jsonResponse({ backlog_version: 4, items: [] })
  })
  await backlogMod.backlogApi.list('p1')

  mockFetch(url => {
    assert.equal(url, '/api/v1/projects/p1/materials?limit=25&offset=50')
    return jsonResponse([])
  })
  await artifactsMod.materialsApi.list('p1', { limit: 25, offset: 50 })

  mockFetch(url => {
    assert.equal(url, '/api/v1/projects/p1/team-reviews?kind=retro&sprint_id=s1')
    return jsonResponse([])
  })
  await reviewsMod.teamReviewsApi.list('p1', { kind: 'retro', sprint_id: 's1' })

  const capErr = new clientMod.ApiError(409, 'SPRINT_CAPACITY_EXCEEDED', 'Capacity exceeded', {
    planned_total: 24,
    capacity_limit: 16,
  })
  assert.match(sprintsMod.formatSprintError(capErr, 'fallback'), /24 из 16/)

  const activeErr = new clientMod.ApiError(409, 'ACTIVE_SPRINT_EXISTS', 'Active exists')
  assert.match(sprintsMod.formatSprintError(activeErr, 'fallback'), /уже есть активный спринт/)

  const verErr = new clientMod.ApiError(409, 'SPRINT_VERSION_CONFLICT', 'Stale')
  assert.match(sprintsMod.formatSprintError(verErr, 'fallback'), /другим участником/)

  const limit409 = new clientMod.ApiError(409, 'PROJECT_MEMBER_LIMIT_EXCEEDED', 'Too many members')
  assert.match(membersMod.formatMemberError(limit409, 'fallback'), /не более 7/)

  const limit422 = new clientMod.ApiError(422, 'VALIDATION_ERROR', 'Максимум 7 участников в команде')
  assert.match(membersMod.formatMemberError(limit422, 'fallback'), /не более 7/)

  const ownerErr = new clientMod.ApiError(409, 'OWNER_CANNOT_LEAVE', 'Owner cannot leave')
  assert.match(membersMod.formatMemberError(ownerErr, 'fallback'), /Владелец проекта не может покинуть/)
})

test('workspaceStorage: revision 0 сохраняет раскрытую боковую панель независимо от мобильного меню', () => {
  const restored = workspaceMod.restoreWorkspace({
    project_id: 'p1',
    schema_version: 1,
    revision: 0,
    state: {
      panels: [],
      active_panel_id: null,
      maximized_panel_id: null,
      sidebar_collapsed: false,
      active_dialog_id: null,
      theory_positions: {},
      trainer_seen_tools: [],
    },
    updated_at: null,
  }, [])

  assert.equal(restored.collapsed, false)

  const closedDrawer = workspaceMod.workspaceDocument({ ...restored, mobileNavOpen: false }, null)
  const openDrawer = workspaceMod.workspaceDocument({ ...restored, mobileNavOpen: true }, null)
  assert.equal(closedDrawer.sidebar_collapsed, false)
  assert.deepEqual(openDrawer, closedDrawer)
  assert.equal(Object.hasOwn(openDrawer, 'mobileNavOpen'), false)
})

test('гигиена frontend/src: 0 mock*.ts, 0 импортов mock* и localStorage только для JWT в client.ts', () => {
  const srcRoot = join(root, 'src')
  const walk = dir => {
    const out = []
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) out.push(...walk(full))
      else out.push(full)
    }
    return out
  }
  const files = walk(srcRoot)
  const mockFiles = files.filter(file => /(^|[\\/])mock[^\\/]*\.tsx?$/i.test(file))
  assert.deepEqual(mockFiles, [])

  const codeFiles = files.filter(file => /\.(ts|tsx)$/.test(file))
  const mockImports = []
  const storageHits = []
  for (const file of codeFiles) {
    const rel = relative(srcRoot, file).replace(/\\/g, '/')
    const text = readFileSync(file, 'utf8')
    if (/import\s+[^;]*mock/i.test(text) || /from\s+['"][^'"]*mock/i.test(text) || /\bmock/i.test(text)) {
      mockImports.push(rel)
    }
    if (/\b(?:localStorage|sessionStorage)\b/.test(text)) {
      storageHits.push(rel)
    }
  }
  assert.deepEqual(mockImports, [])
  assert.deepEqual(storageHits, ['api/client.ts'])
})
