import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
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

const localStore = new Map()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return localStore.size },
    key: index => Array.from(localStore.keys())[index] ?? null,
    getItem: key => localStore.get(key) ?? null,
    setItem: (key, value) => localStore.set(key, String(value)),
    removeItem: key => localStore.delete(key),
    clear: () => localStore.clear(),
  },
})

const sessionStore = new Map()
Object.defineProperty(globalThis, 'sessionStorage', {
  configurable: true,
  value: {
    get length() { return sessionStore.size },
    key: index => Array.from(sessionStore.keys())[index] ?? null,
    getItem: key => sessionStore.get(key) ?? null,
    setItem: (key, value) => sessionStore.set(key, String(value)),
    removeItem: key => sessionStore.delete(key),
    clear: () => sessionStore.clear(),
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
  clientMod,
  artifactsMod,
  sprintsMod,
  planningHookMod,
  trainerHookMod,
  routerMod,
  layoutHookMod,
  accountMod,
  appMod,
  registrationMod,
] = await Promise.all([
  load('api/client.ts'),
  load('api/artifacts.ts'),
  load('api/sprints.ts'),
  load('workspace/hooks/useWorkspacePlanning.ts'),
  load('workspace/hooks/useWorkspaceTrainer.ts'),
  load('router.ts'),
  load('workspace/hooks/useWorkspaceLayout.ts'),
  load('api/account.ts'),
  load('App.tsx'),
  load('Registration.tsx'),
])

beforeEach(() => {
  localStore.clear()
  sessionStore.clear()
  fetchQueue = []
  fetchCalls = []
  clientMod.clearAccessToken()
})

test('A-P1-1: materialsApi.updateMaterial передаёт expected_updated_at в PATCH body', async () => {
  clientMod.setAccessToken('jwt-mat')
  const expectedUpdatedAt = '2026-12-17T10:15:30Z'
  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/projects/p1/materials/m1')
    assert.equal(init.method, 'PATCH')
    const body = JSON.parse(init.body)
    assert.equal(body.expected_updated_at, expectedUpdatedAt)
    assert.equal(body.title, 'Интервью 1')
    return jsonResponse({
      id: 'm1',
      project_id: 'p1',
      code: 'M01',
      title: 'Интервью 1',
      kind: 'interview',
      status: 'conducted',
      conducted_at: '2026-12-17T10:00:00Z',
      plan_action_ref: null,
      created_by: 'u1',
      content: 'Цитата респондента',
      created_at: '2026-12-17T09:00:00Z',
      updated_at: '2026-12-17T10:16:00Z',
    })
  })

  const updated = await artifactsMod.materialsApi.updateMaterial('p1', 'm1', {
    expected_updated_at: expectedUpdatedAt,
    title: '  Интервью 1  ',
  })
  assert.equal(updated.id, 'm1')
})

test('A-P3-2: round2 и computeSprintCapacity выполняют точное half-up округление (1.125 -> 1.13)', () => {
  const summary = sprintsMod.computeSprintCapacity({
    capacity_unit: 'hours',
    capacity_limit: null,
    team_availability: {
      members: [
        { user_id: 'u1', hours: 1.005 },
        { user_id: 'u2', hours: 0.12 },
      ],
      reserve_hours: 1.005,
      notes: '',
    },
    items: [
      { id: 'b1', estimate_hours: 2.675, story_points: null },
    ],
  })

  assert.equal(summary.raw_member_hours, 1.13)
  assert.equal(summary.reserve_hours, 1.01)
  assert.equal(summary.available_hours, 0.12)
  assert.equal(summary.planned_total, 2.68)

  const halfUp = sprintsMod.computeSprintCapacity({
    capacity_unit: 'hours',
    capacity_limit: null,
    team_availability: {
      members: [{ user_id: 'u1', hours: 1.125 }],
      reserve_hours: 0,
      notes: '',
    },
    items: [],
  })
  assert.equal(halfUp.raw_member_hours, 1.13)
  assert.equal(halfUp.available_hours, 1.13)
})

test('A-P2-10: sprintsApi.start и complete передают опциональный ?expected_version и прокидывают sprint.version из useWorkspacePlanning', async () => {
  clientMod.setAccessToken('jwt-sprint')
  const baseSprint = {
    id: 's1',
    project_id: 'p1',
    number: 1,
    title: 'Спринт 1',
    status: 'active',
    goal: 'Цель',
    start_date: '2026-12-17',
    end_date: '2026-12-24',
    team_availability: { members: [], reserve_hours: 0, notes: '' },
    capacity_unit: 'hours',
    capacity_limit: 10,
    implementation_plan: [],
    definition_of_done: '',
    version: 4,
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
    created_at: '2026-12-17T00:00:00Z',
    updated_at: '2026-12-17T00:00:00Z',
    items: [],
  }

  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/projects/p1/sprints/s1/start?expected_version=3')
    assert.equal(init.method, 'POST')
    return jsonResponse(baseSprint)
  })
  const started = await sprintsMod.sprintsApi.start('p1', 's1', 3)
  assert.equal(started.status, 'active')

  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/projects/p1/sprints/s1/complete?expected_version=4')
    assert.equal(init.method, 'POST')
    return jsonResponse({ ...baseSprint, status: 'completed', version: 5 })
  })
  const completed = await sprintsMod.sprintsApi.complete('p1', 's1', 4)
  assert.equal(completed.status, 'completed')

  mockFetch(url => {
    assert.equal(url, '/api/v1/projects/p1/sprints/s1/start')
    return jsonResponse(baseSprint)
  })
  await sprintsMod.sprintsApi.start('p1', 's1')

  const planningSrc = readSrc('workspace/hooks/useWorkspacePlanning.ts')
  assert.match(planningSrc, /sprintsApi\.start\(projectId,\s*sprintId,\s*currentVersion\)/)
  assert.match(planningSrc, /sprintsApi\.complete\(projectId,\s*sprintId,\s*currentVersion\)/)
})

test('A-P1-5: filterTeamAvailabilityMembers удаляет ушедших участников при сохранении team_availability', () => {
  assert.equal(typeof planningHookMod.filterTeamAvailabilityMembers, 'function')
  const filtered = planningHookMod.filterTeamAvailabilityMembers(
    {
      members: [
        { user_id: 'u1', hours: 8 },
        { user_id: 'u-removed', hours: 12 },
        { user_id: 'u2', hours: 6 },
      ],
      reserve_hours: 2,
      notes: 'Заметка',
    },
    [{ user_id: 'u1' }, { user_id: 'u2' }],
  )
  assert.deepEqual(filtered, {
    members: [
      { user_id: 'u1', hours: 8 },
      { user_id: 'u2', hours: 6 },
    ],
    reserve_hours: 2,
    notes: 'Заметка',
  })
  const planningSrc = readSrc('workspace/hooks/useWorkspacePlanning.ts')
  assert.match(planningSrc, /filterTeamAvailabilityMembers\(candidate\.team_availability,\s*membersRef\.current\)/)
})

test('A-P2-3: FailedSendSnapshot сохраняет полный снимок и retryLastSend повторяет его после смены спринта/поля/стиля/источников', () => {
  assert.equal(typeof trainerHookMod.buildFailedSendSnapshot, 'function')
  assert.equal(typeof trainerHookMod.toRetrySendArgs, 'function')

  const snapshot = trainerHookMod.buildFailedSendSnapshot({
    text: 'Собери спринт',
    mode: 'sprint',
    activeField: 'goal',
    targetId: 'sprint-1',
    style: 'autonomous',
    sourceIds: ['M01', 'M02'],
    dialogId: 'dialog-1',
    clientMessageId: 'cm-1',
    preserveComposer: false,
  })
  assert.deepEqual(snapshot, {
    text: 'Собери спринт',
    mode: 'sprint',
    activeField: 'goal',
    targetId: 'sprint-1',
    style: 'autonomous',
    sourceIds: ['M01', 'M02'],
    dialogId: 'dialog-1',
    clientMessageId: 'cm-1',
    topic: undefined,
    preserveComposer: false,
    statusNotice: undefined,
  })

  const retryArgs = trainerHookMod.toRetrySendArgs(snapshot)
  assert.equal(retryArgs.text, 'Собери спринт')
  assert.deepEqual(retryArgs.quickReplySourceIds, ['M01', 'M02'])
  assert.equal(retryArgs.useOriginalSources, true)
  assert.deepEqual(retryArgs.override, {
    mode: 'sprint',
    activeField: 'goal',
    targetId: 'sprint-1',
    style: 'autonomous',
    dialogId: 'dialog-1',
    clientMessageId: 'cm-1',
    preserveComposer: false,
    statusNotice: undefined,
  })

  const hookSrc = readSrc('workspace/hooks/useWorkspaceTrainer.ts')
  assert.match(hookSrc, /export interface FailedSendSnapshot/)
  assert.match(hookSrc, /override\?\.dialogId/)
  assert.match(hookSrc, /override\?\.clientMessageId/)

  const panelSrc = readSrc('workspace/TrainerPanel.tsx')
  assert.match(panelSrc, /if\s*\(\s*state\.canRetrySend\s*\)\s*\{\s*void actions\.retryLastSend\(\)/)
})

test('A-P2-8: клик по быстрому ответу отправляет его независимо и не перезаписывает/не очищает textarea и выбранные источники', () => {
  assert.equal(typeof trainerHookMod.shouldPreserveComposerOnSend, 'function')

  assert.equal(trainerHookMod.shouldPreserveComposerOnSend({}), false)
  assert.equal(trainerHookMod.shouldPreserveComposerOnSend({ quickReplySourceIds: ['R01'] }), true)
  assert.equal(trainerHookMod.shouldPreserveComposerOnSend({ quickReplySourceIds: [] }), true)
  assert.equal(trainerHookMod.shouldPreserveComposerOnSend({ topic: 'idea' }), true)
  assert.equal(trainerHookMod.shouldPreserveComposerOnSend({ override: { preserveComposer: true } }), true)
  assert.equal(trainerHookMod.shouldPreserveComposerOnSend({ override: { preserveComposer: false }, quickReplySourceIds: ['M01'] }), false)

  const trainerSrc = readSrc('workspace/Trainer.tsx')
  assert.match(trainerSrc, /function sendQuickReply[\s\S]*?preserveComposer:\s*true/)

  const hookSrc = readSrc('workspace/hooks/useWorkspaceTrainer.ts')
  assert.doesNotMatch(hookSrc, /if \(!override && \(!draft\.trim\(\) \|\| quickReplySourceIds !== undefined\)\) changeDraft\(text\)/)
  assert.doesNotMatch(hookSrc, /if \(!override && quickReplySourceIds !== undefined\) \{\s*setMaterialIds/)
  assert.match(hookSrc, /if \(!preserveComposer\)/)
})

test('A-P1-6: реестр popstate сбрасывает отложенные правки, а unmount flush не вызывает setState после размонтирования', async () => {
  assert.equal(typeof routerMod.registerPopstateFlush, 'function')
  assert.equal(typeof routerMod.flushBeforePopstate, 'function')
  assert.equal(typeof layoutHookMod.flushPendingWorkspaceOnUnmount, 'function')
  assert.equal(typeof planningHookMod.flushPendingReviewsOnUnmount, 'function')

  let flushedCount = 0
  const unregisterOk = routerMod.registerPopstateFlush(async () => {
    flushedCount += 1
  })
  const unregisterErr = routerMod.registerPopstateFlush(async () => {
    throw new Error('offline')
  })
  await routerMod.flushBeforePopstate()
  assert.equal(flushedCount, 1)
  unregisterOk()
  unregisterErr()

  let unmounted = false
  let timerCleared = false
  let workspaceFlushed = 0
  const didFlushWorkspace = layoutHookMod.flushPendingWorkspaceOnUnmount({
    hasChanges: true,
    hasInFlight: false,
    clearTimer: () => { timerCleared = true },
    markUnmounted: () => { unmounted = true },
    flush: async () => { workspaceFlushed += 1 },
  })
  assert.equal(didFlushWorkspace, true)
  assert.equal(unmounted, true)
  assert.equal(timerCleared, true)
  assert.equal(workspaceFlushed, 1)

  const timers = new Map([['rev-1', 123]])
  const prevWindow = globalThis.window
  let clearedTimerId = null
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      clearTimeout: id => { clearedTimerId = id },
    },
  })
  try {
    let reviewsUnmounted = false
    const persistedIds = []
    const review = { id: 'rev-1', summary: 'Правка < 450мс' }
    const count = planningHookMod.flushPendingReviewsOnUnmount({
      timers,
      pending: new Map([['rev-1', review]]),
      inFlight: new Map(),
      markUnmounted: () => { reviewsUnmounted = true },
      persist: async item => {
        persistedIds.push(item.id)
        return item
      },
    })
    assert.equal(count, 1)
    assert.equal(reviewsUnmounted, true)
    assert.equal(clearedTimerId, 123)
    assert.equal(timers.size, 0)
    assert.deepEqual(persistedIds, ['rev-1'])
  } finally {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWindow })
  }

  const ctxSrc = readSrc('workspace/WorkspaceContext.tsx')
  assert.match(ctxSrc, /registerPopstateFlush\(/)
  const layoutSrc = readSrc('workspace/hooks/useWorkspaceLayout.ts')
  assert.match(layoutSrc, /if\s*\(\s*mountedRef\.current\s*\)\s*setWorkspaceError/)
})

test('A-P2-12: ArtifactHistory использует listSeqRef и AbortController в loadMore() со сбросом на смену модуля/перезагрузку/unmount', () => {
  const historySrc = readSrc('workspace/ArtifactHistory.tsx')
  assert.match(historySrc, /const listSeqRef = useRef\(0\)/)
  assert.match(historySrc, /const loadMoreAbortRef = useRef<AbortController \| null>\(null\)/)
  assert.match(historySrc, /async function loadMore\(\)[\s\S]*?const seq = listSeqRef\.current[\s\S]*?signal:\s*controller\.signal[\s\S]*?seq !== listSeqRef\.current/)
  assert.match(historySrc, /function reset\(next: ArtifactModule\)[\s\S]*?listSeqRef\.current \+= 1[\s\S]*?loadMoreAbortRef\.current\?\.abort\(\)/)
})

test('A-P1-7: updateSession и App проверяют authEpochRef, user.id и токен при смене аккаунта A -> B', async () => {
  assert.equal(typeof appMod.canApplySessionMutation, 'function')
  assert.equal(
    appMod.canApplySessionMutation({
      boundEpoch: 1,
      currentEpoch: 1,
      boundUserId: 'uA',
      currentUserId: 'uA',
      nextUserId: 'uA',
      hasToken: true,
    }),
    true,
  )
  assert.equal(
    appMod.canApplySessionMutation({
      boundEpoch: 1,
      currentEpoch: 2,
      boundUserId: 'uA',
      currentUserId: 'uB',
      nextUserId: 'uA',
      hasToken: true,
    }),
    false,
  )
  assert.equal(
    appMod.canApplySessionMutation({
      boundEpoch: 1,
      currentEpoch: 1,
      boundUserId: 'uA',
      currentUserId: 'uA',
      nextUserId: 'uB',
      hasToken: true,
    }),
    false,
  )

  // Запоздалый ответ updateProfile для аккаунта A после входа в аккаунт B не затирает JWT B
  clientMod.setAccessToken('jwt-A')
  mockFetch(() => {
    clientMod.setAccessToken('jwt-B')
    return jsonResponse({
      access_token: 'jwt-A-new',
      token_type: 'bearer',
      user: { id: 'uA', name: 'User A', email: 'a@urfu.ru', created_at: '2026-12-17T00:00:00Z' },
    })
  })
  await accountMod.accountApi.updateProfile({ name: 'Updated A' }, { expectedUserId: 'uA', expectedToken: 'jwt-A' })
  assert.equal(clientMod.getAccessToken(), 'jwt-B')

  const appSrc = readSrc('App.tsx')
  assert.match(appSrc, /authEpochRef/)
  assert.match(appSrc, /canApplySessionMutation/)
  const settingsSrc = readSrc('AccountSettingsModal.tsx')
  assert.match(settingsSrc, /profileIdRef/)
  assert.match(settingsSrc, /getAccessToken\(\) !== updated\.access_token/)
})

test('A-P2-11: обработчик storage в App.tsx читает токен из localStorage через readStoredAccessToken() и не вызывает clearAccessToken/clearSession', () => {
  assert.equal(typeof clientMod.readStoredAccessToken, 'function')
  assert.equal(appMod.readStoredAccessToken, clientMod.readStoredAccessToken)
  localStore.set(clientMod.TOKEN_STORAGE_KEY, '  jwt-fresh  ')
  assert.equal(clientMod.readStoredAccessToken(), '  jwt-fresh  ')
  assert.equal(clientMod.getAccessToken(), '  jwt-fresh  ')
  localStore.delete(clientMod.TOKEN_STORAGE_KEY)
  assert.equal(clientMod.readStoredAccessToken(), null)
  assert.equal(clientMod.getAccessToken(), null)

  // Даже если localStorage уже обновился, readStoredAccessToken() не затирает его обратно
  localStore.set(clientMod.TOKEN_STORAGE_KEY, 'jwt-tab-2')
  assert.equal(clientMod.readStoredAccessToken(), 'jwt-tab-2')
  assert.equal(localStore.get(clientMod.TOKEN_STORAGE_KEY), 'jwt-tab-2')

  const appSrc = readSrc('App.tsx')
  const storageBlock = appSrc.match(/function onStorage\(event: StorageEvent\) \{[\s\S]*?\n {4}\}/)?.[0]
  assert.ok(storageBlock)
  assert.doesNotMatch(storageBlock, /clearSession|clearAccessToken/)
  assert.match(storageBlock, /readStoredAccessToken\(\)/)
})

test('A-P2-13: маршрут /invite#token сохраняется в sessionStorage (df_pending_invite_route) через Login -> Registration и очищается после onComplete', () => {
  assert.equal(routerMod.PENDING_INVITE_ROUTE_KEY, 'df_pending_invite_route')
  assert.equal(typeof routerMod.savePendingInviteRoute, 'function')
  assert.equal(typeof routerMod.readPendingInviteRoute, 'function')
  assert.equal(typeof routerMod.consumePendingInviteRoute, 'function')

  const invitePath = '/invite#AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde'
  routerMod.savePendingInviteRoute('/projects')
  assert.equal(sessionStore.get('df_pending_invite_route'), undefined)

  routerMod.savePendingInviteRoute(invitePath)
  assert.equal(sessionStore.get('df_pending_invite_route'), invitePath)
  assert.equal(routerMod.readPendingInviteRoute(), invitePath)
  assert.equal(routerMod.consumePendingInviteRoute(), invitePath)
  assert.equal(sessionStore.get('df_pending_invite_route'), undefined)

  const loginSrc = readSrc('Login.tsx')
  assert.match(loginSrc, /savePendingInviteRoute/)
  const regSrc = readSrc('Registration.tsx')
  assert.match(regSrc, /consumePendingInviteRoute/)
  const appSrc = readSrc('App.tsx')
  assert.match(appSrc, /savePendingInviteRoute/)
})

test('A-P1-8: Registration скрывает invite_code по умолчанию и открывает/фокусирует поле при REGISTRATION_INVITE_REQUIRED / INVALID', () => {
  const defaultHtml = renderToStaticMarkup(createElement(registrationMod.Registration, { profile: null, onComplete: () => {} }))
  assert.doesNotMatch(defaultHtml, /id="invite_code"/)
  assert.doesNotMatch(defaultHtml, /Код приглашения/)

  assert.equal(typeof registrationMod.isRegistrationInviteError, 'function')
  assert.equal(
    registrationMod.isRegistrationInviteError(new clientMod.ApiError(403, 'REGISTRATION_INVITE_REQUIRED', 'Нужен код')),
    true,
  )
  assert.equal(
    registrationMod.isRegistrationInviteError(new clientMod.ApiError(403, 'REGISTRATION_INVITE_INVALID', 'Неверный код')),
    true,
  )
  assert.equal(
    registrationMod.isRegistrationInviteError(new clientMod.ApiError(403, 'REGISTRATION_DOMAIN_NOT_ALLOWED', 'Домен')),
    false,
  )

  const regSrc = readSrc('Registration.tsx')
  assert.match(regSrc, /id="invite_code"/)
  assert.match(regSrc, /autoComplete="off"/)
  assert.match(regSrc, /invite_code:/)
  assert.match(regSrc, /getElementById\('invite_code'\)\?\.focus\(\)/)
})
