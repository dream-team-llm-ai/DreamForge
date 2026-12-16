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

const projectsMod = await vite.ssrLoadModule('/src/api/projects.ts')
const { ProjectOverview } = await vite.ssrLoadModule('/src/workspace/ProjectOverview.tsx')

const baseProject = {
  id: 'p-impact',
  title: 'Трекер студентов',
  description: 'Учебный проект',
  onboarding_completed: true,
  onboarding: { idea_summary: 'Идея', needs_idea_help: false, team_info: '', experience_level: '' },
  backlog_version: 1,
  created_at: '2026-12-10T10:00:00Z',
  updated_at: '2026-12-10T10:00:00Z',
}

test('P2 #05: при needs_review=true маршрут показывает приоритетный бейдж «Нужно пересмотреть» вместо конкурирующего «Готово»', () => {
  assert.equal(typeof projectsMod.getOverviewModuleDisplay, 'function')

  const cleanDone = projectsMod.getOverviewModuleDisplay({
    key: 'smarter',
    title: 'SMARTER',
    status: 'done',
    needs_review: false,
    review_trigger: null,
  })
  assert.deepEqual(cleanDone, {
    badgeKind: 'status',
    badgeLabel: 'Готово',
    statusClass: 'done',
    note: null,
    triggerTitle: null,
  })

  const staleDone = projectsMod.getOverviewModuleDisplay({
    key: 'canvas',
    title: 'Lean Canvas',
    status: 'done',
    needs_review: true,
    review_trigger: 'research_analysis',
  })
  assert.deepEqual(staleDone, {
    badgeKind: 'review',
    badgeLabel: 'Нужно пересмотреть',
    statusClass: 'done',
    note: 'Заполнено ранее — обновился «Анализ исследования»',
    triggerTitle: 'Анализ исследования',
  })

  const staleInProgressFallback = projectsMod.getOverviewModuleDisplay({
    key: 'story_map',
    title: 'User Story Map',
    status: 'in_progress',
    needs_review: true,
    review_trigger: null,
  })
  assert.deepEqual(staleInProgressFallback, {
    badgeKind: 'review',
    badgeLabel: 'Нужно пересмотреть',
    statusClass: 'in_progress',
    note: 'В работе — обновился предыдущий этап',
    triggerTitle: null,
  })

  const overview = {
    project_id: baseProject.id,
    title: baseProject.title,
    onboarding_completed: true,
    recommended_step: 'Пересмотреть Lean Canvas',
    current_stage: 'canvas',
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
        done: 2,
        total: 3,
        modules: [
          { key: 'smarter', title: 'SMARTER', status: 'done', needs_review: true, review_trigger: 'research_analysis' },
          { key: 'canvas', title: 'Lean Canvas', status: 'done', needs_review: true, review_trigger: 'research_analysis' },
          { key: 'story_map', title: 'User Story Map', status: 'not_started', needs_review: false, review_trigger: null },
        ],
      },
    ],
  }

  const html = renderToStaticMarkup(createElement(ProjectOverview, {
    project: baseProject,
    members: [],
    overview,
    onOpenTeam: () => {},
    onOpen: () => {},
    onSave: async () => {},
  }))

  // Счётчик done остаётся 2 из 3 (серверная заполненность не сбрасывается).
  assert.match(html, /2 из 3/)
  assert.match(html, /Заполнено 4 из 5 разделов\./)

  // В строках SMARTER и Lean Canvas есть только «Нужно пересмотреть» и спокойная подпись «Заполнено ранее — ...», без конкурирующего «Готово».
  const smarterRow = html.match(/<button type="button" class="overview-route-item">(?:(?!<\/button>)[\s\S])*?SMARTER(?:(?!<\/button>)[\s\S])*?<\/button>/)?.[0] ?? ''
  assert.ok(smarterRow.includes('SMARTER'))
  assert.match(smarterRow, /overview-review-badge/)
  assert.doesNotMatch(smarterRow, /overview-status-badge--done/)
  assert.match(smarterRow, /Заполнено ранее — обновился «Анализ исследования»/)

  const ikrRow = html.match(/<button type="button" class="overview-route-item">(?:(?!<\/button>)[\s\S])*?ИКР(?:(?!<\/button>)[\s\S])*?<\/button>/)?.[0] ?? ''
  assert.ok(ikrRow.includes('ИКР'))
  assert.match(ikrRow, /overview-status-badge--done/)
  assert.doesNotMatch(ikrRow, /overview-review-badge/)
})

test('Идея 6.1: buildImpactMapModel и ImpactMap строят связку «источники -> решение -> только затронутые разделы»', async () => {
  const { buildImpactMapModel, ImpactMap } = await vite.ssrLoadModule('/src/workspace/ImpactMap.tsx')
  const { ResearchAnalysisView } = await vite.ssrLoadModule('/src/workspace/ResearchMaterials.tsx')

  const materials = [
    {
      id: 'mat-r01',
      project_id: baseProject.id,
      code: 'R01',
      title: 'Интервью со студентом 1',
      kind: 'interview',
      status: 'conducted',
      conducted_at: '2026-12-13T10:00:00Z',
      plan_action_ref: null,
      created_by: 'u1',
      content: 'Забываю отключать пробные подписки и теряю деньги.',
      created_at: '2026-12-13T10:00:00Z',
    },
    {
      id: 'mat-m02',
      project_id: baseProject.id,
      code: 'M02',
      title: 'Заметка с кафедры',
      kind: 'note',
      status: 'conducted',
      conducted_at: '2026-12-13T11:00:00Z',
      plan_action_ref: null,
      created_by: 'u1',
      content: 'Студентам важно видеть дату следующего списания.',
      created_at: '2026-12-13T11:00:00Z',
    },
  ]

  const affectedOverview = {
    project_id: baseProject.id,
    title: baseProject.title,
    onboarding_completed: true,
    recommended_step: 'Пересмотреть Lean Canvas',
    current_stage: 'canvas',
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
        done: 2,
        total: 3,
        modules: [
          { key: 'smarter', title: 'SMARTER', status: 'done', needs_review: true, review_trigger: 'research_analysis' },
          { key: 'canvas', title: 'Lean Canvas', status: 'done', needs_review: true, review_trigger: 'research_analysis' },
          { key: 'story_map', title: 'User Story Map', status: 'not_started', needs_review: false, review_trigger: null },
        ],
      },
      {
        key: 'implementation',
        title: 'Разработка',
        done: 0,
        total: 2,
        modules: [
          { key: 'backlog', title: 'Бэклог', status: 'not_started', needs_review: false, review_trigger: null },
          { key: 'sprint', title: 'Спринт', status: 'not_started', needs_review: false, review_trigger: null },
        ],
      },
    ],
  }

  const latestAnalysisVersion = {
    version: 2,
    author_user_id: 'u1',
    author_name: 'Анна',
    source: 'ai_draft',
    created_at: '2026-12-14T08:00:00Z',
    summary: 'Добавлен вывод о забытых автопродлениях подписок',
    rationale: 'Подтверждено в R01 и M02: сдвиг фокуса на календарь списаний.',
    cited_source_ids: ['R01', 'M02', 'X99'],
  }

  const model = buildImpactMapModel({
    overview: affectedOverview,
    latestAnalysisVersion,
    analysis: {
      summary: 'Итог анализа',
      findings: [{ id: 'f1', text: 'Вывод 1', cited_source_ids: ['R01'] }],
      hypothesis_verdicts: [],
      next_actions: [],
    },
    materials,
  })

  assert.deepEqual(model.sources, [
    { code: 'R01', materialId: 'mat-r01', title: 'Интервью со студентом 1' },
    { code: 'M02', materialId: 'mat-m02', title: 'Заметка с кафедры' },
    { code: 'X99', materialId: null, title: null },
  ])
  assert.equal(model.decisionSummary, 'Добавлен вывод о забытых автопродлениях подписок')
  assert.equal(model.decisionRationale, 'Подтверждено в R01 и M02: сдвиг фокуса на календарь списаний.')
  assert.equal(model.version, 2)
  assert.equal(model.authorName, 'Анна')
  assert.deepEqual(model.targets.map(t => t.key), ['smarter', 'canvas'])
  assert.deepEqual(model.targets.map(t => t.toolId), ['smarter', 'canvas'])

  const impactHtml = renderToStaticMarkup(createElement(ImpactMap, {
    model,
    onOpenMaterial: () => {},
    onOpenTool: () => {},
    variant: 'overview',
  }))
  assert.match(impactHtml, /class="impact-map impact-map--overview"/)
  assert.match(impactHtml, /<button[^>]*class="impact-map-source-btn"[^>]*>R01<\/button>/)
  assert.match(impactHtml, /<button[^>]*class="impact-map-source-btn"[^>]*>M02<\/button>/)
  // Несуществующий источник X99 рендерится как статичный бейдж, а не кнопка.
  assert.match(impactHtml, /<span class="impact-map-source-pill">X99<\/span>/)
  assert.match(impactHtml, /Добавлен вывод о забытых автопродлениях подписок/)
  assert.match(impactHtml, /Причина: Подтверждено в R01 и M02: сдвиг фокуса на календарь списаний\./)
  assert.match(impactHtml, />SMARTER/)
  assert.match(impactHtml, />Lean Canvas/)
  assert.doesNotMatch(impactHtml, /User Story Map|Бэклог|Спринт|ИКР/)

  // Фолбэк источников из findings при ручном сохранении без cited_source_ids в версии.
  const manualModel = buildImpactMapModel({
    overview: affectedOverview,
    latestAnalysisVersion: {
      version: 3,
      author_user_id: 'u1',
      author_name: 'Анна',
      source: 'manual',
      created_at: '2026-12-14T08:05:00Z',
      rationale: null,
      summary: null,
      cited_source_ids: [],
    },
    analysis: {
      summary: 'Ручная сводка после интервью.',
      findings: [{ id: 'f1', text: 'Вывод', cited_source_ids: ['R01'] }],
      hypothesis_verdicts: [],
      next_actions: [],
    },
    materials,
  })
  assert.deepEqual(manualModel.sources.map(s => s.code), ['R01'])
  assert.equal(manualModel.decisionSummary, 'Ручная сводка после интервью.')

  // При отсутствии needs_review карта не рендерится.
  const cleanModel = buildImpactMapModel({
    overview: {
      ...affectedOverview,
      phases: affectedOverview.phases.map(p => ({
        ...p,
        modules: p.modules.map(m => ({ ...m, needs_review: false, review_trigger: null })),
      })),
    },
    latestAnalysisVersion,
    analysis: null,
    materials,
  })
  assert.equal(cleanModel.targets.length, 0)
  assert.equal(renderToStaticMarkup(createElement(ImpactMap, { model: cleanModel })), '')

  // Встраивание в ResearchAnalysisView (вкладка «Анализ») и ProjectOverview.
  const analysisHtml = renderToStaticMarkup(createElement(ResearchAnalysisView, {
    materials,
    planHypotheses: [],
    onChange: () => {},
    analysis: {
      summary: 'Итог анализа',
      findings: [{ id: 'f1', text: 'Вывод', cited_source_ids: ['R01'] }],
      hypothesis_verdicts: [],
      next_actions: [],
    },
    impactMap: createElement(ImpactMap, {
      model,
      onOpenMaterial: () => {},
      onOpenTool: () => {},
      variant: 'analysis',
    }),
  }))
  assert.match(analysisHtml, /impact-map--analysis/)
  assert.match(analysisHtml, /Карта последствий исследования/)
})

test('Идея 6.1 (Canvas): баннер причины пересмотра, подсветка 3 блоков и подтверждение без автоперезаписи', async () => {
  const {
    Canvas,
    CANVAS_REVIEW_PRIORITY_BLOCKS,
    getCanvasReviewBanner,
  } = await vite.ssrLoadModule('/src/workspace/Canvas.tsx')

  assert.deepEqual(CANVAS_REVIEW_PRIORITY_BLOCKS, ['problem', 'uvp', 'customer_segments'])
  assert.equal(getCanvasReviewBanner(false, 'research_analysis'), null)

  const analysisBanner = getCanvasReviewBanner(true, 'research_analysis')
  assert.ok(analysisBanner)
  assert.match(analysisBanner.reason, /Анализ исследования/)
  assert.deepEqual(analysisBanner.priorityBlocks, ['problem', 'uvp', 'customer_segments'])

  const fallbackBanner = getCanvasReviewBanner(true, null)
  assert.ok(fallbackBanner)
  assert.match(fallbackBanner.reason, /Обновился предыдущий этап/)
  assert.deepEqual(fallbackBanner.priorityBlocks, ['problem', 'uvp', 'customer_segments'])

  const reviewCanvasHtml = renderToStaticMarkup(createElement(Canvas, {
    value: { problem: [{ id: 'c1', text: 'Исходная проблема' }] },
    onChange: () => {},
    needsReview: true,
    reviewTrigger: 'research_analysis',
    onConfirmReviewed: () => {},
  }))

  assert.match(reviewCanvasHtml, /class="canvas-review-banner"/)
  assert.match(reviewCanvasHtml, /Анализ исследования/)
  assert.match(reviewCanvasHtml, /Проверено — сохранить актуальность/)
  assert.match(reviewCanvasHtml, /Исходная проблема/)

  // Подсвечены ровно 3 стартовых блока: Проблема, ЦП, Сегменты клиентов.
  assert.equal((reviewCanvasHtml.match(/canvas-block--review-focus/g) ?? []).length, 3)
  assert.equal((reviewCanvasHtml.match(/Сверить сначала/g) ?? []).length, 3)

  const problemBlock = reviewCanvasHtml.match(/<section class="canvas-block canvas-block--problem[^"]*"[\s\S]*?<\/section>/)?.[0] ?? ''
  const uvpBlock = reviewCanvasHtml.match(/<section class="canvas-block canvas-block--uvp[^"]*"[\s\S]*?<\/section>/)?.[0] ?? ''
  const segmentsBlock = reviewCanvasHtml.match(/<section class="canvas-block canvas-block--customer-segments[^"]*"[\s\S]*?<\/section>/)?.[0] ?? ''
  const solutionBlock = reviewCanvasHtml.match(/<section class="canvas-block canvas-block--solution[^"]*"[\s\S]*?<\/section>/)?.[0] ?? ''
  const channelsBlock = reviewCanvasHtml.match(/<section class="canvas-block canvas-block--channels[^"]*"[\s\S]*?<\/section>/)?.[0] ?? ''

  assert.match(problemBlock, /canvas-block--review-focus/)
  assert.match(uvpBlock, /canvas-block--review-focus/)
  assert.match(segmentsBlock, /canvas-block--review-focus/)
  assert.doesNotMatch(solutionBlock, /canvas-block--review-focus/)
  assert.doesNotMatch(channelsBlock, /canvas-block--review-focus/)

  // Когда needsReview=false, баннера и подсветки пересмотра нет, сохраняется обычный starter-режим.
  const cleanCanvasHtml = renderToStaticMarkup(createElement(Canvas, {
    value: {},
    onChange: () => {},
    needsReview: false,
    reviewTrigger: null,
  }))
  assert.doesNotMatch(cleanCanvasHtml, /canvas-review-banner/)
  assert.doesNotMatch(cleanCanvasHtml, /canvas-block--review-focus/)
  assert.match(cleanCanvasHtml, /Начните здесь/)
})

test('Идея 6.1 (edge-cases): ImpactMap не приписывает устаревание от Lean Canvas/Плана старому анализу R01', async () => {
  const { buildImpactMapModel, ImpactMap } = await vite.ssrLoadModule('/src/workspace/ImpactMap.tsx')
  const storyOverview = {
    project_id: baseProject.id,
    title: baseProject.title,
    onboarding_completed: true,
    recommended_step: 'Пересмотреть User Story Map',
    current_stage: 'story_map',
    project_status: 'in_progress',
    phases: [
      {
        key: 'design',
        title: 'Проектирование',
        done: 2,
        total: 3,
        modules: [
          { key: 'smarter', title: 'SMARTER', status: 'done', needs_review: false, review_trigger: null },
          { key: 'canvas', title: 'Lean Canvas', status: 'done', needs_review: false, review_trigger: null },
          { key: 'story_map', title: 'User Story Map', status: 'done', needs_review: true, review_trigger: 'canvas' },
        ],
      },
    ],
  }
  const olderAnalysisVersion = {
    version: 2,
    author_user_id: 'u1',
    author_name: 'Анна',
    source: 'ai_draft',
    created_at: '2026-12-13T10:00:00Z',
    summary: 'Старый анализ R01',
    rationale: 'Старая причина по R01',
    cited_source_ids: ['R01'],
  }

  // На Обзоре: показывается фактический источник Lean Canvas и цель User Story Map, без ложного R01 и старой причины.
  const overviewModel = buildImpactMapModel({
    overview: storyOverview,
    latestAnalysisVersion: olderAnalysisVersion,
    analysis: { summary: 'Старый итог', findings: [{ id: 'f1', text: 'Вывод', cited_source_ids: ['R01'] }], hypothesis_verdicts: [], next_actions: [] },
    materials: [{ id: 'm1', project_id: baseProject.id, code: 'R01', title: 'R01', kind: 'interview', status: 'conducted', conducted_at: null, plan_action_ref: null, created_by: 'u1', content: 'Текст', created_at: '2026-12-13T09:00:00Z' }],
  })
  assert.equal(overviewModel.sources.length, 0)
  assert.equal(overviewModel.decisionSummary, null)
  assert.equal(overviewModel.decisionRationale, null)
  assert.equal(overviewModel.version, null)
  assert.deepEqual(overviewModel.targets.map(t => t.key), ['story_map'])

  const html = renderToStaticMarkup(createElement(ImpactMap, { model: overviewModel, variant: 'overview' }))
  assert.match(html, /Lean Canvas/)
  assert.match(html, /User Story Map/)
  assert.doesNotMatch(html, /R01|Старая причина|Старый анализ/)

  // Во вкладке «Анализ» (onlyAnalysisTriggered: true) при отсутствии триггера research_analysis карта не показывается.
  const analysisOnlyModel = buildImpactMapModel({
    overview: storyOverview,
    latestAnalysisVersion: olderAnalysisVersion,
    analysis: null,
    materials: [],
    onlyAnalysisTriggered: true,
  })
  assert.equal(analysisOnlyModel.targets.length, 0)
  assert.equal(renderToStaticMarkup(createElement(ImpactMap, { model: analysisOnlyModel, variant: 'analysis' })), '')
})

test('Обзор: бейдж backlog, подсказки in_progress, раздельная готовность, cycle_time и компактный ImpactMap', async () => {
  const { buildImpactMapModel, ImpactMap } = await vite.ssrLoadModule('/src/workspace/ImpactMap.tsx')

  const backlogDone = projectsMod.getOverviewModuleDisplay({
    key: 'backlog',
    title: 'Бэклог',
    status: 'done',
    needs_review: false,
    review_trigger: null,
  })
  assert.equal(backlogDone.badgeKind, 'status')
  assert.equal(backlogDone.badgeLabel, 'Есть оценённая задача')
  assert.equal(backlogDone.note, null)

  for (const key of ['ikr', 'research_plan', 'research_analysis', 'smarter', 'canvas', 'story_map', 'backlog', 'sprint']) {
    const inProgress = projectsMod.getOverviewModuleDisplay({
      key,
      title: key,
      status: 'in_progress',
      needs_review: false,
      review_trigger: null,
    })
    assert.equal(inProgress.badgeLabel, 'В работе')
    assert.ok(inProgress.note && inProgress.note.length > 0, `Ожидается подсказка in_progress для ${key}`)
  }

  const freshOverview = {
    project_id: baseProject.id,
    title: baseProject.title,
    onboarding_completed: true,
    recommended_step: 'Перейти к задачам',
    current_stage: 'backlog',
    project_status: 'in_progress',
    cycle_time: { median_hours: 4.5, sample_size: 3 },
    phases: [
      {
        key: 'design',
        title: 'Проектирование',
        done: 2,
        total: 3,
        modules: [
          { key: 'smarter', title: 'SMARTER', status: 'done', needs_review: false, review_trigger: null },
          { key: 'canvas', title: 'Lean Canvas', status: 'in_progress', needs_review: false, review_trigger: null },
          { key: 'backlog', title: 'Бэклог', status: 'done', needs_review: false, review_trigger: null },
        ],
      },
    ],
  }

  const freshHtml = renderToStaticMarkup(createElement(ProjectOverview, {
    project: baseProject,
    members: [],
    overview: freshOverview,
    onOpenTeam: () => {},
    onOpen: () => {},
    onSave: async () => {},
  }))

  assert.match(freshHtml, /Заполненность:/)
  assert.match(freshHtml, /Заполнено 2 из 3 разделов\./)
  assert.match(freshHtml, /Актуальность:/)
  assert.match(freshHtml, /Все разделы актуальны/)
  assert.match(freshHtml, /Медиана выполнения: 4,5 ч \(3 задачи\)/)
  assert.match(freshHtml, /Есть оценённая задача/)
  assert.match(freshHtml, /Для завершения заполните основные блоки Lean Canvas\./)

  const staleOverview = {
    ...freshOverview,
    cycle_time: { median_hours: null, sample_size: 0 },
    phases: [
      {
        key: 'design',
        title: 'Проектирование',
        done: 2,
        total: 2,
        modules: [
          { key: 'smarter', title: 'SMARTER', status: 'done', needs_review: true, review_trigger: 'research_analysis' },
          { key: 'canvas', title: 'Lean Canvas', status: 'done', needs_review: true, review_trigger: 'research_analysis' },
        ],
      },
    ],
  }

  const staleHtml = renderToStaticMarkup(createElement(ProjectOverview, {
    project: baseProject,
    members: [],
    overview: staleOverview,
    onOpenTeam: () => {},
    onOpen: () => {},
    onSave: async () => {},
  }))
  assert.match(staleHtml, /Требуют пересмотра: 2/)
  assert.match(staleHtml, /Медиана выполнения: нет данных/)

  const model = buildImpactMapModel({
    overview: staleOverview,
    latestAnalysisVersion: {
      version: 2,
      author_user_id: 'u1',
      author_name: 'Анна',
      source: 'ai_draft',
      created_at: '2026-12-14T08:00:00Z',
      summary: 'Краткий вывод',
      rationale: 'Причина пересмотра',
      cited_source_ids: ['R01'],
    },
    analysis: null,
    materials: [],
  })

  const overviewImpactHtml = renderToStaticMarkup(createElement(ImpactMap, {
    model,
    onOpenTool: () => {},
    variant: 'overview',
  }))
  assert.match(overviewImpactHtml, /Подробнее в Анализе/)
  assert.doesNotMatch(overviewImpactHtml, /impact-map-target-hint/)
  assert.doesNotMatch(overviewImpactHtml, />Критерии цели и измеримость</)

  const analysisImpactHtml = renderToStaticMarkup(createElement(ImpactMap, {
    model,
    onOpenTool: () => {},
    variant: 'analysis',
  }))
  assert.doesNotMatch(analysisImpactHtml, /Подробнее в Анализе/)
  assert.match(analysisImpactHtml, /impact-map-target-hint/)
  assert.match(analysisImpactHtml, /Критерии цели и измеримость/)

  const overviewCss = readFileSync(join(root, 'src', 'workspace', 'projectOverview.css'), 'utf8')
  assert.match(overviewCss, /@container \(max-width:\s*380px\)[\s\S]*\.overview-team-strip > button,\s*\r?\n\s*\.overview-review-action/)
  assert.doesNotMatch(overviewCss, /@container \(max-width:\s*380px\)[\s\S]*\.overview-team-strip button\s*,/)

  const overviewSrc = readFileSync(join(root, 'src', 'workspace', 'ProjectOverview.tsx'), 'utf8')
  assert.match(overviewSrc, /onOpenAnalysis:\s*\(\)\s*=>\s*onOpenModule\('research_analysis'\)/)
})

test('P3-04: при 7/7 и наличии needs_review верхняя карточка приоритетно ведёт на пересмотр вместо «Открыть ИИ-тренер»', () => {
  const make7of7Overview = reviewKeys => ({
    project_id: baseProject.id,
    title: baseProject.title,
    onboarding_completed: true,
    recommended_step: 'Уточнить цели проекта',
    current_stage: null,
    project_status: 'completed',
    phases: [
      {
        key: 'research',
        title: 'Исследование',
        done: 3,
        total: 3,
        modules: [
          { key: 'ikr', title: 'ИКР', status: 'done', needs_review: false, review_trigger: null },
          { key: 'research_plan', title: 'План исследования', status: 'done', needs_review: false, review_trigger: null },
          { key: 'research_analysis', title: 'Анализ исследования', status: 'done', needs_review: false, review_trigger: null },
        ],
      },
      {
        key: 'design',
        title: 'Проектирование',
        done: 3,
        total: 3,
        modules: [
          {
            key: 'smarter',
            title: 'SMARTER',
            status: 'done',
            needs_review: reviewKeys.includes('smarter'),
            review_trigger: reviewKeys.includes('smarter') ? 'research_analysis' : null,
          },
          {
            key: 'canvas',
            title: 'Lean Canvas',
            status: 'done',
            needs_review: reviewKeys.includes('canvas'),
            review_trigger: reviewKeys.includes('canvas') ? 'research_analysis' : null,
          },
          {
            key: 'story_map',
            title: 'User Story Map',
            status: 'done',
            needs_review: reviewKeys.includes('story_map'),
            review_trigger: reviewKeys.includes('story_map') ? 'canvas' : null,
          },
        ],
      },
      {
        key: 'delivery',
        title: 'Реализация',
        done: 1,
        total: 1,
        modules: [
          {
            key: 'backlog',
            title: 'Бэклог',
            status: 'done',
            needs_review: reviewKeys.includes('backlog'),
            review_trigger: reviewKeys.includes('backlog') ? 'story_map' : null,
          },
        ],
      },
    ],
  })

  // 1. 7/7 с 2 разделами needs_review: true -> предупреждение в верхней карточке, CTA в первый раздел пересмотра, без второго баннера.
  const reviewOverview = make7of7Overview(['smarter', 'canvas'])
  const reviewCopy = projectsMod.getRecommendedStepCopy(reviewOverview)
  assert.equal(reviewCopy.title, '7 из 7 заполнено · 2 требуют пересмотра')
  assert.equal(reviewCopy.ctaLabel, 'Пересмотреть SMARTER')
  assert.equal(reviewCopy.toolId, 'smarter')
  assert.equal(reviewCopy.moduleKey, 'smarter')
  assert.equal(reviewCopy.isTrainer, false)
  assert.equal(reviewCopy.isReviewWarning, true)
  assert.match(reviewCopy.hint, /Анализ исследования/)

  const singleReviewCopy = projectsMod.getRecommendedStepCopy(make7of7Overview(['canvas']))
  assert.equal(singleReviewCopy.title, '7 из 7 заполнено · 1 требует пересмотра')
  assert.equal(singleReviewCopy.ctaLabel, 'Пересмотреть Lean Canvas')
  assert.equal(singleReviewCopy.toolId, 'canvas')

  const reviewHtml = renderToStaticMarkup(createElement(ProjectOverview, {
    project: baseProject,
    members: [],
    overview: reviewOverview,
    onOpenTeam: () => {},
    onOpen: () => {},
    onSave: async () => {},
  }))
  assert.equal((reviewHtml.match(/class="overview-recommendation"/g) ?? []).length, 1)
  assert.match(reviewHtml, /<p>Требуется пересмотр<\/p>/)
  assert.doesNotMatch(reviewHtml, /<p>Рекомендованный шаг<\/p>/)
  assert.match(reviewHtml, /7 из 7 заполнено · 2 требуют пересмотра/)
  assert.match(reviewHtml, />Пересмотреть SMARTER/)
  assert.doesNotMatch(reviewHtml, /Открыть ИИ-тренер/)

  // 2. 7/7 без needs_review -> прежнее завершённое состояние и CTA «Открыть ИИ-тренер».
  const cleanOverview = make7of7Overview([])
  const cleanCopy = projectsMod.getRecommendedStepCopy(cleanOverview)
  assert.equal(cleanCopy.title, 'Уточнить цели проекта')
  assert.equal(cleanCopy.ctaLabel, 'Открыть ИИ-тренер')
  assert.equal(cleanCopy.toolId, 'trainer')
  assert.equal(cleanCopy.isTrainer, true)
  assert.equal(cleanCopy.isReviewWarning, false)

  const cleanHtml = renderToStaticMarkup(createElement(ProjectOverview, {
    project: baseProject,
    members: [],
    overview: cleanOverview,
    onOpenTeam: () => {},
    onOpen: () => {},
    onSave: async () => {},
  }))
  assert.equal((cleanHtml.match(/class="overview-recommendation"/g) ?? []).length, 1)
  assert.match(cleanHtml, /<p>Рекомендованный шаг<\/p>/)
  assert.doesNotMatch(cleanHtml, /<p>Требуется пересмотр<\/p>/)
  assert.match(cleanHtml, /Открыть ИИ-тренер/)
})
