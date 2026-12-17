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
  clientMod,
  accountMod,
  backlogMod,
  appMod,
  saveQueueMod,
  trainerHookMod,
  trainerMod,
  workspaceCtxMod,
  searchMod,
  trainerPanelMod,
] = await Promise.all([
  load('api/client.ts'),
  load('api/account.ts'),
  load('api/backlog.ts'),
  load('App.tsx'),
  load('workspace/useSaveQueue.ts'),
  load('workspace/hooks/useWorkspaceTrainer.ts'),
  load('api/trainer.ts'),
  load('workspace/WorkspaceContext.tsx'),
  load('workspace/WorkspaceSearch.tsx'),
  load('workspace/TrainerPanel.tsx'),
])

beforeEach(() => {
  storage.clear()
  fetchQueue = []
  fetchCalls = []
  clientMod.clearAccessToken()
  clientMod.setUnauthorizedHandler(null)
})

test('P1-2: unmount с активным debounceTimer сбрасывает таймер и сохраняет незакоммиченные правки без setState после размонтирования', async () => {
  assert.equal(typeof saveQueueMod.runUnmountDebounceFlush, 'function')

  let cleared = false
  let aborted = false
  let unmounted = false
  let flushedId = null
  let setStateCalledAfterUnmount = false

  const flushed = saveQueueMod.runUnmountDebounceFlush({
    hasTimer: true,
    pendingId: 4,
    reloadEpoch: 1,
    hasInFlight: false,
    clearTimer: () => { cleared = true },
    abortLoad: () => { aborted = true },
    markUnmounted: () => { unmounted = true },
    flushPending: async id => {
      flushedId = id
      if (!unmounted) setStateCalledAfterUnmount = true
    },
  })

  await Promise.resolve()
  assert.equal(flushed, true)
  assert.equal(cleared, true)
  assert.equal(aborted, true)
  assert.equal(unmounted, true)
  assert.equal(flushedId, 4)
  assert.equal(setStateCalledAfterUnmount, false)

  // Без активного таймера повторный flush не запускается
  let secondFlush = false
  const skipped = saveQueueMod.runUnmountDebounceFlush({
    hasTimer: false,
    pendingId: 4,
    reloadEpoch: 1,
    hasInFlight: false,
    clearTimer: () => {},
    abortLoad: () => {},
    markUnmounted: () => {},
    flushPending: async () => { secondFlush = true },
  })
  assert.equal(skipped, false)
  assert.equal(secondFlush, false)

  const artifactsSrc = readSrc('workspace/hooks/useWorkspaceArtifacts.ts')
  assert.match(artifactsSrc, /mountedRef\.current/)
})

test('P1-3: updateSession не воскрешает сессию после logout/смены токена, accountApi.logout вызывает POST /auth/logout best-effort, App.tsx слушает storage', async () => {
  // 1) updateSession при сбросе токена во время запроса
  clientMod.setAccessToken('jwt-before')
  let resolvePatch
  mockFetch(() => new Promise(resolve => { resolvePatch = resolve }))
  const patchPromise = accountMod.accountApi.updateProfile({ name: 'Обновлённое' })
  // Пользователь вышел до ответа сервера
  accountMod.accountApi.clearSession()
  assert.equal(clientMod.getAccessToken(), null)
  resolvePatch(jsonResponse({
    access_token: 'jwt-resurrected',
    token_type: 'bearer',
    user: { id: 'u1', name: 'Обновлённое', email: 'u@example.com', email_verified: true, is_admin: false },
  }))
  await patchPromise
  assert.equal(clientMod.getAccessToken(), null)

  // 2) updateSession при замене токена другим пользователем во время запроса
  clientMod.setAccessToken('jwt-user-a')
  let resolvePw
  mockFetch(() => new Promise(resolve => { resolvePw = resolve }))
  const pwPromise = accountMod.accountApi.changePassword({ current_password: 'old', new_password: 'new-password' })
  clientMod.setAccessToken('jwt-user-b')
  resolvePw(jsonResponse({
    access_token: 'jwt-user-a-new',
    token_type: 'bearer',
    user: { id: 'u1', name: 'A', email: 'a@example.com', email_verified: true, is_admin: false },
  }))
  await pwPromise
  assert.equal(clientMod.getAccessToken(), 'jwt-user-b')

  // 3) accountApi.logout() -> POST /auth/logout (204) и очистка токена
  assert.equal(typeof accountMod.accountApi.logout, 'function')
  clientMod.setAccessToken('jwt-logout')
  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/auth/logout')
    assert.equal(init.method, 'POST')
    assert.equal(init.headers.Authorization, 'Bearer jwt-logout')
    return new Response(null, { status: 204 })
  })
  await accountMod.accountApi.logout()
  assert.equal(clientMod.getAccessToken(), null)

  // 4) accountApi.logout() best-effort при сетевой ошибке
  clientMod.setAccessToken('jwt-offline')
  mockFetch(() => Promise.reject(new TypeError('Failed to fetch')))
  await accountMod.accountApi.logout()
  assert.equal(clientMod.getAccessToken(), null)

  // 5) App.tsx: explicit logout вызывает accountApi.logout() и storage listener сбрасывает сессию
  assert.equal(typeof appMod.resolveAuthStorageAction, 'function')
  assert.equal(appMod.resolveAuthStorageAction({ key: clientMod.TOKEN_STORAGE_KEY, newValue: null }), 'logout')
  assert.equal(appMod.resolveAuthStorageAction({ key: null, newValue: null }), 'logout')
  assert.equal(appMod.resolveAuthStorageAction({ key: clientMod.TOKEN_STORAGE_KEY, newValue: 'jwt-2' }), 'reload')
  assert.equal(appMod.resolveAuthStorageAction({ key: 'other.key', newValue: null }), 'ignore')

  const appSrc = readSrc('App.tsx')
  assert.match(appSrc, /accountApi\.logout\(\)/)
  assert.match(appSrc, /window\.addEventListener\('storage',\s*onStorage\)/)
})

test('P2-FE-1: 504 на first-message не сбрасывает dialog_id и clientMessageId, повтор не создаёт дубль диалога', async () => {
  assert.equal(typeof trainerHookMod.shouldResetFailedFirstDialog, 'function')

  // 504, 502, 500, 429, 409 и LLM_TIMEOUT не должны сбрасывать pendingNewDialogId/clientMessageId
  assert.equal(trainerHookMod.shouldResetFailedFirstDialog(new clientMod.ApiError(504, 'INTERNAL_ERROR', 'Timeout')), false)
  assert.equal(trainerHookMod.shouldResetFailedFirstDialog(new clientMod.ApiError(502, 'INTERNAL_ERROR', 'Bad Gateway')), false)
  assert.equal(trainerHookMod.shouldResetFailedFirstDialog(new clientMod.ApiError(429, 'LLM_BUSY', 'Busy')), false)
  assert.equal(trainerHookMod.shouldResetFailedFirstDialog(new clientMod.ApiError(409, 'DIALOG_ALREADY_EXISTS', 'Exists')), false)
  assert.equal(trainerHookMod.shouldResetFailedFirstDialog(new clientMod.ApiError(0, 'LLM_TIMEOUT', 'Timeout')), false)
  // Детерминированные 4xx-отказы (400/422) сбрасывают первый диалог
  assert.equal(trainerHookMod.shouldResetFailedFirstDialog(new clientMod.ApiError(422, 'VALIDATION_ERROR', 'Invalid')), true)

  // E2E проверка recovery: 504 на first-message -> повтор с тем же dialog_id и client_message_id -> 409 DIALOG_ALREADY_EXISTS -> история
  clientMod.setAccessToken('jwt-first-504')
  const stableDialogId = '00000000-0000-4000-8000-000000000504'
  const stableClientMsgId = 'cm-first-504'
  const payload = {
    dialog_id: stableDialogId,
    client_message_id: stableClientMsgId,
    content: 'Первый запрос',
    mode: 'ikr',
    module_type: 'ikr',
  }

  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/projects/p1/dialogs/first-message')
    assert.equal(JSON.parse(init.body).client_message_id, stableClientMsgId)
    return jsonResponse({ error: { code: 'INTERNAL_ERROR', message: 'Gateway Timeout' } }, 504)
  })
  await assert.rejects(
    () => trainerMod.sendTurnWithRecovery({ projectId: 'p1', dialogId: stableDialogId, isFirst: true, payload }),
    err => err instanceof clientMod.ApiError && err.status === 504,
  )

  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/projects/p1/dialogs/first-message')
    const sent = JSON.parse(init.body)
    assert.equal(sent.dialog_id, stableDialogId)
    assert.equal(sent.client_message_id, stableClientMsgId)
    return jsonResponse({ error: { code: 'DIALOG_ALREADY_EXISTS', message: 'Уже создан' } }, 409)
  })
  mockFetch(url => {
    assert.equal(url, `/api/v1/projects/p1/dialogs/${stableDialogId}`)
    return jsonResponse({
      id: stableDialogId,
      title: 'Первый запрос',
      module_type: 'ikr',
      turns: [{
        user_message: {
          id: 'u1',
          client_message_id: stableClientMsgId,
          author_user_id: 'user-1',
          author_name: 'Анна',
          content: 'Первый запрос',
          mode: 'ikr',
          material_ids: [],
          created_at: '2026-12-17T00:00:00Z',
        },
        assistant_message: {
          id: 'a1',
          turn_id: 't1',
          reply_to_id: 'u1',
          reply: 'Ответ на первый запрос',
          questions: [],
          quick_replies: [],
          cited_source_ids: [],
          evidence_quotes: [],
          agent_steps: [],
          draft: null,
          created_at: '2026-12-17T00:00:01Z',
        },
        run_status: 'succeeded',
      }],
    })
  })
  const recovered = await trainerMod.sendTurnWithRecovery({
    projectId: 'p1',
    dialogId: stableDialogId,
    isFirst: true,
    payload,
  })
  assert.equal(recovered.id, stableDialogId)
  assert.equal(recovered.turns.length, 1)
})

test('P2-FE-2: при abort/cancel отправки кэш диалога инвалидируется и удаляется для перезагрузки с сервера', () => {
  assert.equal(typeof trainerHookMod.evictDialogFromCache, 'function')
  assert.equal(typeof trainerHookMod.isAbortError, 'function')

  const initialCache = {
    d1: { id: 'd1', title: 'Диалог 1', messages: [] },
    d2: { id: 'd2', title: 'Диалог 2', messages: [] },
  }
  const afterEvict = trainerHookMod.evictDialogFromCache(initialCache, 'd1')
  assert.equal('d1' in afterEvict, false)
  assert.equal('d2' in afterEvict, true)
  assert.equal(trainerHookMod.evictDialogFromCache(afterEvict, 'd1'), afterEvict)

  assert.equal(trainerHookMod.isAbortError(new DOMException('Aborted', 'AbortError')), true)
  assert.equal(trainerHookMod.isAbortError(new Error('Network')), false)

  const hookSrc = readSrc('workspace/hooks/useWorkspaceTrainer.ts')
  assert.match(hookSrc, /evictDialogFromCache/)
})

test('P2-FE-3: ошибка flushPendingSaves / flushAllEditors не блокирует выход пользователя (logout)', async () => {
  assert.equal(typeof workspaceCtxMod.createGuardedNavigation, 'function')

  let logoutCalls = 0
  let errorMessages = []
  let leaving = false

  const guardedLogout = workspaceCtxMod.createGuardedNavigation({
    action: () => { logoutCalls += 1 },
    flush: async () => { throw new Error('Persistent 500 autosave failure') },
    isMounted: () => true,
    isLeaving: () => leaving,
    setLeaving: value => { leaving = value },
    onError: msg => {
      if (msg) errorMessages.push(msg)
    },
    bestEffort: true,
  })

  await guardedLogout()
  assert.equal(logoutCalls, 1)
  assert.equal(leaving, false)
  assert.deepEqual(errorMessages, [])

  // Обычная навигация по проектам при ошибке сохранения по-прежнему блокируется и показывает ошибку
  let navCalls = 0
  const guardedProjectNav = workspaceCtxMod.createGuardedNavigation({
    action: () => { navCalls += 1 },
    flush: async () => { throw new Error('Autosave failed') },
    isMounted: () => true,
    isLeaving: () => leaving,
    setLeaving: value => { leaving = value },
    onError: msg => {
      if (msg) errorMessages.push(msg)
    },
  })
  await guardedProjectNav()
  assert.equal(navCalls, 0)
  assert.equal(errorMessages.length, 1)
})

test('P3-3: WorkspaceSearch отфильтровывает устаревшие серверные результаты по текущему query/projectId и хранит монотонный requestId', () => {
  assert.equal(typeof searchMod.selectCurrentServerHits, 'function')

  const hit = {
    kind: 'artifact',
    id: 'art-1',
    title: 'smarter',
    project_id: 'p1',
    project_title: 'Проект',
    onboarding_completed: true,
    snippet: 'Квантовый отклик',
    field_key: 'measurable',
  }

  assert.deepEqual(
    searchMod.selectCurrentServerHits({ projectId: 'p1', query: 'кван', items: [hit] }, 'p1', 'кван'),
    [hit],
  )
  // Запрос изменился (пользователь допечатал или ввёл другой запрос) -> старые hits не возвращаются
  assert.deepEqual(
    searchMod.selectCurrentServerHits({ projectId: 'p1', query: 'кван', items: [hit] }, 'p1', 'бэклог'),
    [],
  )
  // Сменился проект -> старые hits не возвращаются
  assert.deepEqual(
    searchMod.selectCurrentServerHits({ projectId: 'p1', query: 'кван', items: [hit] }, 'p2', 'кван'),
    [],
  )
  // Короткий запрос < 2 символов -> пусто
  assert.deepEqual(
    searchMod.selectCurrentServerHits({ projectId: 'p1', query: 'к', items: [hit] }, 'p1', 'к'),
    [],
  )

  const searchSrc = readSrc('workspace/WorkspaceSearch.tsx')
  assert.match(searchSrc, /requestIdRef/)
})

test('P3-4: TrainerPanel ставит inert на .trainer-chat при открытом overlay истории на узкой/компактной панели', () => {
  assert.ok(workspaceCtxMod.WorkspaceContext, 'WorkspaceContext должен быть экспортирован для проверки TrainerPanel')

  const makeCtx = (historyOpen, isCompactViewport) => ({
    state: {
      profile: { id: 'u1', name: 'Анна', email: 'a@example.com', email_verified: true, is_admin: false },
      project: {
        id: 'p1',
        title: 'Проект',
        description: '',
        onboarding_completed: true,
        onboarding: { idea_summary: '', needs_idea_help: false, team_info: '', experience_level: '' },
        backlog_version: 1,
        created_at: '2026-12-10T00:00:00Z',
        updated_at: '2026-12-10T00:00:00Z',
      },
      historyOpen,
      isMobile: isCompactViewport,
      isCompactViewport,
      dialogs: [],
      trainerDialogSummary: undefined,
      trainerDialog: undefined,
      draft: '',
      draftMode: 'general',
      materials: [],
      materialIds: [],
      draftErrors: {},
      staleDrafts: {},
      draftOperations: new Map(),
      pendingDialog: undefined,
      chatStatusNotice: '',
      trainerMode: 'general',
      trainerStyle: 'coach',
      activeField: null,
      trainerReviewTargetId: null,
      teamReviews: [],
      chatError: '',
      sendError: undefined,
      canRetrySend: false,
      layout: { panels: [{ id: 'left', tabs: ['trainer'], active: 'trainer' }], focused: 'left', maximized: null, visited: [], theorySeen: [] },
      tabsAtLimit: false,
    },
    actions: {
      setHistoryOpen: () => {},
      closeHistory: () => {},
      selectDialog: () => {},
      setResearchTab: () => {},
      openTool: () => {},
      setSprintsTab: () => {},
      dispatchLayout: () => {},
      setActiveField: () => {},
      setTrainerStyle: () => {},
      setDraft: () => {},
      setMaterialIds: () => {},
      send: async () => {},
      retryLastSend: async () => {},
      applyDraft: async () => {},
      dismissDraft: async () => {},
      rebuildDraft: async () => {},
    },
    meta: {
      trainerChat: { current: null },
      historyHandle: { current: null },
      historyClose: { current: null },
    },
  })

  const overlayOpenHtml = renderToStaticMarkup(
    createElement(
      workspaceCtxMod.WorkspaceContext,
      { value: makeCtx(true, true) },
      createElement(trainerPanelMod.TrainerPanel),
    ),
  )
  assert.match(overlayOpenHtml, /<div class="trainer-chat" inert="">/)

  const wideOpenHtml = renderToStaticMarkup(
    createElement(
      workspaceCtxMod.WorkspaceContext,
      { value: makeCtx(true, false) },
      createElement(trainerPanelMod.TrainerPanel),
    ),
  )
  assert.doesNotMatch(wideOpenHtml, /<div class="trainer-chat" inert="">/)

  const overlayClosedHtml = renderToStaticMarkup(
    createElement(
      workspaceCtxMod.WorkspaceContext,
      { value: makeCtx(false, true) },
      createElement(trainerPanelMod.TrainerPanel),
    ),
  )
  assert.doesNotMatch(overlayClosedHtml, /<div class="trainer-chat" inert="">/)
})

test('Task 8: backlogApi.remove передаёт опциональный expected_version в query string и сохраняет обратную совместимость', async () => {
  clientMod.setAccessToken('jwt-backlog')

  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/projects/p1/backlog/item-1?expected_version=7')
    assert.equal(init.method, 'DELETE')
    return new Response(null, { status: 204 })
  })
  await backlogMod.backlogApi.remove('p1', 'item-1', 7)

  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/projects/p1/backlog/item-1')
    assert.equal(init.method, 'DELETE')
    return new Response(null, { status: 204 })
  })
  await backlogMod.backlogApi.remove('p1', 'item-1')
})
