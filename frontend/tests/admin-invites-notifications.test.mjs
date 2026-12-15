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

const [clientMod, notificationsMod, inviteMod, adminMod, metricsMod, routerMod] = await Promise.all([
  load('api/client.ts'),
  load('Notifications.tsx'),
  load('ProjectInvite.tsx'),
  load('Admin.tsx'),
  load('AdminMetrics.tsx'),
  load('router.ts'),
])

beforeEach(() => {
  storage.clear()
  fetchQueue = []
  fetchCalls = []
  clientMod.clearAccessToken()
  clientMod.setUnauthorizedHandler(null)
})

test('NotificationsList: рендерит заполненный список, кнопки прочтения, пагинацию и пустое состояние', async () => {
  const { NotificationsList, pageSize, markNotificationRead } = notificationsMod
  const created1 = '2026-12-12T10:15:00.000Z'
  const created2 = '2026-12-11T08:00:00.000Z'
  const items = [
    { id: 'n2', title: 'Защита проектов', text: 'Соберите ссылки до пятницы.', created_at: created1, read: false },
    { id: 'n1', title: 'Старт пилота', text: 'Добро пожаловать в DreamForge.', created_at: created2, read: true },
  ]

  const html = renderToStaticMarkup(createElement(NotificationsList, { items, offset: 0 }))
  assert.match(html, /Защита проектов/)
  assert.match(html, /Старт пилота/)
  assert.ok(html.includes(new Date(created1).toLocaleString('ru-RU')))
  assert.ok(html.includes(new Date(created2).toLocaleString('ru-RU')))
  assert.match(html, /Отметить прочитанным/)
  assert.match(html, /Прочитано/)
  assert.doesNotMatch(html, />Назад</)
  assert.doesNotMatch(html, />Далее</)

  const markingHtml = renderToStaticMarkup(createElement(NotificationsList, {
    items: [items[0]],
    offset: 0,
    markingIds: new Set(['n2']),
  }))
  assert.match(markingHtml, /<button[^>]*disabled=""[^>]*>Отмечаем…<\/button>/)

  const pagedItems = Array.from({ length: pageSize }, (_, idx) => ({
    id: `p-${idx}`,
    title: `Новость ${idx}`,
    text: 'Текст',
    created_at: created1,
    read: idx % 2 === 0,
  }))
  const pagedHtml = renderToStaticMarkup(createElement(NotificationsList, { items: pagedItems, offset: pageSize }))
  assert.match(pagedHtml, />Назад</)
  assert.match(pagedHtml, />Далее</)

  const emptyFirst = renderToStaticMarkup(createElement(NotificationsList, { items: [], offset: 0 }))
  assert.match(emptyFirst, /Пока нет уведомлений/)
  assert.match(emptyFirst, /Здесь появятся объявления DreamForge\./)

  const emptyLater = renderToStaticMarkup(createElement(NotificationsList, { items: [], offset: pageSize }))
  assert.match(emptyLater, /Более ранних уведомлений нет/)

  clientMod.setAccessToken('jwt-member')
  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/notifications/n2/read')
    assert.equal(init.method, 'PUT')
    return new Response(null, { status: 204 })
  })
  await markNotificationRead('n2')
  assert.equal(fetchCalls.length, 1)
})

test('ProjectInvite: проверяет токен, состояние отправки, вступление и ошибку 404 отозванного приглашения', async () => {
  const { ProjectInvite, ProjectInviteView, joinProjectInvite } = inviteMod
  const validToken = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v'
  assert.equal(validToken.length, 43)

  const invalidHtml = renderToStaticMarkup(createElement(ProjectInvite, { token: 'short', onJoin: () => {} }))
  assert.match(invalidHtml, /role="alert"[^>]*>Приглашение недействительно\. Попросите владельца прислать новую ссылку\.</)
  assert.doesNotMatch(invalidHtml, /Вступить в команду/)

  const validHtml = renderToStaticMarkup(createElement(ProjectInvite, { token: validToken, onJoin: () => {} }))
  assert.match(validHtml, /Вступить в команду/)
  assert.doesNotMatch(validHtml, /role="alert"/)

  const busyHtml = renderToStaticMarkup(createElement(ProjectInviteView, { valid: true, busy: true }))
  assert.match(busyHtml, /<button[^>]*disabled=""[^>]*>Вступаем…<\/button>/)

  const errHtml = renderToStaticMarkup(createElement(ProjectInviteView, {
    valid: true,
    busy: false,
    error: 'Приглашение недействительно или истекло',
  }))
  assert.match(errHtml, /role="alert"[^>]*>Приглашение недействительно или истекло</)

  clientMod.setAccessToken('jwt-invitee')
  const joinedProject = {
    id: 'proj-1',
    title: 'Командный проект',
    description: 'Описание',
    onboarding_completed: true,
    created_at: '2026-12-12T10:00:00Z',
    updated_at: '2026-12-12T10:00:00Z',
  }
  mockFetch((url, init) => {
    assert.equal(url, '/api/v1/project-invites/join')
    assert.equal(init.method, 'POST')
    assert.deepEqual(JSON.parse(init.body), { token: validToken })
    return jsonResponse(joinedProject, 200)
  })
  const project = await joinProjectInvite(validToken)
  assert.deepEqual(project, joinedProject)

  mockFetch(() => jsonResponse(
    { error: { code: 'NOT_FOUND', message: 'Приглашение недействительно или истекло' } },
    404,
  ))
  await assert.rejects(
    () => joinProjectInvite(validToken),
    err => err instanceof clientMod.ApiError
      && err.status === 404
      && clientMod.errorMessage(err, 'fallback') === 'Приглашение недействительно или истекло',
  )
})

test('Admin, AnnouncementEditor, AdminMetrics и /admin guard в App.tsx', async () => {
  const { AdminPanelView } = adminMod
  const { AdminMetrics, AnnouncementEditor } = metricsMod

  const forbiddenHtml = renderToStaticMarkup(createElement(AdminPanelView, {
    accounts: null,
    error: 'Требуются права администратора',
  }))
  assert.match(forbiddenHtml, /role="alert"[^>]*>Требуются права администратора</)

  const future = new Date(Date.now() + 86_400_000).toISOString()
  const accounts = [
    {
      id: 'u-admin',
      name: 'Админ',
      email: 'admin@example.com',
      is_admin: true,
      banned_until: null,
      ban_reason: null,
      turns: 2,
      model_requests: 3,
      prompt_tokens: 100,
      completion_tokens: 50,
      measured_turns: 2,
    },
    {
      id: 'u-active',
      name: 'Анна',
      email: 'anna@example.com',
      is_admin: false,
      banned_until: null,
      ban_reason: null,
      turns: 1,
      model_requests: 1,
      prompt_tokens: null,
      completion_tokens: null,
      measured_turns: 0,
    },
    {
      id: 'u-banned',
      name: 'Борис',
      email: 'boris@example.com',
      is_admin: false,
      banned_until: future,
      ban_reason: 'Нарушение правил',
      turns: 0,
      model_requests: 0,
      prompt_tokens: null,
      completion_tokens: null,
      measured_turns: 0,
    },
  ]

  const panelHtml = renderToStaticMarkup(createElement(AdminPanelView, {
    accounts,
    selected: { account: accounts[1], action: 'ban' },
    actionError: 'Укажите причину длиной не менее 3 символов.',
  }))
  assert.match(panelHtml, /Администратор/)
  assert.match(panelHtml, /Активен/)
  assert.match(panelHtml, /Нарушение правил/)
  assert.match(panelHtml, /Разблокировать/)
  assert.match(panelHtml, /Временная блокировка · anna@example\.com/)
  assert.match(panelHtml, /Заблокировать/)
  assert.match(panelHtml, /Удалить/)
  assert.match(panelHtml, /Укажите причину длиной не менее 3 символов\./)

  const editorHtml = renderToStaticMarkup(createElement(AnnouncementEditor))
  assert.match(editorHtml, /Объявление для всех пользователей/)
  assert.match(editorHtml, /Заголовок/)
  assert.match(editorHtml, /Текст объявления/)
  assert.match(editorHtml, /Опубликовать/)

  const metricsHtml = renderToStaticMarkup(createElement(AdminMetrics))
  assert.match(metricsHtml, /Активность и GigaChat/)
  assert.match(metricsHtml, /14 дней/)
  assert.match(metricsHtml, /Загрузка…/)

  const { AdminMetricsContent } = metricsMod
  assert.equal(typeof AdminMetricsContent, 'function')
  const metricsContentHtml = renderToStaticMarkup(createElement(AdminMetricsContent, {
    metrics: {
      timezone: 'Asia/Yekaterinburg',
      build_sha: 'a29fa1e',
      llm_model: 'GigaChat-2-Pro',
      retained_projects_created: 3,
      retained_projects_total: 5,
      days: [],
      errors_by_code: {},
    },
  }))
  assert.match(metricsContentHtml, /Сборка:/)
  assert.match(metricsContentHtml, /a29fa1e/)
  assert.match(metricsContentHtml, /Модель ИИ:/)
  assert.match(metricsContentHtml, /GigaChat-2-Pro/)

  assert.deepEqual(routerMod.parseRoute('/admin', ''), { name: 'admin' })
  const appSource = readFileSync(join(root, 'src', 'App.tsx'), 'utf8')
  assert.match(appSource, /if\s*\(\s*route\.name\s*===\s*'admin'\s*\)\s*\{[\s\S]*sessionUser\.is_admin[\s\S]*Требуются права администратора/)
})

test('Admin: разделяет вкладки Наблюдение/Действия и различает нулевые токены и отсутствие замера', () => {
  const { AdminPanelView } = adminMod
  const { AdminMetricsContent, formatTokenUsageCell } = metricsMod

  assert.deepEqual(formatTokenUsageCell(0, 0, 2, 2), {
    primary: '0 / 0',
    secondary: 'Измерено 2 из 2',
    state: 'measured',
  })
  assert.deepEqual(formatTokenUsageCell(null, null, 0, 3), {
    primary: 'Нет замера (до учёта токенов)',
    secondary: 'Измерено 0 из 3',
    state: 'unmeasured',
  })
  assert.deepEqual(formatTokenUsageCell(null, null, 0, 0), {
    primary: '—',
    secondary: 'Запросов не было',
    state: 'empty',
  })

  const observeHtml = renderToStaticMarkup(createElement(AdminPanelView, {
    accounts: [],
    activeTab: 'observe',
  }))
  assert.match(observeHtml, /id="admin-tab-observe"[^>]*aria-selected="true"/)
  assert.match(observeHtml, /id="admin-tab-actions"[^>]*aria-selected="false"/)
  assert.match(observeHtml, /Активность и GigaChat/)
  assert.doesNotMatch(observeHtml, /Объявление для всех пользователей/)
  assert.doesNotMatch(observeHtml, /Аккаунты участников/)

  const accounts = [
    {
      id: 'u-zero',
      name: 'Нулевой',
      email: 'zero@example.com',
      is_admin: false,
      banned_until: null,
      ban_reason: null,
      turns: 2,
      model_requests: 2,
      prompt_tokens: 0,
      completion_tokens: 0,
      measured_turns: 2,
    },
    {
      id: 'u-unmeasured',
      name: 'Старый',
      email: 'legacy@example.com',
      is_admin: false,
      banned_until: null,
      ban_reason: null,
      turns: 3,
      model_requests: 3,
      prompt_tokens: null,
      completion_tokens: null,
      measured_turns: 0,
    },
  ]
  const actionsHtml = renderToStaticMarkup(createElement(AdminPanelView, {
    accounts,
    activeTab: 'actions',
  }))
  assert.match(actionsHtml, /admin-caution-banner/)
  assert.match(actionsHtml, /Объявление для всех пользователей/)
  assert.match(actionsHtml, /0 \/ 0/)
  assert.match(actionsHtml, /Нет замера \(до учёта токенов\)/)
  assert.doesNotMatch(actionsHtml, /Активность и GigaChat/)

  const metricsHtml = renderToStaticMarkup(createElement(AdminMetricsContent, {
    metrics: {
      timezone: 'Asia/Yekaterinburg',
      build_sha: 'b123456',
      llm_model: 'GigaChat-2-Pro',
      retained_projects_created: 1,
      retained_projects_total: 2,
      days: [
        {
          day: '2026-12-14',
          attempts: 2,
          new_requests: 2,
          retries: 0,
          model_requests: 2,
          errors: 0,
          prompt_tokens: 0,
          completion_tokens: 0,
          measured_attempts: 2,
          avg_response_ms: 950,
        },
        {
          day: '2026-12-13',
          attempts: 3,
          new_requests: 3,
          retries: 0,
          model_requests: 3,
          errors: 0,
          prompt_tokens: null,
          completion_tokens: null,
          measured_attempts: 0,
          avg_response_ms: 1100,
        },
        {
          day: '2026-12-12',
          attempts: 0,
          new_requests: 0,
          retries: 0,
          model_requests: 0,
          errors: 0,
          prompt_tokens: null,
          completion_tokens: null,
          measured_attempts: 0,
          avg_response_ms: null,
        },
      ],
      errors_by_code: {},
    },
  }))
  assert.match(metricsHtml, /<div class="admin-table-wrap" tabindex="0" role="region" aria-label="Таблица активности GigaChat">/)
  assert.equal((metricsHtml.match(/<th scope="col">/g) ?? []).length, 6)
  assert.match(metricsHtml, /0 \/ 0/)
  assert.match(metricsHtml, /Нет замера \(до учёта токенов\)/)
  assert.match(metricsHtml, /Запросов не было/)
})
