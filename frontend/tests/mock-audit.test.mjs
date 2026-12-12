import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const vite = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false } })
after(() => vite.close())

const load = name => vite.ssrLoadModule('/src/' + name)
const [
  { accountApi }, { projectApi }, { membersApi }, { ikrApi }, { backlogApi },
  { materialsApi }, { teamReviewsApi }, { smarterApi }, { researchApi, researchView, researchDocument },
  { canvasApi }, { storyMapApi }, { computeSprintCapacity }, { normalizeArtifact },
  { snapshotProjectTargets, restoreProjectTargets }, { workspaceDocument, readWorkspace, saveWorkspace },
  { computeProjectOverview }, { readArtifactMeta },
] = await Promise.all([
  load('api/mockAccount.ts'), load('api/mockProject.ts'), load('api/mockMembers.ts'), load('api/mockIkr.ts'),
  load('api/mockBacklog.ts'), load('api/mockResearchMaterials.ts'), load('api/mockTeamReviews.ts'),
  load('api/mockSmarter.ts'), load('api/mockResearch.ts'), load('api/mockCanvas.ts'),
  load('api/mockStoryMap.ts'), load('api/mockSprints.ts'),
  load('api/normalizers.ts'), load('api/mockStorage.ts'), load('workspace/workspaceStorage.ts'),
  load('api/mockOverview.ts'), load('api/mockArtifact.ts'),
])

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
beforeEach(() => storage.clear())

const register = (name, email) => accountApi.register({ name, email, password: 'test-password', invite_code: null })

test('Сессия с токеном, несколько проектов и доступ участника', async () => {
  storage.set('dreamforge.profile.v1', JSON.stringify({ name: 'Старый профиль', email: 'legacy@example.test' }))
  assert.equal(accountApi.readSession(), null)
  await assert.rejects(accountApi.login({ email: 'legacy@example.test', password: 'any-password' }), { status: 401 })
  await assert.rejects(accountApi.register({
    name: 'Владелец', email: 'owner@example.test', password: 'test-password', invite_code: 'x'.repeat(129),
  }), { code: 'VALIDATION_ERROR' })
  const guest = await register('Участник', 'guest@example.test')
  const owner = await register('Владелец', 'owner@example.test')
  assert.equal(accountApi.readSession()?.user.id, owner.user.id)
  const first = await projectApi.createProject(owner.user.id, { title: 'Первый' })
  const second = await projectApi.createProject(owner.user.id, { title: 'Второй' })
  assert.notEqual(first.id, second.id)
  assert.deepEqual((await projectApi.listProjects(owner.user.id)).map(project => project.id), [first.id, second.id])
  await projectApi.completeOnboarding(owner.user.id, first.id, {
    idea_summary: 'Первая идея', needs_idea_help: false, team_info: '', experience_level: '',
  })
  assert.equal((await projectApi.getProject(owner.user.id, first.id)).onboarding_completed, true)
  assert.equal((await projectApi.getProject(owner.user.id, second.id)).onboarding_completed, false)
  assert.equal(membersApi.read(first.id)[0].user_id, owner.user.id)
  await membersApi.addMember(first.id, owner.user.id, { email: guest.user.email })
  accountApi.clearSession()
  await assert.rejects(projectApi.getProject(owner.user.id, first.id), { status: 401 })
  await assert.rejects(accountApi.login({ email: guest.user.email, password: 'wrong-password' }), { status: 401 })
  const session = await accountApi.login({ email: guest.user.email, password: 'test-password' })
  assert.equal(session.user.id, guest.user.id)
  await assert.rejects(projectApi.getProject(session.user.id, second.id), { status: 404 })
  await assert.rejects(membersApi.addMember(first.id, session.user.id, { email: 'other@example.test' }), { status: 403 })
  await membersApi.removeMember(first.id, session.user.id, session.user.id)
  await assert.rejects(projectApi.getProject(session.user.id, first.id), { status: 404 })
})

test('Пустые артефакты и отказ конкурентных сохранений с одной базовой версией', async () => {
  const modules = ['ikr', 'research_plan', 'research_analysis', 'smarter', 'canvas', 'story_map']
  for (const module_type of modules) {
    const normalized = normalizeArtifact({ id: null, module_type, status: 'not_started', version: 0, data: {} })
    assert.equal(normalized.version, 0)
    assert.ok(Object.keys(normalized.data).length > 0)
  }
  const [{ Canvas }, { StoryMap }] = await Promise.all([load('workspace/Canvas.tsx'), load('workspace/StoryMap.tsx')])
  for (const Component of [Canvas, StoryMap]) {
    assert.ok(renderToStaticMarkup(createElement(Component, { value: {}, onChange: () => {} })).length > 0)
  }
  const data = normalizeArtifact(ikrApi.read('a')).data
  const responses = await Promise.allSettled([
    ikrApi.save('a', { expected_version: 0, data: { ...data, level_1_self_service: 'Первый ответ' } }),
    ikrApi.save('a', { expected_version: 0, data: { ...data, level_1_self_service: 'Устаревший ответ' } }),
  ])
  assert.equal(responses[0].value.version, 1)
  assert.equal(responses[1].reason.code, 'ARTIFACT_VERSION_CONFLICT')
  assert.equal(ikrApi.read('a').data.level_1_self_service, 'Первый ответ')
  assert.equal(ikrApi.read('b').version, 0)
})

test('Правка исследования и SMARTER сохраняет дополнительные поля документа', async () => {
  const research = normalizeArtifact({
    id: 'plan', module_type: 'research_plan', version: 1, status: 'in_progress',
    data: {
      goals: ['Цель'], target_audience: { profiles: [{ age: 23 }], sample_size: 5 }, methods: ['Опрос'],
      hypotheses: [{ statement: 'Гипотеза', verification_method: 'Интервью', success_criterion: '5/5', status: 'confirmed' }],
      action_plan: [{ action: 'Сбор', deadline: '', owner: '', method: 'Опрос', status: 'in_progress' }],
    },
  }).data
  const view = researchView(research)
  view.goals[0].text = 'Новая цель'
  const saved = await researchApi.save('a', { expected_version: 0, data: researchDocument(view) })
  assert.deepEqual(saved.data, { ...research, goals: ['Новая цель'] })

  const smarter = normalizeArtifact(smarterApi.read('a')).data
  await smarterApi.save('a', { expected_version: 0, data: { ...smarter, final_statement: 'Итоговая формулировка' } })
  const previous = normalizeArtifact(smarterApi.read('a'))
  const updated = await smarterApi.save('a', {
    expected_version: previous.version, data: { ...previous.data, specific: 'Новый критерий' },
  })
  assert.equal(updated.data.final_statement, 'Итоговая формулировка')
})

test('Коды материалов изолированы по проектам, PATCH сохраняет исходное время', async () => {
  const original = '2026-12-10T08:15:00Z'
  const first = await materialsApi.createMaterial('a', 'owner', {
    title: 'Интервью', kind: 'interview', status: 'conducted', content: 'Ответ', conducted_at: original,
  })
  assert.equal(first.code, 'R01')
  const { materialPayload, ResearchAnalysisView } = await load('workspace/ResearchMaterials.tsx')
  const patch = materialPayload({
    ...first, title: 'Добавлено название', conducted_at: '2026-12-10', plan_action_ref: '',
  }, first)
  assert.equal(Object.hasOwn(patch, 'conducted_at'), false)
  const edited = await materialsApi.updateMaterial('a', first.id, patch)
  assert.equal(edited.conducted_at, original)
  assert.equal(edited.code, first.code)
  const markup = renderToStaticMarkup(createElement(ResearchAnalysisView, {
    materials: [first], planHypotheses: [], onChange: () => {},
    analysis: {
      summary: '', findings: [{ id: 'a', text: 'Наблюдение', cited_source_ids: [first.code, 'R02'] }],
      hypothesis_verdicts: [], next_actions: [],
    },
  }))
  assert.match(markup, /источник не найден/)
  assert.match(markup, /R02/)
  assert.equal((await materialsApi.createMaterial('a', 'owner', { title: 'Заметка', status: 'planned' })).code, 'M02')
  assert.equal((await materialsApi.createMaterial('b', 'owner', { title: 'Новая заметка', status: 'planned' })).code, 'M01')
})

test('Бэклог, протоколы и раскладка отклоняют устаревшие версии', async () => {
  const item = await backlogApi.create('a', { title: 'Задача' })
  const backlog = backlogApi.read('a')
  const updated = await backlogApi.update('a', item.id, { expected_version: item.version, title: 'Новая задача' })
  assert.equal(updated.version, item.version + 1)
  await assert.rejects(backlogApi.update('a', item.id, { expected_version: item.version, title: 'Устаревшая' }),
    { code: 'BACKLOG_VERSION_CONFLICT' })
  await assert.rejects(backlogApi.reorder('a', { backlog_version: backlog.backlog_version, item_id: item.id }),
    { code: 'BACKLOG_VERSION_CONFLICT' })

  const review = await teamReviewsApi.create('a', 'owner', { kind: 'daily' })
  const saved = await teamReviewsApi.update('a', review.id, { expected_version: review.version, summary: 'Результат' })
  assert.equal(saved.version, review.version + 1)
  await assert.rejects(teamReviewsApi.update('a', review.id, { expected_version: review.version, summary: 'Устаревший' }),
    { code: 'REVIEW_VERSION_CONFLICT' })

  const view = { ...readWorkspace('owner:a'), historyOpen: true }
  const request = { expected_revision: 0, state: workspaceDocument(view, null) }
  assert.equal((await saveWorkspace('owner', 'a', request, view)).revision, 1)
  assert.equal(readWorkspace('owner:a').historyOpen, true)
  assert.equal(readWorkspace('guest:a').revision, 0)
  await assert.rejects(saveWorkspace('owner', 'a', request, view), { code: 'WORKSPACE_VERSION_CONFLICT' })
})

test('Тренер отклоняет пустой текст и чужой источник, формирует контрактный патч', async () => {
  const { trainerApi } = await load('api/mockTrainer.ts')
  const material = await materialsApi.createMaterial('a', 'owner', {
    kind: 'interview', title: 'Первое интервью', content: 'Текст из проекта',
  })
  const input = {
    request: { client_message_id: 'm1', mode: 'research_plan', content: 'Уточни гипотезу', material_ids: [material.code] },
    projectName: 'Первый проект', materials: [material], revisions: { research_plan: 3 }, sprintId: null, memberIds: [],
    researchPlan: {
      goals: [], questions: [], target_audience: '', methods: [], expected_outcomes: '', action_plan: [],
      hypotheses: [{ statement: 'Базовая', verification_method: '', success_criterion: '', status: 'unverified' }],
    },
  }
  await assert.rejects(trainerApi.reply({ ...input, request: { ...input.request, content: '   ' } }),
    { code: 'VALIDATION_ERROR' })
  await assert.rejects(trainerApi.reply({ ...input, materials: [] }), { code: 'SOURCE_NOT_IN_PROJECT' })
  const reply = await trainerApi.reply(input)
  assert.deepEqual(reply.evidence_quotes, [{ source_id: material.code, quote: 'Текст из проекта' }])
  assert.deepEqual(reply.draft.base_revisions, { artifact: 3 })
  assert.ok(Array.isArray(reply.draft.patch.hypotheses))
  assert.equal('statement' in reply.draft.patch, false)
  assert.equal(reply.draft.summary.includes('R02'), false)
  await trainerApi.saveDialogs('a', 0, [{ id: 'd1', title: 'Чат', messages: [reply] }])
  await assert.rejects(trainerApi.saveDialogs('a', 0, []), { code: 'WORKSPACE_VERSION_CONFLICT' })
  const committed = await trainerApi.commitDraftResolution('a', 'd1', reply.draft.id, 'applied')
  assert.equal(committed.dialogs[0].messages[0].draft.status, 'applied')
  assert.equal(trainerApi.hasAppliedDraft('a', reply.draft.id), true)

  const existingCanvas = normalizeArtifact(canvasApi.read('a')).data
  existingCanvas.uvp = [{ id: 'u-old', text: 'Существующая ценность' }]
  const canvasReply = await trainerApi.reply({
    request: { client_message_id: 'm2', mode: 'canvas', content: 'Дополни УЦП' },
    projectName: 'Первый проект', materials: [material], revisions: { canvas: 1 },
    sprintId: null, memberIds: [], canvas: existingCanvas,
  })
  assert.equal(canvasReply.draft.patch.uvp.length, 2)
  assert.equal(canvasReply.draft.patch.uvp[0].id, 'u-old')

  const existingUsm = normalizeArtifact(storyMapApi.read('a')).data
  existingUsm.roles = [{ id: 'r-old', name: 'Старая роль', goals: [] }]
  const usmReply = await trainerApi.reply({
    request: { client_message_id: 'm3', mode: 'story_map', content: 'Дополни USM' },
    projectName: 'Первый проект', materials: [material], revisions: { story_map: 1 },
    sprintId: null, memberIds: [], storyMap: existingUsm,
  })
  assert.equal(usmReply.draft.patch.roles.length, 2)
  assert.equal(usmReply.draft.patch.roles[0].id, 'r-old')

  const fullCanvas = normalizeArtifact(canvasApi.read('a')).data
  fullCanvas.uvp = Array.from({ length: 50 }, (_, i) => ({ id: 'u-' + i, text: 'Card ' + i }))
  const fullCanvasReply = await trainerApi.reply({
    request: { client_message_id: 'm4', mode: 'canvas', content: 'Добавь карточку' },
    projectName: 'Первый проект', materials: [material], revisions: { canvas: 1 },
    sprintId: null, memberIds: [], canvas: fullCanvas,
  })
  assert.equal(fullCanvasReply.draft, undefined)

  const fullUsm = normalizeArtifact(storyMapApi.read('a')).data
  fullUsm.roles = Array.from({ length: 20 }, (_, i) => ({ id: 'r-' + i, name: 'Role ' + i, goals: [] }))
  const fullUsmReply = await trainerApi.reply({
    request: { client_message_id: 'm5', mode: 'story_map', content: 'Добавь роль' },
    projectName: 'Первый проект', materials: [material], revisions: { story_map: 1 },
    sprintId: null, memberIds: [], storyMap: fullUsm,
  })
  assert.equal(fullUsmReply.draft, undefined)

  const analysisReply = await trainerApi.reply({
    request: { client_message_id: 'm6', mode: 'research_analysis', content: 'Синтез' },
    projectName: 'Первый проект',
    materials: [{ ...material, status: 'conducted' }],
    revisions: { research_analysis: 1 },
    sprintId: null, memberIds: [],
    researchAnalysis: {
      summary: 'Свой итог', findings: [], next_actions: [],
      hypothesis_verdicts: [{ hypothesis: 'Моя гипотеза', verdict: 'confirmed', evidence: 'Опрос' }],
    },
  })
  assert.equal(analysisReply.draft.patch.hypothesis_verdicts.length, 1)

  storage.set('dreamforge.dialogs.v1:stuck', JSON.stringify({
    revision: 2,
    appliedDrafts: [],
    dialogs: [{
      id: 'd-stuck', title: 'Зависший',
      messages: [{ id: 'u1', role: 'trainer', text: 'txt', draft: { id: 'dr-1', status: 'applying', artifact_type: 'ikr', target_kind: 'artifact', target_id: null, scope: 'field', target_field: null, target_label: null, summary: 's', patch: {}, base_revisions: {}, cited_source_ids: [] } }],
    }],
  }))
  assert.equal(trainerApi.readDialogs('stuck')[0].messages[0].draft.status, 'pending')
})

test('Валидация ResearchPlan 500 символов, защита от {} JSON и устойчивость к review_date', async () => {
  await assert.rejects(researchApi.save('a', {
    expected_version: 0,
    data: { goals: ['x'.repeat(501)], research_questions: [], hypotheses: [], target_audience: '', action_plan: [], expected_results: '' },
  }), { code: 'VALIDATION_ERROR' })
  await assert.rejects(researchApi.save('a', {
    expected_version: 0,
    data: { goals: [], research_questions: [], hypotheses: [], target_audience: '', action_plan: [{ action: 'a', deadline: '', owner: '', method: 'm'.repeat(201) }], expected_results: '' },
  }), { code: 'VALIDATION_ERROR' })

  storage.set('dreamforge.backlog.v1:broken', JSON.stringify({}))
  assert.deepEqual(backlogApi.read('broken'), { backlog_version: 0, items: [] })

  const review = await teamReviewsApi.create('a', 'owner', { kind: 'daily', review_date: '2026-12-10' })
  const updatedReview = await teamReviewsApi.update('a', review.id, { expected_version: review.version, summary: 'Без даты', review_date: undefined })
  assert.equal(updatedReview.review_date, '2026-12-10')
})

test('USM ID по уровням, partial PATCH материала, произвольные panel.id и дефолт story', async () => {
  const usm = normalizeArtifact({
    id: null, module_type: 'story_map', status: 'in_progress', version: 1,
    data: {
      roles: [{
        id: 'same-id', name: 'Роль',
        goals: [{
          id: 'same-id', title: 'Цель',
          tasks: [{ id: 'same-id', title: 'Задача', short_description: '', description: '', expected_result: '' }],
        }],
      }],
    },
  })
  assert.equal(usm.data.roles.length, 1)
  assert.equal(usm.data.roles[0].goals.length, 1)
  assert.equal(usm.data.roles[0].goals[0].tasks.length, 1)

  const { materialPayload } = await load('workspace/ResearchMaterials.tsx')
  const first = await materialsApi.createMaterial('p1', 'u1', {
    title: 'Интервью', kind: 'interview', status: 'conducted', content: 'Текст', conducted_at: '2026-12-10T08:15:00Z',
  })
  const patch = materialPayload({ ...first, title: 'Новое название', conducted_at: '2026-12-10', plan_action_ref: '' }, first)
  assert.deepEqual(patch, { title: 'Новое название' })

  const item = await backlogApi.create('p1', { title: 'Новая история' })
  assert.equal(item.item_type, 'story')
  assert.throws(() => computeSprintCapacity({
    capacity_unit: 'sp', capacity_limit: null, team_availability: { members: [], reserve_hours: 0, notes: '' }, items: [],
  }), { code: 'VALIDATION_ERROR' })

  storage.set('dreamforge.workspace.v1:u1:p1', JSON.stringify({
    project_id: 'p1', schema_version: 1, revision: 3, updated_at: '2026-12-12T00:00:00Z',
    state: {
      panels: [
        { id: 'panel-a', width_ratio: 0.55, active_tab_id: 't1', tabs: [{ id: 't1', kind: 'tool', module_key: 'research_plan' }] },
        { id: 'panel-b', width_ratio: 0.45, active_tab_id: 't2', tabs: [{ id: 't2', kind: 'theory', module_key: 'story_map' }] },
      ],
      active_panel_id: 'panel-b', maximized_panel_id: null, sidebar_collapsed: false,
      active_dialog_id: null, theory_positions: { 'theory-custom': { section_id: 'story_map', scroll_y: 42 } },
      trainer_seen_tools: ['research_plan'],
    },
  }))
  const restored = readWorkspace('u1:p1')
  assert.equal(restored.layout.panels.length, 2)
  assert.equal(restored.layout.panels[0].active, 'research')
  assert.equal(restored.layout.panels[1].active, 'theory-stories')
  assert.equal(restored.layout.focused, 'right')
  assert.equal(restored.layout.theoryScroll['theory-stories'], 42)
})

test('Точечный snapshot для отката и статус/лимит 64 КБ артефактов', async () => {
  await ikrApi.save('p-snap', {
    expected_version: 0,
    data: {
      level_1_self_service: 'Шаг 1',
      level_2_no_system: '',
      level_3_no_need: '',
      funnel_levels: [],
    },
  })
  assert.equal(ikrApi.read('p-snap').status, 'in_progress')

  const snap = snapshotProjectTargets('p-snap', ['ikr'])
  await ikrApi.save('p-snap', {
    expected_version: 1,
    data: {
      level_1_self_service: 'Шаг 1',
      level_2_no_system: 'Шаг 2',
      level_3_no_need: 'Шаг 3',
      funnel_levels: [],
    },
  })
  assert.equal(ikrApi.read('p-snap').status, 'done')

  await smarterApi.save('p-snap', {
    expected_version: 0,
    data: {
      specific: 'Сохранить критерий',
      measurable: '',
      achievable: '',
      relevant: '',
      time_bound: '',
      evaluate: '',
      reevaluate: '',
      final_statement: '',
    },
  })
  restoreProjectTargets(snap)
  assert.equal(ikrApi.read('p-snap').data.level_2_no_system, '')
  assert.equal(smarterApi.read('p-snap').data.specific, 'Сохранить критерий')

  await assert.rejects(
    ikrApi.save('p-snap', {
      expected_version: 1,
      data: {
        level_1_self_service: 'Я'.repeat(40_000),
        level_2_no_system: '',
        level_3_no_need: '',
        funnel_levels: [],
      },
    }),
    { status: 422, code: 'VALIDATION_ERROR' },
  )
})

test('accountApi: обновление профиля/аватара, смена пароля и удаление с передачей owner', async () => {
  const owner = await register('Денис', 'denis@example.test')
  const second = await register('Алиса', 'alice@example.test')
  const third = await register('Борис', 'boris@example.test')

  // Логинимся под Денисом для управления его проектами и профилем
  await accountApi.login({ email: owner.user.email, password: 'test-password' })
  const soloProject = await projectApi.createProject(owner.user.id, { title: 'Одиночный проект' })
  const sharedProject = await projectApi.createProject(owner.user.id, { title: 'Совместный проект' })
  await ikrApi.save(soloProject.id, {
    expected_version: 0,
    data: { level_1_self_service: 'Только один', level_2_no_system: '', level_3_no_need: '', funnel_levels: [] },
  })
  storage.set(`dreamforge.workspace.v1:${owner.user.id}:${soloProject.id}`, '{"revision":1}')
  storage.set(`dreamforge.workspace.v1:${owner.user.id}:${sharedProject.id}`, '{"revision":1}')

  await membersApi.addMember(sharedProject.id, owner.user.id, { email: second.user.email })
  await membersApi.addMember(sharedProject.id, owner.user.id, { email: third.user.email })
  // Явно различаем joined_at у оставшихся участников, чтобы проверить выбор самого раннего owner
  const seededMembers = membersApi.read(sharedProject.id).map(m =>
    m.user_id === second.user.id ? { ...m, joined_at: '2026-12-01T10:00:00Z' }
      : m.user_id === third.user.id ? { ...m, joined_at: '2026-12-05T10:00:00Z' }
      : m,
  )
  storage.set(`dreamforge.members.v1:${sharedProject.id}`, JSON.stringify(seededMembers))

  await assert.rejects(accountApi.updateProfile(owner.user.id, { name: '   ' }), { status: 422, code: 'VALIDATION_ERROR' })
  await assert.rejects(
    accountApi.updateProfile(owner.user.id, { avatar_url: 'https://evil.example/a.png' }),
    { status: 422, code: 'VALIDATION_ERROR' },
  )

  const validAvatar = 'data:image/png;base64,iVBORw0KGgo='
  const updated = await accountApi.updateProfile(owner.user.id, { name: 'Денис К.', avatar_url: validAvatar })
  assert.equal(updated.user.name, 'Денис К.')
  assert.equal(updated.user.avatar_url, validAvatar)
  assert.equal(accountApi.readSession()?.user.avatar_url, validAvatar)
  assert.equal(membersApi.read(sharedProject.id).find(m => m.user_id === owner.user.id)?.name, 'Денис К.')

  await assert.rejects(
    accountApi.changePassword(owner.user.id, { current_password: 'wrong-password', new_password: 'new-password-123' }),
    { status: 401, code: 'AUTH_INVALID_CREDENTIALS' },
  )
  await assert.rejects(
    accountApi.changePassword(owner.user.id, { current_password: 'test-password', new_password: 'short' }),
    { status: 422, code: 'VALIDATION_ERROR' },
  )
  const rotated = await accountApi.changePassword(owner.user.id, {
    current_password: 'test-password',
    new_password: 'new-password-123',
  })
  assert.notEqual(rotated.access_token, updated.access_token)
  accountApi.clearSession()
  await assert.rejects(accountApi.login({ email: owner.user.email, password: 'test-password' }), { status: 401 })
  await accountApi.login({ email: owner.user.email, password: 'new-password-123' })

  await assert.rejects(
    accountApi.deleteAccount(owner.user.id, { current_password: 'wrong' }),
    { status: 401, code: 'AUTH_INVALID_CREDENTIALS' },
  )
  await accountApi.deleteAccount(owner.user.id, { current_password: 'new-password-123' })
  assert.equal(accountApi.readSession(), null)
  assert.equal(accountApi.findUser(owner.user.email), undefined)
  assert.equal(storage.has(`dreamforge.ikr.v1:${soloProject.id}`), false)
  assert.equal(storage.has(`dreamforge.workspace.v1:${owner.user.id}:${soloProject.id}`), false)
  assert.equal(storage.has(`dreamforge.workspace.v1:${owner.user.id}:${sharedProject.id}`), false)

  const aliceSession = await accountApi.login({ email: second.user.email, password: 'test-password' })
  const aliceProjects = await projectApi.listProjects(aliceSession.user.id)
  assert.deepEqual(aliceProjects.map(p => p.id), [sharedProject.id])
  const remainingMembers = membersApi.read(sharedProject.id)
  assert.equal(remainingMembers.length, 2)
  assert.equal(remainingMembers.find(m => m.user_id === second.user.id)?.role, 'owner')
  assert.equal(remainingMembers.find(m => m.user_id === third.user.id)?.role, 'member')
})

test('computeProjectOverview: живые статусы фаз, needs_idea_help и needs_review', async () => {
  const emptyOverview = computeProjectOverview({
    project_id: 'p-ov',
    title: 'Обзор',
    onboarding_completed: true,
    onboarding: { idea_summary: '', needs_idea_help: true, team_info: '', experience_level: '' },
    snapshots: [],
    backlog_items: [],
    sprints: [],
  })
  assert.equal(emptyOverview.project_status, 'not_started')
  assert.equal(emptyOverview.current_stage, 'general')
  assert.equal(emptyOverview.recommended_step, 'Разобрать идею')
  assert.deepEqual(emptyOverview.phases.map(p => [p.done, p.total]), [[0, 2], [0, 3], [0, 2]])

  await ikrApi.save('p-ov', {
    expected_version: 0,
    data: { level_1_self_service: '1', level_2_no_system: '2', level_3_no_need: '3', funnel_levels: [] },
  })
  // Делаем smarter позже ikr, затем пересохраняем ikr ещё позже -> smarter должен получить needs_review
  const t1 = '2026-12-10T10:00:00.000Z'
  const t2 = '2026-12-10T11:00:00.000Z'
  const t3 = '2026-12-10T12:00:00.000Z'
  const liveOverview = computeProjectOverview({
    project_id: 'p-ov',
    title: 'Обзор',
    onboarding_completed: true,
    onboarding: { idea_summary: '', needs_idea_help: true, team_info: '', experience_level: '' },
    snapshots: [
      { module_type: 'ikr', status: 'done', version: 2, updated_at: t3 },
      { module_type: 'research_plan', status: 'done', version: 1, updated_at: t1 },
      { module_type: 'smarter', status: 'done', version: 1, updated_at: t2 },
    ],
    backlog_items: [{ estimate_hours: 4, story_points: null }],
    sprints: [{ status: 'draft' }],
  })
  assert.equal(liveOverview.project_status, 'in_progress')
  assert.equal(liveOverview.current_stage, 'canvas')
  assert.equal(liveOverview.phases[0].done, 2)
  assert.equal(liveOverview.phases[1].done, 1)
  assert.equal(liveOverview.phases[2].modules[0].status, 'done')
  assert.equal(liveOverview.phases[2].modules[1].status, 'in_progress')
  assert.equal(liveOverview.phases[1].modules[0].needs_review, true)
  assert.equal(liveOverview.phases[0].modules[0].needs_review, false)

  const meta = readArtifactMeta('p-ov', 'ikr')
  assert.equal(meta.status, 'done')
  assert.equal(meta.version, 1)
  assert.equal(typeof meta.updated_at, 'string')
})

test('SSR рендер ProjectOverview, ProjectSwitcher и AccountMenu', async () => {
  const [{ ProjectOverview }, { ProjectSwitcher }, { AccountMenu }] = await Promise.all([
    load('workspace/ProjectOverview.tsx'),
    load('workspace/ProjectSwitcher.tsx'),
    load('AccountMenu.tsx'),
  ])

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

  const overview = computeProjectOverview({
    project_id: project.id,
    title: project.title,
    onboarding_completed: true,
    snapshots: [
      { module_type: 'ikr', status: 'done', version: 2, updated_at: '2026-12-10T12:00:00Z' },
      { module_type: 'smarter', status: 'in_progress', version: 1, updated_at: '2026-12-10T11:00:00Z' },
    ],
  })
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
