import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const vite = await createServer({ root, configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false } })
after(() => vite.close())

const { Onboarding } = await vite.ssrLoadModule('/src/Onboarding.tsx')
const { ProjectOverview } = await vite.ssrLoadModule('/src/workspace/ProjectOverview.tsx')
const { Backlog } = await vite.ssrLoadModule('/src/workspace/Backlog.tsx')
const { Ikr } = await vite.ssrLoadModule('/src/workspace/Ikr.tsx')
const { ResearchAnalysisView } = await vite.ssrLoadModule('/src/workspace/ResearchMaterials.tsx')
const { Smarter, criterionState } = await vite.ssrLoadModule('/src/workspace/Smarter.tsx')
const { Canvas } = await vite.ssrLoadModule('/src/workspace/Canvas.tsx')
const { StoryMap } = await vite.ssrLoadModule('/src/workspace/StoryMap.tsx')
const { Sprints } = await vite.ssrLoadModule('/src/workspace/Sprints.tsx')
const { TeamReviews } = await vite.ssrLoadModule('/src/workspace/TeamReviews.tsx')
const { Theory } = await vite.ssrLoadModule('/src/workspace/Theory.tsx')
const { Trainer } = await vite.ssrLoadModule('/src/workspace/Trainer.tsx')

const profile = {
  id: 'u1',
  name: 'Денис',
  email: 'denis@example.test',
  email_verified: true,
  email_codes_enabled: false,
  is_admin: false,
  username: null,
  avatar_url: null,
  created_at: '2026-12-10T10:00:00Z',
}

const project = {
  id: 'p-s6',
  title: 'Тестовый проект',
  description: 'Описание',
  onboarding_completed: true,
  onboarding: { idea_summary: 'Идея', needs_idea_help: false, team_info: '', experience_level: '' },
  backlog_version: 1,
  created_at: '2026-12-10T10:00:00Z',
  updated_at: '2026-12-10T10:00:00Z',
}

test('Onboarding и Trainer поддерживают сценарий «без идеи» с выделением разбора идеи', () => {
  const onboardingHtml = renderToStaticMarkup(createElement(Onboarding, {
    profile,
    project: {
      ...project,
      onboarding_completed: false,
      onboarding: { idea_summary: '', needs_idea_help: true, team_info: '', experience_level: '' },
    },
    onBack: () => {},
    onComplete: () => {},
  }))
  assert.match(onboardingHtml, /class="onboarding-fields onboarding-idea-optional"/)
  assert.match(onboardingHtml, /class="onboarding-helper-banner"/)
  assert.match(onboardingHtml, /Разобрать идею/)

  const trainerFeaturedHtml = renderToStaticMarkup(createElement(Trainer, {
    draft: '',
    materials: [],
    materialIds: [],
    draftErrors: {},
    draftOperations: new Map(),
    busy: false,
    mode: 'general',
    needsIdeaHelp: true,
    onOpenOverview: () => {},
    onDraft: () => {},
    onMaterialIds: () => {},
    onSend: () => {},
    onApplyDraft: async () => {},
    onDismissDraft: async () => {},
    onManualFinding: () => {},
  }))
  assert.match(trainerFeaturedHtml, /trainer-prompt--featured/)
  assert.match(trainerFeaturedHtml, /Рекомендуемый шаг/)
  assert.match(trainerFeaturedHtml, /Перейти к обзору проекта/)
  assert.match(trainerFeaturedHtml, /Новый диалог/)
  assert.match(trainerFeaturedHtml, /Сохранится после отправки/)

  const trainerEmptySeededHtml = renderToStaticMarkup(createElement(Trainer, {
    dialog: { id: 'd0', title: 'Общий чат', messages: [] },
    draft: '',
    materials: [],
    materialIds: [],
    draftErrors: {},
    draftOperations: new Map(),
    busy: false,
    mode: 'general',
    onDraft: () => {},
    onMaterialIds: () => {},
    onSend: () => {},
    onApplyDraft: async () => {},
    onDismissDraft: async () => {},
    onManualFinding: () => {},
  }))
  assert.match(trainerEmptySeededHtml, /Новый диалог/)
  assert.doesNotMatch(trainerEmptySeededHtml, /Диалог: Общий чат/)
})

test('ProjectOverview и Backlog сохраняют единую иерархию действий и меню строки', () => {
  const overviewHtml = renderToStaticMarkup(createElement(ProjectOverview, {
    project,
    overview: {
      project_id: project.id,
      title: project.title,
      onboarding_completed: true,
      recommended_step: 'Уточнить ИКР',
      current_stage: 'ikr',
      project_status: 'in_progress',
      phases: [],
    },
    members: [],
    onOpen: () => {},
    onOpenTrainer: () => {},
    onOpenTeam: () => {},
    onRestore: async () => {},
    onSave: async () => {},
  }))
  const headerIdx = overviewHtml.indexOf('class="overview-header"')
  const recIdx = overviewHtml.indexOf('class="overview-recommendation"')
  const actionsIdx = overviewHtml.indexOf('class="overview-secondary-actions"')
  assert.ok(headerIdx >= 0 && recIdx > headerIdx && actionsIdx > recIdx, overviewHtml)
  assert.match(overviewHtml, /class="overview-secondary"[^>]*>История изменений/)
  assert.match(overviewHtml, /class="overview-secondary overview-secondary--link"[^>]*>Экспорт проекта/)

  const backlogHtml = renderToStaticMarkup(createElement(Backlog, {
    items: [{
      id: 'b1',
      title: 'Проверить форму',
      type: 'feature',
      status: 'todo',
      priority: 'high',
      executor: 'human',
      assignee_user_id: null,
      epic: '',
      estimate_hours: null,
      story_points: null,
      executor_reason: '',
      acceptance_criteria: ['Работает'],
      order: 1,
    }],
    members: [],
    onCreate: async () => ({}),
    onUpdate: async () => ({}),
    onDelete: async () => {},
    onReorder: async () => {},
    backlogVersion: 1,
  }))
  assert.match(backlogHtml, /class="backlog-action-menu"/)
  assert.match(backlogHtml, />Действия</)
  assert.match(backlogHtml, />Поднять выше</)
  assert.match(backlogHtml, />Задание для агента</)
})

test('Ikr, ResearchAnalysisView и Smarter показывают шаги, текстовые кнопки добавления и 3 состояния', () => {
  const ikrHtml = renderToStaticMarkup(createElement(Ikr, {
    value: { levels: ['', '', ''], funnel: [{ id: 'f1', text: 'Шаг', order: 1 }] },
    onChange: () => {},
    error: '',
  }))
  assert.match(ikrHtml, /class="ikr-levels ikr-step-card"/)
  assert.match(ikrHtml, /class="ikr-funnel ikr-step-card"/)
  assert.match(ikrHtml, />Шаг 1</)
  assert.match(ikrHtml, />Шаг 2</)
  assert.match(ikrHtml, /class="ikr-example"/)

  const analysisHtml = renderToStaticMarkup(createElement(ResearchAnalysisView, {
    materials: [{
      id: 'm1',
      project_id: 'p1',
      code: 'M01',
      title: 'Интервью',
      kind: 'interview',
      status: 'conducted',
      conducted_at: '2026-12-10T08:15:00Z',
      plan_action_ref: null,
      created_by: 'u1',
      content: 'Текст',
      created_at: '2026-12-10T08:15:00Z',
    }],
    planHypotheses: [],
    onChange: () => {},
    onOpenSource: () => {},
    analysis: {
      summary: '',
      findings: [{ id: 'f1', text: 'Вывод', cited_source_ids: ['M01'] }],
      hypothesis_verdicts: [],
      next_actions: [],
    },
  }))
  assert.match(analysisHtml, /\+ Добавить вывод/)
  assert.match(analysisHtml, /\+ Добавить вердикт/)
  assert.match(analysisHtml, /\+ Добавить действие/)
  assert.doesNotMatch(analysisHtml, /research-add/)
  assert.match(analysisHtml, /class="research-open-source-btn"/)
  assert.match(analysisHtml, /Открыть M01 →/)

  assert.equal(criterionState(undefined), 'empty')
  assert.equal(criterionState('   '), 'empty')
  assert.equal(criterionState('Коротко'), 'incomplete')
  assert.equal(criterionState('Сократить время проверки до 5 минут к 19 декабря'), 'filled')

  const smarterHtml = renderToStaticMarkup(createElement(Smarter, {
    value: {
      criteria: {
        specific: 'Сократить время проверки до 5 минут к 19 декабря',
        measurable: 'До 5 минут',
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
  }))
  assert.match(smarterHtml, /Заполнено 2 из 7 полей/)
  assert.match(smarterHtml, /Качество цели проверяет команда \(заполненность ≠ оценка\)/)
  assert.match(smarterHtml, /data-state="filled"/)
  assert.match(smarterHtml, /data-state="incomplete"/)
  assert.match(smarterHtml, /data-state="empty"/)
})

test('Canvas, StoryMap, Sprints, TeamReviews и Theory сохраняют чистую иерархию и сворачиваемость', () => {
  const canvasHtml = renderToStaticMarkup(createElement(Canvas, {
    value: {},
    onChange: () => {},
  }))
  assert.match(canvasHtml, /canvas-block--starter/)
  assert.match(canvasHtml, /Начните здесь/)

  const storyMapHtml = renderToStaticMarkup(createElement(StoryMap, {
    value: { roles: [] },
    onChange: () => {},
  }))
  assert.equal((storyMapHtml.match(/\+ Добавить роль/g) ?? []).length, 1)
  assert.match(storyMapHtml, /story-map-btn-primary/)

  const emptySprintsHtml = renderToStaticMarkup(createElement(Sprints, {
    sprints: [],
    activeSprintId: null,
    backlogItems: [],
    members: [],
    onSelectSprint: () => {},
    onChangeSprints: async () => ({}),
    onCreateSprint: async () => ({}),
    onStartSprint: async () => ({}),
    onCompleteSprint: async () => ({}),
  }))
  assert.equal((emptySprintsHtml.match(/\+ Новый спринт/g) ?? []).length, 1)

  const populatedSprintsHtml = renderToStaticMarkup(createElement(Sprints, {
    sprints: [{
      id: 's1',
      title: 'Спринт 1',
      status: 'active',
      goal: 'Запустить пилот',
      start_date: '2026-12-01',
      end_date: '2026-12-14',
      capacity_unit: 'sp',
      capacity_limit: 10,
      team_availability: { members: [], reserve_hours: 0, notes: '' },
      implementation_plan: [],
      items: [],
      capacity_summary: { planned_total: 4, capacity_limit: 10, capacity_unit: 'sp', over_capacity: false },
      version: 1,
    }],
    activeSprintId: 's1',
    backlogItems: [],
    members: [],
    onSelectSprint: () => {},
    onChangeSprints: async () => ({}),
    onCreateSprint: async () => ({}),
    onStartSprint: async () => ({}),
    onCompleteSprint: async () => ({}),
  }))
  assert.match(populatedSprintsHtml, /class="sprints-summary-grid"/)

  const reviewsEmptyHtml = renderToStaticMarkup(createElement(TeamReviews, {
    reviews: [],
    sprints: [],
    activeSprintId: null,
    members: [],
    onChange: async () => ({}),
  }))
  assert.match(reviewsEmptyHtml, /class="team-reviews-filter-label">Фильтр:</)
  assert.doesNotMatch(reviewsEmptyHtml, /team-reviews-create-group/)
  assert.equal((reviewsEmptyHtml.match(/\+ Daily/g) ?? []).length, 1)

  const reviewsPopulatedHtml = renderToStaticMarkup(createElement(TeamReviews, {
    reviews: [{
      id: 'rev1',
      project_id: 'p1',
      sprint_id: null,
      kind: 'retro',
      review_date: '2026-12-13',
      author_user_id: null,
      version: 1,
      summary: 'Итог ретро',
      items: { completed: [], planned: [], blockers: [], demonstrated: [], feedback: [], improvements: [] },
      created_at: '2026-12-13T10:00:00Z',
      updated_at: '2026-12-13T10:00:00Z',
    }],
    sprints: [],
    activeSprintId: null,
    members: [],
    onChange: async () => ({}),
  }))
  assert.match(reviewsPopulatedHtml, /class="team-reviews-filter-label">Фильтр:</)
  assert.match(reviewsPopulatedHtml, /class="team-reviews-create-group"/)
  assert.match(reviewsPopulatedHtml, /aria-label="Добавить улучшение"[^>]*>Добавить<\/button>/)
  assert.doesNotMatch(reviewsPopulatedHtml, />\+<\/button>/)

  const theoryHtml = renderToStaticMarkup(createElement(Theory, {
    section: 'ikr',
    onPosition: () => {},
    onOpenTab: () => {},
  }))
  assert.match(theoryHtml, /class="theory-nav" open/)
  assert.match(theoryHtml, /class="theory-nav-chevron"/)
})
