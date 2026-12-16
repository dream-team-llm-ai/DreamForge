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

const {
  WORKSPACE_SECTION_ITEMS,
  buildLocalSearchOptions,
  mergeAndGroupSearchOptions,
  splitHighlightSegments,
} = await vite.ssrLoadModule('/src/workspace/workspaceSearchModel.ts')
const { WORKSPACE_SEARCH_HIGHLIGHT_MS } = await vite.ssrLoadModule('/src/workspace/Workspace.tsx')
const { WorkspaceSearchBox } = await vite.ssrLoadModule('/src/workspace/WorkspaceSearch.tsx')
const { AppHeader } = await vite.ssrLoadModule('/src/ui.tsx')
const { Ikr } = await vite.ssrLoadModule('/src/workspace/Ikr.tsx')
const { Smarter } = await vite.ssrLoadModule('/src/workspace/Smarter.tsx')
const { Canvas } = await vite.ssrLoadModule('/src/workspace/Canvas.tsx')
const { Sprints } = await vite.ssrLoadModule('/src/workspace/Sprints.tsx')
const { createEmptyCanvas } = await vite.ssrLoadModule('/src/api/artifacts.ts')

const sampleData = {
  materials: [
    {
      id: 'mat-1',
      code: 'M01',
      title: 'Интервью со студентом',
      kind: 'interview',
      status: 'conducted',
      conducted_at: '2026-12-10',
      plan_action_ref: '',
      content: 'Студенты забывают продлевать квантовую подписку.',
      created_at: '2026-12-10T10:00:00Z',
      updated_at: '2026-12-10T10:00:00Z',
    },
  ],
  backlog: [
    {
      id: 'task-1',
      project_id: 'proj-1',
      title: 'Добавить квантовый фильтр в бэклог',
      item_type: 'story',
      priority: 'high',
      status: 'todo',
      epic: 'Поиск',
      assignee_user_id: null,
      executor: 'human',
      executor_reason: 'Критично для команды',
      estimate_hours: 4,
      story_points: 3,
      acceptance_criteria: ['Фильтр работает'],
      position: 0,
      version: 1,
      created_at: '2026-12-10T10:00:00Z',
      updated_at: '2026-12-10T10:00:00Z',
    },
  ],
  sprints: [
    {
      id: 'sprint-1',
      project_id: 'proj-1',
      number: 1,
      title: 'Квантовый спринт 1',
      status: 'active',
      goal: 'Довести онбординг до 85%',
      start_date: '2026-12-10',
      end_date: '2026-12-17',
      team_availability: { members: [], reserve_hours: 0 },
      capacity_unit: 'hours',
      capacity_limit: 20,
      implementation_plan: [],
      definition_of_done: 'Все тесты зелёные',
      version: 1,
      created_at: '2026-12-10T10:00:00Z',
      updated_at: '2026-12-10T10:00:00Z',
      items: [],
      capacity_summary: {
        capacity_unit: 'hours',
        available_hours: 20,
        capacity_limit: 20,
        planned_total: 0,
        remaining_capacity: 20,
        over_capacity: false,
      },
    },
  ],
  teamReviews: [
    {
      id: 'rev-1',
      project_id: 'proj-1',
      sprint_id: 'sprint-1',
      kind: 'retro',
      review_date: '2026-12-14',
      author_user_id: 'u-1',
      version: 1,
      summary: 'Разобрали квантовый релиз',
      items: {
        completed: ['Сделали ревью'],
        planned: [],
        blockers: [],
        demonstrated: [],
        feedback: [],
        improvements: [],
      },
      created_at: '2026-12-14T10:00:00Z',
      updated_at: '2026-12-14T10:00:00Z',
    },
  ],
}

test('Локальный поиск с 1 символа подбирает окна проекта и локальные сущности', () => {
  assert.equal(WORKSPACE_SECTION_ITEMS.length, 13)
  const oneChar = buildLocalSearchOptions('И', sampleData)
  const oneCharGrouped = mergeAndGroupSearchOptions(oneChar, [])
  assert.ok(oneChar.some(item => item.title === 'ИКР' && item.group === 'section'))
  assert.ok(oneChar.some(item => item.title === 'ИИ-тренер' && item.group === 'section'))
  assert.ok(oneCharGrouped[0].items.some(item => item.title === 'ИИ-тренер'))

  const byTerm = buildLocalSearchOptions('Квантов', sampleData)
  const grouped = mergeAndGroupSearchOptions(byTerm, [
    {
      kind: 'artifact',
      id: 'art-1',
      title: 'smarter',
      project_id: 'proj-1',
      project_title: 'Проект',
      onboarding_completed: true,
      snippet: 'Измерить квантовый отклик',
      field_key: 'measurable',
    },
  ])

  assert.deepEqual(
    grouped.map(group => group.key),
    ['artifact', 'material', 'task', 'sprint', 'review'],
  )
  assert.equal(grouped[0].items[0].badge, 'Измеримость')
  assert.equal(grouped[0].items[0].target.fieldKey, 'measurable')
  assert.equal(grouped[4].items[0].title, 'Ретро · 2026-12-14')

  assert.ok(buildLocalSearchOptions('ретро', sampleData).some(item => item.group === 'review'))
  assert.ok(buildLocalSearchOptions('retro', sampleData).some(item => item.group === 'review'))
})

test('splitHighlightSegments безопасно подсвечивает совпадения без HTML/XSS', () => {
  const malicious = '<img src=x onerror=alert(1)> Тест квантовый <script>alert(1)</script>'
  const segments = splitHighlightSegments(malicious, 'квантовый')
  assert.deepEqual(segments, [
    { text: '<img src=x onerror=alert(1)> Тест ', match: false },
    { text: 'квантовый', match: true },
    { text: ' <script>alert(1)</script>', match: false },
  ])
})

test('WorkspaceSearchBox и AppHeader searchSlot корректно рендерятся в SSR без XSS', () => {
  const searchHtml = renderToStaticMarkup(
    createElement(WorkspaceSearchBox, {
      projectId: 'proj-1',
      ...sampleData,
      onSelectTarget: () => {},
    }),
  )
  assert.match(searchHtml, /role="combobox"/)
  assert.match(searchHtml, /aria-label="Поиск по проекту"/)
  assert.match(searchHtml, /aria-expanded="false"/)

  const profile = {
    id: 'u-1',
    email: 'u@example.com',
    name: 'Иван',
    email_verified: true,
    is_admin: false,
  }
  const withSlot = renderToStaticMarkup(
    createElement(AppHeader, {
      profile,
      workspace: true,
      searchSlot: createElement('div', { 'data-testid': 'live-search-slot' }),
    }),
  )
  assert.match(withSlot, /data-testid="live-search-slot"/)
  assert.ok(!withSlot.includes('Поиск в новой вкладке'))

  const withoutSlot = renderToStaticMarkup(createElement(AppHeader, { profile }))
  assert.match(withoutSlot, /href="\/search"/)
})

test('Экраны артефактов рендерят стабильные якоря data-search-field', () => {
  const ikrHtml = renderToStaticMarkup(
    createElement(Ikr, {
      value: { levels: ['a', 'b', 'c'], funnel: [] },
      onChange: () => {},
      error: '',
    }),
  )
  assert.match(ikrHtml, /data-search-field="ikr:level_1_self_service"/)
  assert.match(ikrHtml, /data-search-field="ikr:funnel_levels"/)

  const smarterHtml = renderToStaticMarkup(
    createElement(Smarter, {
      value: {
        criteria: {
          specific: '',
          measurable: '',
          achievable: '',
          relevant: '',
          time_bound: '',
          evaluate: '',
          reevaluate: '',
        },
        expanded: null,
      },
      onChange: () => {},
      error: '',
    }),
  )
  assert.match(smarterHtml, /data-search-field="smarter:measurable"/)

  const canvasHtml = renderToStaticMarkup(
    createElement(Canvas, {
      value: createEmptyCanvas(),
      onChange: () => {},
      error: '',
    }),
  )
  assert.match(canvasHtml, /data-search-field="canvas:problem"/)

  const sprintsHtml = renderToStaticMarkup(
    createElement(Sprints, {
      sprints: sampleData.sprints,
      activeSprintId: 'sprint-1',
      backlogItems: sampleData.backlog,
      members: [],
      onSelectSprint: () => {},
      onChangeSprints: () => {},
      onCreateSprint: async () => {},
    }),
  )
  assert.match(sprintsHtml, /id="search-item-sprint-1"/)
})

test('workspaceSearch и workspace CSS уважают prefers-reduced-motion, а TSX не использует dangerouslySetInnerHTML', () => {
  assert.equal(WORKSPACE_SEARCH_HIGHLIGHT_MS, 2600)
  const tsx = readFileSync(join(root, 'src/workspace/WorkspaceSearch.tsx'), 'utf8')
  const searchCss = readFileSync(join(root, 'src/workspace/workspaceSearch.css'), 'utf8')
  const workspaceCss = readFileSync(join(root, 'src/workspace/workspace.css'), 'utf8')
  assert.equal(tsx.includes('dangerouslySetInnerHTML'), false)
  assert.match(searchCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/)
  assert.match(searchCss, /@media\s*\(max-width:\s*768px\)/)
  assert.match(searchCss, /\.workspace-search-highlight\s*\{/)
  assert.match(workspaceCss, /\.workspace-search-highlight\s*\{[\s\S]*outline:\s*2px solid var\(--accent\)/)
  assert.match(workspaceCss, /@keyframes workspace-search-ring/)
  assert.match(workspaceCss, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.workspace-search-highlight::after\s*\{\s*animation:\s*none;/)
})
