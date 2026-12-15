import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const vite = await createServer({ root, configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false } })
after(() => vite.close())
const { default: Search, SearchResult, groupSearchResults, hitPath } = await vite.ssrLoadModule('/src/Search.tsx')
const { Field } = await vite.ssrLoadModule('/src/ui.tsx')
const { captureOpener, focusInsideDialog, restoreOpenerFocus } = await vite.ssrLoadModule('/src/dialogFocus.ts')
const { ArtifactHistory } = await vite.ssrLoadModule('/src/workspace/ArtifactHistory.tsx')
const { TeamMembersModal } = await vite.ssrLoadModule('/src/workspace/TeamMembersModal.tsx')
const { AccountSettingsModal } = await vite.ssrLoadModule('/src/AccountSettingsModal.tsx')
const { Backlog } = await vite.ssrLoadModule('/src/workspace/Backlog.tsx')

const hit = { id: 'one', title: 'M01', project_id: 'p 1', project_title: 'Проект', onboarding_completed: true }

test('Результаты ведут к материалу, анализу и задаче после настройки', () => {
  const cases = [
    [{ ...hit, kind: 'material' }, '/projects/p%201?tool=research&amp;item=one&amp;section=materials'],
    [{ ...hit, kind: 'artifact', title: 'research_analysis' }, '/projects/p%201?tool=research&amp;section=analysis'],
    [{ ...hit, kind: 'task' }, '/projects/p%201?tool=backlog&amp;item=one'],
  ]
  for (const [result, path] of cases) {
    const markup = renderToStaticMarkup(createElement(SearchResult, { hit: result }))
    assert.ok(markup.includes(`href="${path}"`), markup)
    assert.ok(!markup.includes('Продолжить настройку проекта'))
  }
})

test('Недоступный результат явно предлагает закончить настройку', () => {
  for (const kind of ['material', 'artifact', 'task']) {
    const incompleteHit = { ...hit, kind, onboarding_completed: false }
    assert.equal(hitPath(incompleteHit), '/projects/p%201/onboarding')
    const markup = renderToStaticMarkup(createElement(SearchResult, { hit: incompleteHit }))
    assert.match(markup, /Онбординг не завершён/)
    assert.match(markup, /завершите настройку проекта/)
    assert.match(markup, /href="\/projects\/p%201\/onboarding">Продолжить настройку проекта/)
    assert.ok(!markup.includes('>M01</a>'))
  }
  assert.equal(hitPath({ ...hit, kind: 'material', onboarding_completed: true }), '/projects/p%201?tool=research&item=one&section=materials')
})

test('Подсказка поля сохраняется при наличии ошибки', () => {
  const markup = renderToStaticMarkup(createElement(Field, { id: 'invite', label: 'Код', 'aria-describedby': 'invite-help', error: 'Ошибка' }))
  assert.match(markup, /aria-describedby="invite-help invite-error"/)
})

test('Возврат к адресу поиска восстанавливает запрос', () => {
  const previousWindow = globalThis.window
  globalThis.window = { history: { state: { dreamforgeSearchQuery: 'напоминание' } } }
  try {
    const markup = renderToStaticMarkup(createElement(Search))
    assert.match(markup, /value="напоминание"/)
    assert.match(markup, /Ищем/)
  } finally {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  }
})

test('dialogFocus: captureOpener возвращает активный элемент и безопасен без DOM', () => {
  assert.equal(captureOpener(), null)
  class FakeElement { focus() {} }
  const active = new FakeElement()
  const prevDoc = globalThis.document
  const prevHtmlEl = globalThis.HTMLElement
  globalThis.HTMLElement = FakeElement
  globalThis.document = { activeElement: active }
  try {
    assert.equal(captureOpener(), active)
    globalThis.document = { activeElement: { notElement: true } }
    assert.equal(captureOpener(), null)
  } finally {
    if (prevDoc === undefined) delete globalThis.document
    else globalThis.document = prevDoc
    if (prevHtmlEl === undefined) delete globalThis.HTMLElement
    else globalThis.HTMLElement = prevHtmlEl
  }
})

test('dialogFocus: focusInsideDialog фокусирует preferred, первый доступный элемент или сам dialog', () => {
  let focused = null
  const makeEl = (opts = {}) => ({
    isConnected: opts.isConnected ?? true,
    disabled: opts.disabled ?? false,
    tabIndex: opts.tabIndex ?? 0,
    closest: sel => (opts.inert && sel.includes('[inert]') ? {} : null),
    hasAttribute: attr => (attr === 'disabled' ? Boolean(opts.disabled) : attr === 'tabindex' ? opts.hasTabindexAttr ?? false : false),
    focus() { focused = this },
  })
  const preferred = makeEl()
  const fallbackChild = makeEl()
  const dialog = {
    tabIndex: -1,
    hasAttribute: () => false,
    querySelectorAll: () => [fallbackChild],
    focus() { focused = this },
  }
  focusInsideDialog(dialog, preferred)
  assert.equal(focused, preferred)

  focused = null
  focusInsideDialog(dialog, makeEl({ disabled: true }))
  assert.equal(focused, fallbackChild)

  focused = null
  focusInsideDialog(dialog, makeEl({ inert: true }))
  assert.equal(focused, fallbackChild)

  focused = null
  const bareDialog = {
    tabIndex: -1,
    hasAttribute: () => false,
    querySelectorAll: () => [makeEl({ disabled: true })],
    focus() { focused = this },
  }
  focusInsideDialog(bareDialog, null)
  assert.equal(focused, bareDialog)
  assert.equal(bareDialog.tabIndex, -1)
})

test('dialogFocus: restoreOpenerFocus пропускает [inert] и отмонтированный opener, выбирая fallback', () => {
  let focused = null
  const makeEl = (opts = {}) => ({
    isConnected: opts.isConnected ?? true,
    disabled: opts.disabled ?? false,
    closest: sel => (opts.inert && sel.includes('[inert]') ? {} : null),
    hasAttribute: attr => (attr === 'disabled' ? Boolean(opts.disabled) : false),
    focus() { focused = this },
  })

  const liveOpener = makeEl()
  restoreOpenerFocus(liveOpener)
  assert.equal(focused, liveOpener)

  focused = null
  const inertOpener = makeEl({ inert: true })
  const fallbackTarget = makeEl()
  restoreOpenerFocus(inertOpener, () => fallbackTarget)
  assert.equal(focused, fallbackTarget)

  focused = null
  const detachedOpener = makeEl({ isConnected: false })
  const directFallback = makeEl()
  restoreOpenerFocus(detachedOpener, directFallback)
  assert.equal(focused, directFallback)

  focused = null
  const disabledOpener = makeEl({ disabled: true })
  restoreOpenerFocus(disabledOpener, directFallback)
  assert.equal(focused, directFallback)

  focused = null
  const hiddenOpener = makeEl()
  hiddenOpener.hidden = true
  restoreOpenerFocus(hiddenOpener, directFallback)
  assert.equal(focused, directFallback)

  focused = null
  restoreOpenerFocus(inertOpener, makeEl({ inert: true }))
  assert.equal(focused, null)

  const closedDetails = {}
  const hiddenActionInClosedMenu = makeEl()
  hiddenActionInClosedMenu.closest = sel => (sel === 'details:not([open])' ? closedDetails : null)
  focused = null
  restoreOpenerFocus(hiddenActionInClosedMenu, directFallback)
  assert.equal(focused, directFallback)

  const summaryOfClosedMenu = makeEl()
  summaryOfClosedMenu.closest = sel => (
    sel === 'details:not([open])'
      ? closedDetails
      : sel === 'summary'
        ? { parentElement: closedDetails }
        : null
  )
  focused = null
  restoreOpenerFocus(summaryOfClosedMenu, directFallback)
  assert.equal(focused, summaryOfClosedMenu)

  const prevDoc = globalThis.document
  const fakeBody = makeEl()
  globalThis.document = { body: fakeBody, documentElement: {} }
  try {
    focused = null
    restoreOpenerFocus(fakeBody, directFallback)
    assert.equal(focused, directFallback)
  } finally {
    if (prevDoc === undefined) delete globalThis.document
    else globalThis.document = prevDoc
  }
})

test('Недоступный результат для всех 4 типов явно требует завершить онбординг без ссылки на заголовке', () => {
  const cases = [
    ['project', 'Проект 1'],
    ['material', 'M01'],
    ['artifact', 'ИКР'],
    ['task', 'Задача 1'],
  ]
  for (const [kind, expectedLabel] of cases) {
    const title = kind === 'artifact' ? 'ikr' : expectedLabel
    const markup = renderToStaticMarkup(createElement(SearchResult, {
      hit: { ...hit, kind, title, onboarding_completed: false },
    }))
    assert.match(markup, /Сначала завершите онбординг/)
    assert.match(markup, /завершите настройку проекта/)
    assert.match(markup, /href="\/projects\/p%201\/onboarding">Продолжить настройку проекта/)
    assert.ok(markup.includes(`<strong>${expectedLabel}</strong>`), markup)
    assert.ok(!markup.includes(`>${expectedLabel}</a>`), markup)
  }
})

test('Поиск восстанавливает запрос из URL ?q= при возврате назад', () => {
  const previousWindow = globalThis.window
  globalThis.window = { location: { search: '?q=%D0%B7%D0%B0%D0%B4%D0%B0%D1%87%D0%B0' } }
  try {
    const markup = renderToStaticMarkup(createElement(Search))
    assert.match(markup, /value="задача"/)
    assert.match(markup, /Ищем/)
  } finally {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  }
})

test('Все 5 модальных <dialog> рендерятся и подключены к dialogFocus (captureOpener, focusInsideDialog, restoreOpenerFocus)', () => {
  const historyHtml = renderToStaticMarkup(createElement(ArtifactHistory, {
    projectId: 'p1',
    onClose: () => {},
    onRestore: async () => {},
  }))
  assert.match(historyHtml, /<dialog[^>]*aria-label="История изменений"/)
  assert.match(historyHtml, />Закрыть<\/button>/)

  const teamHtml = renderToStaticMarkup(createElement(TeamMembersModal, {
    open: true,
    projectId: 'p1',
    projectName: 'Проект',
    members: [],
    currentUserId: 'u1',
    onAddMember: async () => {},
    onRemoveMember: async () => {},
    onClose: () => {},
  }))
  assert.match(teamHtml, /<dialog[^>]*aria-labelledby="team-modal-title"/)

  const settingsHtml = renderToStaticMarkup(createElement(AccountSettingsModal, {
    open: true,
    profile: {
      id: 'u1',
      name: 'Имя',
      email: 'u@example.com',
      email_verified: true,
      email_codes_enabled: false,
      is_admin: false,
      username: null,
      avatar_url: null,
      created_at: '2026-01-01T00:00:00Z',
    },
    onClose: () => {},
  }))
  assert.match(settingsHtml, /<dialog[^>]*aria-labelledby="account-settings-title"/)

  const backlogHtml = renderToStaticMarkup(createElement(Backlog, {
    items: [],
    members: [],
    onCreate: async () => ({}),
    onUpdate: async () => ({}),
    onDelete: async () => {},
    onReorder: async () => {},
    backlogVersion: 1,
  }))
  assert.match(backlogHtml, /<dialog[^>]*aria-labelledby="backlog-modal-title"/)
  assert.match(backlogHtml, /<dialog[^>]*aria-labelledby="backlog-brief-title"/)

  const modalFiles = [
    ['src/workspace/ArtifactHistory.tsx', 1],
    ['src/workspace/TeamMembersModal.tsx', 1],
    ['src/AccountSettingsModal.tsx', 1],
    ['src/workspace/Backlog.tsx', 2],
  ]
  for (const [relPath, dialogCount] of modalFiles) {
    const source = readFileSync(join(root, relPath), 'utf8')
    assert.match(source, /from ['"].*dialogFocus['"]/, relPath)
    assert.equal(source.match(/captureOpener\(/g)?.length ?? 0, dialogCount, `${relPath} captureOpener`)
    assert.equal(source.match(/focusInsideDialog\(/g)?.length ?? 0, dialogCount, `${relPath} focusInsideDialog`)
    assert.equal(source.match(/restoreOpenerFocus\(/g)?.length ?? 0, dialogCount, `${relPath} restoreOpenerFocus`)
    assert.equal(source.match(/\.showModal\(\)/g)?.length ?? 0, dialogCount, `${relPath} showModal`)
    assert.equal(source.match(/onCancel=/g)?.length ?? 0, dialogCount, `${relPath} onCancel`)
    assert.equal(source.match(/onClick=\{event => \{[\s\S]*?event\.target ===/g)?.length ?? 0, dialogCount, `${relPath} backdrop onClick`)
  }
})

test('Поиск рендерит единую шапку, строку поиска и группирует результаты по типам', () => {
  const groups = groupSearchResults([
    { ...hit, kind: 'task', id: 't1', title: 'Задача А' },
    { ...hit, kind: 'project', id: 'p1', title: 'Проект А' },
    { ...hit, kind: 'material', id: 'm1', title: 'M01' },
    { ...hit, kind: 'artifact', id: 'a1', title: 'ikr' },
  ])
  assert.deepEqual(
    groups.map(group => [group.kind, group.label, group.items.length]),
    [
      ['project', 'Проекты', 1],
      ['material', 'Материалы', 1],
      ['artifact', 'Артефакты', 1],
      ['task', 'Задачи', 1],
    ],
  )

  const html = renderToStaticMarkup(createElement(Search))
  assert.match(html, /class="project-header"/)
  assert.match(html, /class="support-back-link"/)
  assert.match(html, /class="search-bar"/)
  assert.match(html, /class="search-hint"/)
})

test('ProjectsListCard: бейдж демопроекта, сортировка и читаемый статус карточки', async () => {
  const { ProjectsListCard, formatProjectsCount, isDemoProject, sortProjects } =
    await vite.ssrLoadModule('/src/ProjectsList.tsx')

  const baseOnboarding = { idea_summary: '', needs_idea_help: false, team_info: '', experience_level: '' }
  const demo = {
    id: 'demo-1',
    title: 'Демо · Сканер подписок',
    description: 'Учебный пример',
    onboarding_completed: true,
    onboarding: baseOnboarding,
    backlog_version: 1,
    created_at: '2026-12-10T10:00:00Z',
    updated_at: '2026-12-12T08:00:00Z',
  }
  const beta = {
    id: 'p-beta',
    title: 'Бета-трекер',
    description: 'Рабочий проект',
    onboarding_completed: false,
    onboarding: baseOnboarding,
    backlog_version: 1,
    created_at: '2026-12-11T10:00:00Z',
    updated_at: '2026-12-14T09:00:00Z',
  }
  const alpha = {
    id: 'p-alpha',
    title: 'Ассистент расписания',
    description: '',
    onboarding_completed: true,
    onboarding: baseOnboarding,
    backlog_version: 1,
    created_at: '2026-12-11T10:00:00Z',
    updated_at: '2026-12-13T09:00:00Z',
  }

  assert.equal(isDemoProject(demo), true)
  assert.equal(isDemoProject(beta), false)
  assert.equal(formatProjectsCount(1), '1 проект')
  assert.equal(formatProjectsCount(2), '2 проекта')
  assert.equal(formatProjectsCount(5), '5 проектов')
  assert.equal(formatProjectsCount(12), '12 проектов')

  assert.deepEqual(
    sortProjects([demo, beta, alpha], 'updated').map(p => p.id),
    ['p-beta', 'p-alpha', 'demo-1'],
  )
  assert.deepEqual(
    sortProjects([demo, beta, alpha], 'title').map(p => p.id),
    ['p-alpha', 'p-beta', 'demo-1'],
  )

  const html = renderToStaticMarkup(
    createElement(ProjectsListCard, {
      projects: [demo, beta],
      sortBy: 'updated',
      onSortChange: () => {},
    }),
  )
  assert.match(html, /2 проекта · на онбординге: 1/)
  assert.match(html, /id="projects-sort-select"/)
  assert.match(html, /<option value="updated" selected="">Сначала обновлённые<\/option>/)
  assert.match(html, /<option value="title">По названию \(А–Я\)<\/option>/)
  assert.match(html, /class="projects-item projects-item--demo"/)
  assert.match(html, /class="projects-kind-badge projects-kind-badge--demo">Демопроект<\/span>/)
  assert.match(html, /projects-status-badge--onboarding">Нужен онбординг<\/span>/)
  assert.match(html, /projects-status-badge--active">Рабочая область<\/span>/)
  assert.match(html, /Обновлён <time/)
})

test('Onboarding финал (шаг 3) объясняет первый шаг и путь возврата к Обзору для обоих сценариев', async () => {
  const { Onboarding } = await vite.ssrLoadModule('/src/Onboarding.tsx')
  const profile = {
    id: 'u1',
    name: 'Денис',
    email: 'denis@example.test',
    created_at: '2026-12-10T10:00:00Z',
  }
  const baseProject = {
    id: 'p1',
    title: 'Проект',
    description: '',
    onboarding_completed: false,
    onboarding: { idea_summary: 'Идея', needs_idea_help: false, team_info: '', experience_level: '' },
    backlog_version: 1,
    created_at: '2026-12-10T10:00:00Z',
    updated_at: '2026-12-10T10:00:00Z',
  }

  const withIdeaHtml = renderToStaticMarkup(
    createElement(Onboarding, { profile, project: baseProject, initialStep: 2, onBack: () => {}, onComplete: () => {} }),
  )
  assert.match(withIdeaHtml, /class="onboarding-finish-card"/)
  assert.ok(!withIdeaHtml.includes('onboarding-finish-badge'))
  assert.match(withIdeaHtml, /Следующий шаг: старт в ИИ-тренере/)
  assert.match(withIdeaHtml, /Вернуться на «Обзор проекта» можно в любой момент/)

  const noIdeaHtml = renderToStaticMarkup(
    createElement(Onboarding, {
      profile,
      project: {
        ...baseProject,
        onboarding: { idea_summary: '', needs_idea_help: true, team_info: '', experience_level: '' },
      },
      initialStep: 2,
      onBack: () => {},
      onComplete: () => {},
    }),
  )
  assert.match(noIdeaHtml, /class="onboarding-finish-card"/)
  assert.ok(!noIdeaHtml.includes('onboarding-finish-badge'))
  assert.match(noIdeaHtml, /Следующий шаг: разбор идеи с ИИ-тренером/)
  assert.match(noIdeaHtml, /Вернуться на «Обзор проекта» можно в любой момент/)
})
