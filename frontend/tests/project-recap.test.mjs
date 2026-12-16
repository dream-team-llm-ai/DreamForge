import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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

const { ProjectOverview, truncateRecapNote } = await vite.ssrLoadModule('/src/workspace/ProjectOverview.tsx')
const { getRecapModuleTitle } = await vite.ssrLoadModule('/src/api/projects.ts')

const PROJECT = {
  id: 'proj-recap',
  title: 'Сканер подписок',
  description: 'Учебный проект команды',
  onboarding_completed: true,
  onboarding: {
    idea_summary: 'Учёт подписок',
    needs_idea_help: false,
    team_info: '3 человека',
    experience_level: 'Студенты',
  },
  backlog_version: 1,
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-14T10:00:00Z',
}

const MEMBERS = [
  {
    user_id: 'u-a',
    name: 'Анна Петрова',
    email: 'anna@example.com',
    role: 'owner',
    joined_at: '2026-12-01T10:00:00Z',
  },
  {
    user_id: 'u-b',
    name: 'Борис Соколов',
    email: 'boris@example.com',
    role: 'member',
    joined_at: '2026-12-02T10:00:00Z',
  },
  {
    user_id: 'u-c',
    name: 'Вера Новикова',
    email: 'vera@example.com',
    role: 'member',
    joined_at: '2026-12-03T10:00:00Z',
  },
]

const OVERVIEW = {
  project_id: 'proj-recap',
  title: 'Сканер подписок',
  onboarding_completed: true,
  recommended_step: 'Сформировать бэклог продукта',
  current_stage: 'backlog',
  project_status: 'in_progress',
  phases: [
    {
      key: 'research',
      title: 'Исследование',
      done: 2,
      total: 2,
      modules: [
        { key: 'ikr', title: 'ИКР', status: 'done', needs_review: false, review_trigger: null },
        { key: 'research_plan', title: 'План исследования', status: 'done', needs_review: false, review_trigger: null },
      ],
    },
    {
      key: 'design',
      title: 'Проектирование',
      done: 1,
      total: 3,
      modules: [
        { key: 'smarter', title: 'SMARTER', status: 'done', needs_review: false, review_trigger: null },
        { key: 'canvas', title: 'Lean Canvas', status: 'in_progress', needs_review: false, review_trigger: null },
        { key: 'story_map', title: 'User Story Map', status: 'not_started', needs_review: false, review_trigger: null },
      ],
    },
    {
      key: 'implementation',
      title: 'Разработка',
      done: 0,
      total: 2,
      modules: [
        { key: 'backlog', title: 'Бэклог', status: 'in_progress', needs_review: false, review_trigger: null },
        { key: 'sprint', title: 'Спринт', status: 'not_started', needs_review: false, review_trigger: null },
      ],
    },
  ],
}

function renderOverview(recap) {
  return renderToStaticMarkup(createElement(ProjectOverview, {
    project: PROJECT,
    members: MEMBERS,
    overview: OVERVIEW,
    recap,
    currentUserId: 'u-b',
    onOpenTeam: () => {},
    onOpen: () => {},
    onSave: async () => {},
  }))
}

test('ProjectOverview: у участника Б с задачей рендерится карточка «Что изменилось для меня»', () => {
  const html = renderOverview({
    project_id: 'proj-recap',
    has_personal_updates: true,
    recent_team_decisions: [
      {
        module: 'research_analysis',
        version: 2,
        author_user_id: 'u-a',
        author_name: 'Анна Петрова',
        source: 'ai_draft',
        summary: 'Главный барьер — скрытые автопродления',
        rationale: 'Подтверждено интервью M01',
        cited_source_ids: ['M01'],
        created_at: '2026-12-14T11:00:00Z',
      },
    ],
    my_action_items: [
      {
        kind: 'backlog',
        id: 'task-1',
        title: 'Собрать экран уведомлений о списании',
        target_tool: 'backlog',
        status: 'todo',
        priority: 'high',
        due_date: null,
        review_id: null,
      },
      {
        kind: 'backlog',
        id: 'task-2',
        title: 'Добавить фильтр подписок',
        target_tool: 'backlog',
        status: 'todo',
        priority: 'medium',
        due_date: null,
        review_id: null,
      },
    ],
    first_step: {
      target_tool: 'backlog',
      item_kind: 'backlog',
      item_id: 'task-1',
      item_title: 'Собрать экран уведомлений о списании',
      label: 'Открыть задачу в бэклоге',
    },
  })

  assert.equal(getRecapModuleTitle('research_analysis'), 'Анализ исследования')
  assert.match(html, /Что изменилось для меня/)
  assert.match(html, /Анна Петрова/)
  assert.match(html, /Анализ исследования v2/)
  assert.match(html, /M01/)
  assert.match(html, /Подтверждено интервью M01/)
  assert.match(html, /Ваша задача:/)
  assert.match(html, /Собрать экран уведомлений о списании/)
  assert.match(html, /\+ ещё 1/)
  assert.match(html, /Открыть задачу в бэклоге/)
})

test('ProjectOverview: вариант с открытым обещанием ретро ведёт во встречи', () => {
  const html = renderOverview({
    project_id: 'proj-recap',
    has_personal_updates: true,
    recent_team_decisions: [
      {
        module: 'canvas',
        version: 1,
        author_user_id: 'u-a',
        author_name: 'Анна Петрова',
        source: 'manual',
        summary: null,
        rationale: null,
        cited_source_ids: [],
        created_at: '2026-12-14T11:00:00Z',
      },
    ],
    my_action_items: [
      {
        kind: 'retro_improvement',
        id: 'rev-1:0',
        title: 'Проверять критерии приёмки перед закрытием',
        target_tool: 'team_reviews',
        status: 'open',
        priority: null,
        due_date: '2026-12-18',
        review_id: 'rev-1',
      },
    ],
    first_step: {
      target_tool: 'team_reviews',
      item_kind: 'retro_improvement',
      item_id: 'rev-1:0',
      item_title: 'Проверять критерии приёмки перед закрытием',
      label: 'Открыть обещание во встречах',
    },
  })

  assert.match(html, /Что изменилось для меня/)
  assert.match(html, /Lean Canvas v1/)
  assert.match(html, /Ваше обещание ретро:/)
  assert.match(html, /Проверять критерии приёмки перед закрытием/)
  assert.match(html, /Открыть обещание во встречах/)
})

test('ProjectOverview: у участника В без активных задач и при null карточка не рендерится', () => {
  const emptyHtml = renderOverview({
    project_id: 'proj-recap',
    has_personal_updates: false,
    recent_team_decisions: [
      {
        module: 'research_analysis',
        version: 1,
        author_user_id: 'u-a',
        author_name: 'Анна Петрова',
        source: 'manual',
        summary: null,
        rationale: null,
        cited_source_ids: [],
        created_at: '2026-12-14T11:00:00Z',
      },
    ],
    my_action_items: [],
    first_step: null,
  })
  const nullHtml = renderOverview(null)

  assert.doesNotMatch(emptyHtml, /Что изменилось для меня/)
  assert.doesNotMatch(emptyHtml, /overview-recap/)
  assert.doesNotMatch(nullHtml, /Что изменилось для меня/)
  assert.doesNotMatch(nullHtml, /overview-recap/)
})

test('ProjectOverview: обрезает длинную причину, скрывает чужой project_id и соблюдает CSS DESIGN.md', () => {
  const longRationale = 'Очень подробное обоснование '.repeat(12)
  const shortened = truncateRecapNote(longRationale)
  assert.ok(shortened !== null && shortened.endsWith('…') && shortened.length <= 180)

  const html = renderOverview({
    project_id: 'proj-recap',
    has_personal_updates: true,
    recent_team_decisions: [
      {
        module: 'ikr',
        version: 3,
        author_user_id: 'u-a',
        author_name: 'Анна Петрова',
        source: 'manual',
        summary: null,
        rationale: longRationale,
        cited_source_ids: [],
        created_at: '2026-12-14T11:00:00Z',
      },
    ],
    my_action_items: [
      {
        kind: 'backlog',
        id: 'task-1',
        title: 'Сверить критерии приёмки',
        target_tool: 'backlog',
        status: 'todo',
        priority: 'high',
        due_date: null,
        review_id: null,
      },
    ],
    first_step: {
      target_tool: 'backlog',
      item_kind: 'backlog',
      item_id: 'task-1',
      item_title: 'Сверить критерии приёмки',
      label: 'Открыть задачу в бэклоге',
    },
  })
  assert.match(html, /…/)
  assert.ok(!html.includes(longRationale.trim()))

  const staleProjectHtml = renderOverview({
    project_id: 'other-project',
    has_personal_updates: true,
    recent_team_decisions: [
      {
        module: 'ikr',
        version: 1,
        author_user_id: 'u-a',
        author_name: 'Анна Петрова',
        source: 'manual',
        summary: 'Чужой проект',
        rationale: null,
        cited_source_ids: [],
        created_at: '2026-12-14T11:00:00Z',
      },
    ],
    my_action_items: [
      {
        kind: 'backlog',
        id: 'task-x',
        title: 'Чужая задача',
        target_tool: 'backlog',
        status: 'todo',
        priority: 'high',
        due_date: null,
        review_id: null,
      },
    ],
    first_step: {
      target_tool: 'backlog',
      item_kind: 'backlog',
      item_id: 'task-x',
      item_title: 'Чужая задача',
      label: 'Открыть задачу в бэклоге',
    },
  })
  assert.doesNotMatch(staleProjectHtml, /Чужой проект/)
  assert.doesNotMatch(staleProjectHtml, /overview-recap/)

  const css = readFileSync(new URL('../src/workspace/projectOverview.css', import.meta.url), 'utf8')
  const recapBlockMatch = css.match(/\.overview-recap\s*\{[^}]*\}/)
  assert.ok(recapBlockMatch, 'Ожидался CSS-блок .overview-recap')
  assert.doesNotMatch(recapBlockMatch[0], /border-left\s*:/)
})

test('DF-07: карточка recap рендерится только с решением или только с задачей, без обязательного first_step', () => {
  const decisionOnlyHtml = renderOverview({
    project_id: 'proj-recap',
    has_personal_updates: true,
    recent_team_decisions: [
      {
        module: 'research_analysis',
        version: 2,
        author_user_id: 'u-a',
        author_name: 'Анна Петрова',
        source: 'ai_draft',
        summary: 'Подтвердили сегмент',
        rationale: null,
        cited_source_ids: ['M01'],
        created_at: '2026-12-14T11:00:00Z',
      },
    ],
    my_action_items: [],
    first_step: null,
  })
  assert.match(decisionOnlyHtml, /overview-recap/)
  assert.match(decisionOnlyHtml, /overview-recap-line/)
  assert.match(decisionOnlyHtml, /Анализ исследования v2/)
  assert.doesNotMatch(decisionOnlyHtml, /overview-recap-task/)
  assert.doesNotMatch(decisionOnlyHtml, /overview-recap-cta/)

  const actionOnlyHtml = renderOverview({
    project_id: 'proj-recap',
    has_personal_updates: true,
    recent_team_decisions: [],
    my_action_items: [
      {
        kind: 'backlog',
        id: 'task-1',
        title: 'Собрать экран уведомлений о списании',
        target_tool: 'backlog',
        status: 'todo',
        priority: 'high',
        due_date: null,
        review_id: null,
      },
    ],
    first_step: {
      target_tool: 'backlog',
      item_kind: 'backlog',
      item_id: 'task-1',
      item_title: 'Собрать экран уведомлений о списании',
      label: 'Открыть задачу в бэклоге',
    },
  })
  assert.match(actionOnlyHtml, /overview-recap/)
  assert.doesNotMatch(actionOnlyHtml, /overview-recap-line/)
  assert.match(actionOnlyHtml, /overview-recap-task/)
  assert.match(actionOnlyHtml, /Ваша задача:/)
  assert.match(actionOnlyHtml, /overview-recap-cta/)
  assert.match(actionOnlyHtml, /Открыть задачу в бэклоге/)

  const nothingToShowHtml = renderOverview({
    project_id: 'proj-recap',
    has_personal_updates: true,
    recent_team_decisions: [],
    my_action_items: [],
    first_step: null,
  })
  assert.doesNotMatch(nothingToShowHtml, /overview-recap/)
})
