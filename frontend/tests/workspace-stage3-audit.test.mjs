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

const [
  { createEmptyCanvas },
  { formatArtifactSaveStatus },
  { ApiError },
  { Canvas },
  { Ikr, checkIkrImplementationBias },
  { Research, resolveResearchNextStep, summarizeResearchCollapsedSections },
  { ResearchAnalysisView },
  { Smarter },
  { Sprints, getSprintStartBlockers },
  { StoryMap, getStoryMapReviewBanner },
  { Theory, shouldDefaultTheoryNavOpen },
  { Trainer, resolveDraftDestination },
  {
    buildRebuildDraftPrompt,
    firstDraftPatchField,
    formatStaleRevisions,
    parseStaleDraftDetails,
  },
] = await Promise.all([
  vite.ssrLoadModule('/src/api/artifacts.ts'),
  vite.ssrLoadModule('/src/workspace/useSaveQueue.ts'),
  vite.ssrLoadModule('/src/api/client.ts'),
  vite.ssrLoadModule('/src/workspace/Canvas.tsx'),
  vite.ssrLoadModule('/src/workspace/Ikr.tsx'),
  vite.ssrLoadModule('/src/workspace/Research.tsx'),
  vite.ssrLoadModule('/src/workspace/ResearchMaterials.tsx'),
  vite.ssrLoadModule('/src/workspace/Smarter.tsx'),
  vite.ssrLoadModule('/src/workspace/Sprints.tsx'),
  vite.ssrLoadModule('/src/workspace/StoryMap.tsx'),
  vite.ssrLoadModule('/src/workspace/Theory.tsx'),
  vite.ssrLoadModule('/src/workspace/Trainer.tsx'),
  vite.ssrLoadModule('/src/workspace/hooks/useWorkspaceTrainer.ts'),
])

test('Вкладки: активная вкладка сохраняет полное имя, а WorkspacePanel содержит список открытых вкладок', () => {
  const tabFocusCss = readFileSync(join(root, 'src', 'workspace', 'workspaceTabFocus.css'), 'utf8')
  const workspaceCss = readFileSync(join(root, 'src', 'workspace', 'workspace.css'), 'utf8')
  const panelSource = readFileSync(join(root, 'src', 'workspace', 'WorkspacePanel.tsx'), 'utf8')

  assert.match(tabFocusCss, /\.workspace-tabs\s+\.workspace-tab--active[\s\S]*max-content/)
  assert.match(workspaceCss, /\.workspace-tab\.workspace-tab--active[\s\S]*min-width:\s*max-content/)
  assert.match(workspaceCss, /\.workspace-tab:not\(\.workspace-tab--active\)/)
  assert.match(panelSource, /workspace-tabs-list-trigger/)
  assert.match(panelSource, /workspace-tabs-menu/)
  assert.match(panelSource, /Открытые вкладки панели/)
  assert.match(panelSource, /aria-label=\{meta\.tabLabel\(tool\)\}/)
  assert.match(panelSource, /document\.addEventListener\('pointerdown', handleOutsidePointerDown\)/)
})

test('ИКР: отображает шаги 1 -> 2, связку и реактивный статус сохранения рядом с полями', () => {
  assert.deepEqual(formatArtifactSaveStatus('idle', ''), { tone: 'idle', label: 'Автосохранение' })
  assert.deepEqual(formatArtifactSaveStatus('saving', ''), { tone: 'saving', label: 'Сохраняется…' })
  assert.deepEqual(formatArtifactSaveStatus('saved', ''), { tone: 'saved', label: 'Сохранено' })
  assert.deepEqual(formatArtifactSaveStatus('saved', 'Сбой сети'), { tone: 'error', label: 'Ошибка сохранения' })

  const savedHtml = renderToStaticMarkup(createElement(Ikr, {
    value: { levels: ['A', 'B', 'C'], funnel: [{ id: 'f1', text: 'Шаг', order: 1 }] },
    onChange: () => {},
    error: '',
    saveStatus: 'saved',
  }))
  assert.match(savedHtml, /Шаг 1\. Три уровня[\s\S]*→[\s\S]*Шаг 2\. Воронка ИКР/)
  assert.match(savedHtml, /<div class="ikr-step-connector"><svg[^>]*aria-hidden="true"/)
  assert.match(savedHtml, /artifact-save-status--saved"[^>]*>Сохранено</)

  const errHtml = renderToStaticMarkup(createElement(Ikr, {
    value: { levels: ['', '', ''], funnel: [] },
    onChange: () => {},
    error: 'Сервер недоступен',
    saveStatus: 'error',
  }))
  assert.match(errHtml, /artifact-save-status--error"[^>]*>Ошибка сохранения</)
  assert.match(errHtml, /role="alert">Сервер недоступен</)
})

test('План исследования: сворачивает второстепенные блоки по умолчанию без потери данных и показывает ориентир и статус', () => {
  const emptyStep = resolveResearchNextStep({ goals: [], questions: [] }, 0)
  assert.match(emptyStep.text, /минимум 1 цель и 1 исследовательский вопрос/)
  assert.equal(emptyStep.targetTab, undefined)

  const materialsStep = resolveResearchNextStep(
    { goals: [{ id: 'g1', text: 'Цель' }], questions: [{ id: 'q1', text: 'Вопрос' }] },
    0,
  )
  assert.equal(materialsStep.targetTab, 'materials')

  const analysisStep = resolveResearchNextStep(
    { goals: [{ id: 'g1', text: 'Цель' }], questions: [{ id: 'q1', text: 'Вопрос' }] },
    2,
  )
  assert.equal(analysisStep.targetTab, 'analysis')

  const html = renderToStaticMarkup(createElement(Research, {
    plan: {
      goals: [{ id: 'g1', text: 'Проверить сценарий' }],
      questions: [{ id: 'q1', text: 'Сколько времени занимает?' }],
      hypotheses: [{ id: 'h1', text: 'Сократится вдвое', method: 'Интервью', criterion: '≤ 5 мин' }],
      audience: 'Студенты 2 курса',
      methods: ['Интервью'],
      tasks: [{ id: 't1', text: 'Провести 5 интервью', deadline: '2026-12-16', owner: 'Иван' }],
      outcomes: 'Отчёт по болям',
      expanded: null,
    },
    onChange: () => {},
    onTabChange: () => {},
    error: '',
    saveStatus: 'saving',
    materialEditor: { draft: null, initial: null, saving: false },
    setMaterialEditor: () => {},
    materials: [],
  }))
  assert.match(html, /class="research-plan-status-bar"/)
  assert.match(html, /Перейти к материалам/)
  assert.match(html, /Сохраняется…/)
  assert.match(html, /<details class="research-collapsible research-hypotheses-details">/)
  assert.match(html, /<details class="research-more research-collapsible">/)
  assert.doesNotMatch(html, /<details[^>]*research-collapsible[^>]*\bopen\b/)
  assert.match(html, /Сократится вдвое/)
  assert.match(html, /Провести 5 интервью/)
  assert.match(html, /Отчёт по болям/)
})

test('SMARTER: честно разделяет заполненность полей и качество цели команды', () => {
  const fullHtml = renderToStaticMarkup(createElement(Smarter, {
    value: {
      criteria: {
        specific: 'Чёткая формулировка первого критерия',
        measurable: 'Метрика не менее 80 процентов команд',
        achievable: 'Доступные ресурсы команды на две недели',
        relevant: 'Связь с учебным продуктом УрФУ',
        time_bound: 'Завершить к 19 декабря 2026 года',
        evaluate: 'Еженедельная проверка по журналу',
        reevaluate: 'Корректировка по итогам демо встречи',
      },
      expanded: null,
    },
    onChange: () => {},
    error: '',
  }))
  assert.match(fullHtml, /Заполнено 7 из 7 полей/)
  assert.match(fullHtml, /Качество цели проверяет команда \(заполненность ≠ оценка\)/)
  assert.doesNotMatch(fullHtml, /data-eval="ready"/)
})

test('Спринты: перечисляет условия разблокировки рядом с кнопкой запуска и отделяет ошибки в sprints-alerts', () => {
  const baseSprint = {
    id: 's1',
    title: 'Спринт 1',
    status: 'draft',
    goal: 'Запуск',
    start_date: null,
    end_date: null,
    capacity_unit: 'hours',
    capacity_limit: 10,
    team_availability: { members: [], reserve_hours: 0, notes: '' },
    implementation_plan: [],
    items: [],
    definition_of_done: '',
    capacity_summary: {
      capacity_unit: 'hours',
      capacity_limit: 10,
      raw_member_hours: 10,
      available_hours: 10,
      reserve_hours: 0,
      planned_total: 4,
      remaining_capacity: 6,
      over_capacity: false,
      unestimated_item_ids: [],
      unestimated_count: 0,
    },
    version: 1,
  }
  assert.deepEqual(getSprintStartBlockers(baseSprint, [baseSprint]), ['укажите дату начала и окончания'])
  assert.deepEqual(
    getSprintStartBlockers(
      {
        ...baseSprint,
        start_date: '2026-12-20',
        end_date: '2026-12-10',
        capacity_summary: { ...baseSprint.capacity_summary, over_capacity: true },
      },
      [baseSprint, { ...baseSprint, id: 's2', status: 'active' }],
    ),
    [
      'дата окончания раньше даты начала',
      'завершите текущий активный спринт',
      'уменьшите объём или увеличьте лимит ёмкости',
    ],
  )

  const html = renderToStaticMarkup(createElement(Sprints, {
    sprints: [baseSprint],
    activeSprintId: 's1',
    backlogItems: [],
    members: [],
    onSelectSprint: () => {},
    onChangeSprints: () => {},
    onCreateSprint: async () => {},
    error: 'Очень длинная ошибка сохранения спринта, которая не должна сдвигать кнопку запуска',
  }))
  assert.match(html, /class="sprints-launch-group"/)
  assert.match(html, /aria-describedby="sprint-launch-hint"/)
  assert.match(html, /id="sprint-launch-hint"[^>]*>Для запуска: укажите дату начала и окончания\./)
  assert.match(html, /class="sprints-alerts"/)
  assert.match(html, /Очень длинная ошибка сохранения спринта/)
})

test('Тренер: на узкой панели цитата и карточка Apply идут до свёрнутых шагов агента', () => {
  const html = renderToStaticMarkup(createElement(Trainer, {
    dialog: {
      id: 'd1',
      title: 'Анализ R01',
      messages: [{
        id: 'm1',
        role: 'trainer',
        mode: 'research_analysis',
        text: 'Нашли проблему с поиском слотов.',
        cited_source_ids: ['R01'],
        evidence_quotes: [{ source_id: 'R01', quote: 'Трудно выбрать время' }],
        agent_steps: [{ seq: 1, type: 'tool', label_ru: 'Чтение R01', tool_name: 'read_material', status: 'ok', duration_ms: 42 }],
        draft: {
          id: 'dr1',
          target_kind: 'artifact',
          artifact_type: 'research_analysis',
          status: 'pending',
          summary: 'Добавить вывод по R01',
          patch: { summary: 'Проблема со слотами' },
        },
      }],
    },
    draft: '',
    materials: [],
    materialIds: [],
    draftErrors: {},
    draftOperations: new Map(),
    busy: false,
    mode: 'research_analysis',
    onDraft: () => {},
    onMaterialIds: () => {},
    onSend: () => {},
    onApplyDraft: async () => {},
    onDismissDraft: async () => {},
    onManualFinding: () => {},
  }))

  const quotePos = html.indexOf('trainer-citations')
  const applyPos = html.indexOf('>Применить<')
  const stepsPos = html.indexOf('<details class="trainer-steps">')
  assert.ok(quotePos >= 0 && applyPos > quotePos && stepsPos > applyPos, html)
  assert.doesNotMatch(html, /<details class="trainer-steps"[^>]*\bopen\b/)
  assert.match(html, /Технические шаги агента \(1\)/)

  const trainerCss = readFileSync(join(root, 'src', 'workspace', 'trainer.css'), 'utf8')
  assert.match(trainerCss, /@container \(max-width: 440px\)[\s\S]*\.trainer-proposal-preview[\s\S]*max-height: 140px/)
})

test('projectExport.css содержит правила разрывов страниц и переносов для @media print', () => {
  const css = readFileSync(join(root, 'src', 'projectExport.css'), 'utf8')
  const printBlock = css.slice(css.indexOf('@media print'))
  assert.match(printBlock, /break-inside:\s*avoid/)
  assert.match(printBlock, /orphans:\s*3/)
  assert.match(printBlock, /widows:\s*3/)
  assert.match(printBlock, /overflow-wrap:\s*anywhere/)
  assert.match(printBlock, /word-break:\s*break-word/)
})

test('Trainer DRAFT_STALE: блокирует Apply, показывает версии и кнопку пересборки + точное назначение ProposalCard', () => {
  const err = new ApiError(409, 'DRAFT_STALE', 'Артефакт был изменён после создания черновика', {
    base_revisions: { artifact: 1 },
    current_revisions: { artifact: 2 },
  })
  const info = parseStaleDraftDetails(err)
  assert.deepEqual(info.baseRevisions, { artifact: 1 })
  assert.deepEqual(info.currentRevisions, { artifact: 2 })
  assert.equal(formatStaleRevisions(info), 'Версия артефакта: была v1 → сейчас v2')
  const backlogStaleInfo = parseStaleDraftDetails(new ApiError(409, 'DRAFT_STALE', 'Бэклог изменён', {
    base_revisions: { backlog_version: 3 },
    current_revisions: { backlog_version: 4 },
  }))
  assert.equal(formatStaleRevisions(backlogStaleInfo), 'Версия бэклога: была v3 → сейчас v4')

  const staleDraft = {
    id: 'dr-stale',
    target_kind: 'artifact',
    artifact_type: 'smarter',
    target_id: null,
    scope: 'field',
    target_field: 'measurable',
    target_label: 'M — Измеримость',
    status: 'pending',
    summary: 'Уточнить измеримость цели',
    patch: { measurable: '80% команд' },
    base_revisions: { artifact: 1 },
    cited_source_ids: [],
  }
  assert.equal(firstDraftPatchField(staleDraft), 'measurable')
  assert.equal(firstDraftPatchField({
    ...staleDraft,
    artifact_type: 'research_analysis',
    scope: 'full',
    target_field: null,
    target_label: null,
    patch: { summary: 'Синтез', findings: [{ id: 'f1', text: 'Вывод' }] },
  }), null)
  assert.equal(resolveDraftDestination(staleDraft, []), 'SMARTER · M — Измеримость')
  assert.match(buildRebuildDraftPrompt(staleDraft, 'M — Измеримость'), /Пересобери черновик.*SMARTER.*M — Измеримость/)

  const html = renderToStaticMarkup(createElement(Trainer, {
    dialog: {
      id: 'd1',
      title: 'SMARTER',
      messages: [{
        id: 'm1',
        role: 'trainer',
        mode: 'smarter',
        text: 'Черновик готов.',
        draft: staleDraft,
      }],
    },
    draft: '',
    materials: [],
    materialIds: [],
    draftErrors: {},
    staleDrafts: { [staleDraft.id]: info },
    draftOperations: new Map(),
    busy: false,
    mode: 'smarter',
    onDraft: () => {},
    onMaterialIds: () => {},
    onSend: () => {},
    onApplyDraft: async () => {},
    onDismissDraft: async () => {},
    onRebuildDraft: async () => {},
    onManualFinding: () => {},
  }))

  assert.match(html, /Куда применится: <strong>SMARTER · M — Измеримость<\/strong>/)
  assert.match(html, /trainer-proposal-state--stale">Устарел</)
  assert.match(html, /Версия артефакта: была v1 → сейчас v2/)
  assert.match(html, /Пересобрать по последней версии/)
  assert.match(html, /<button[^>]*disabled=""[^>]*>[\s\S]*?Применить/)
  assert.match(html, /<button type="button" class="trainer-dismiss">Отклонить<\/button>/)
})

test('WorkspacePanel и CSS: неактивные вкладки >= 108px, подписи Левая/Правая панель и Переместить сюда в меню +', () => {
  const tabFocusCss = readFileSync(join(root, 'src', 'workspace', 'workspaceTabFocus.css'), 'utf8')
  const panelSource = readFileSync(join(root, 'src', 'workspace', 'WorkspacePanel.tsx'), 'utf8')

  assert.match(tabFocusCss, /min-width:\s*116px/)
  assert.match(tabFocusCss, /min-width:\s*108px/)
  assert.match(panelSource, /Левая панель/)
  assert.match(panelSource, /Правая панель/)
  assert.match(panelSource, /Открыто в левой панели/)
  assert.match(panelSource, /Открыто в правой панели/)
  assert.match(panelSource, /Переместить сюда/)
  assert.match(panelSource, /aria-label=\{`Переместить «\$\{isTheoryTab\(tool\) \? 'Теория' : tools\[tool\]\.label\}» сюда`\}/)
  assert.match(panelSource, /dispatchLayout\(\{ type: 'move', panel: panel\.id, tool: existingInOther \}\)/)
})

test('План и Анализ 369px: сводка на свёрнутых details, маркер «нужно заполнить», textarea вывода и видимая кнопка Удалить', () => {
  const emptyCollapsed = summarizeResearchCollapsedSections({
    goals: [],
    questions: [],
    hypotheses: [{ id: 'h1', text: '', method: '', criterion: '' }],
    audience: '',
    methods: [],
    tasks: [],
    outcomes: '',
    expanded: null,
  })
  assert.equal(emptyCollapsed.hasBlankHypothesisStub, true)
  assert.equal(emptyCollapsed.extraNeedsFill, true)
  assert.equal(emptyCollapsed.extraSummary, 'методов: 0 · задач: 0 · результаты: нет')

  const emptyPlanHtml = renderToStaticMarkup(createElement(Research, {
    plan: {
      goals: [],
      questions: [],
      hypotheses: [{ id: 'h1', text: '', method: '', criterion: '' }],
      audience: '',
      methods: [],
      tasks: [],
      outcomes: '',
      expanded: null,
    },
    onChange: () => {},
    onTabChange: () => {},
    error: '',
    materialEditor: { draft: null, initial: null, saving: false },
    setMaterialEditor: () => {},
    materials: [],
  }))
  assert.match(emptyPlanHtml, /research-collapsible-required">нужно заполнить</)
  assert.match(emptyPlanHtml, /методов: 0 · задач: 0 · результаты: нет/)

  const filledPlanHtml = renderToStaticMarkup(createElement(Research, {
    plan: {
      goals: [{ id: 'g1', text: 'Цель' }],
      questions: [{ id: 'q1', text: 'Вопрос' }],
      hypotheses: [],
      audience: 'Студенты',
      methods: ['Интервью'],
      tasks: [{ id: 't1', text: 'Провести 5 интервью', deadline: '', owner: '' }],
      outcomes: 'Список болей',
      expanded: null,
    },
    onChange: () => {},
    onTabChange: () => {},
    error: '',
    materialEditor: { draft: null, initial: null, saving: false },
    setMaterialEditor: () => {},
    materials: [],
  }))
  assert.doesNotMatch(filledPlanHtml, /research-collapsible-required/)
  assert.match(filledPlanHtml, /методов: 1 · задач: 1 · результаты: есть/)

  const analysisHtml = renderToStaticMarkup(createElement(ResearchAnalysisView, {
    analysis: {
      summary: 'Сводка',
      findings: [{ id: 'f1', text: 'Очень длинный вывод для проверки переноса без обрезки текста', cited_source_ids: [] }],
      hypothesis_verdicts: [],
      next_actions: [],
    },
    materials: [],
    planHypotheses: [],
    onChange: () => {},
  }))
  assert.match(analysisHtml, /<textarea[^>]*class="artifact-textarea research-finding-textarea"/)
  assert.match(analysisHtml, /class="research-finding-delete" aria-label="Удалить вывод 1">Удалить<\/button>/)

  const researchCss = readFileSync(join(root, 'src', 'workspace', 'research.css'), 'utf8')
  assert.match(researchCss, /@container \(max-width: 440px\)[\s\S]*\.research-section > header[\s\S]*flex-direction:\s*column/)
})

test('SMARTER: свёрнутый сводный просмотр заполненных критериев и пустое состояние', () => {
  const filledHtml = renderToStaticMarkup(createElement(Smarter, {
    value: {
      criteria: {
        specific: 'Учебная платформа планирования спринтов',
        measurable: '',
        achievable: 'Команда из 5 студентов ИРИТ-РТФ',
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
  assert.match(filledHtml, /<details class="smarter-summary">/)
  assert.doesNotMatch(filledHtml, /<details class="smarter-summary"[^>]*\bopen\b/)
  assert.match(filledHtml, /Сводный просмотр заполненных критериев \(2 из 7\)/)
  assert.match(filledHtml, /<dl class="smarter-summary-list">/)
  assert.match(filledHtml, /Учебная платформа планирования спринтов/)
  assert.match(filledHtml, /Команда из 5 студентов ИРИТ-РТФ/)

  const emptyHtml = renderToStaticMarkup(createElement(Smarter, {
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
  }))
  assert.match(emptyHtml, /Сводный просмотр заполненных критериев \(0 из 7\)/)
  assert.match(emptyHtml, /Пока не заполнено ни одного критерия — раскройте пункты ниже\./)
})

test('Canvas: переключатель развёрнутого чтения с aria-pressed и CSS-модификатор canvas--expanded-reading', () => {
  const html = renderToStaticMarkup(createElement(Canvas, {
    value: createEmptyCanvas(),
    onChange: () => {},
  }))
  assert.match(html, /class="canvas-header-row"/)
  assert.match(html, /class="canvas-reading-toggle" aria-pressed="false">Развёрнутое чтение<\/button>/)

  const canvasSource = readFileSync(join(root, 'src', 'workspace', 'Canvas.tsx'), 'utf8')
  const canvasCss = readFileSync(join(root, 'src', 'workspace', 'canvas.css'), 'utf8')
  assert.match(canvasSource, /canvas--expanded-reading/)
  assert.match(canvasSource, /aria-pressed=\{expandedReading\}/)
  assert.match(canvasCss, /\.canvas--expanded-reading\s+\.canvas-top-grid[\s\S]*repeat\(2,\s*minmax\(0,\s*1fr\)\)/)
  assert.match(canvasCss, /@media \(pointer: coarse\)[\s\S]*\.canvas-reading-toggle[\s\S]*min-height:\s*44px/)
  assert.match(canvasCss, /\.canvas--expanded-reading\s+\.canvas-item-input\s*\{[\s\S]*@media \(max-width:\s*760px\) and \(pointer: coarse\)[\s\S]*\.canvas--expanded-reading\s+\.canvas-item-input\s*\{[\s\S]*font-size:\s*16px/)
})

test('StoryMap: визуальная связь выбранной задачи слева и контекста Роль/Цель/Задача в инспекторе справа', () => {
  const html = renderToStaticMarkup(createElement(StoryMap, {
    value: {
      roles: [
        {
          id: 'r1',
          name: 'Студент-тимлид',
          goals: [
            {
              id: 'g1',
              title: 'Собрать план спринта',
              tasks: [
                {
                  id: 't1',
                  title: 'Оценить задачи',
                  short_description: 'Выставить оценки',
                  description: '',
                  expected_result: '',
                },
                {
                  id: 't2',
                  title: 'Назначить ответственных',
                  short_description: 'Распределить по команде',
                  description: '',
                  expected_result: '',
                },
              ],
            },
          ],
        },
      ],
    },
    onChange: () => {},
  }))
  assert.match(html, /class="story-map-task story-map-task--active" aria-pressed="true"/)
  assert.match(html, /class="story-map-task-selected-badge">Выбрано</)
  assert.match(html, /class="story-map-inspector-context"/)
  assert.match(html, /<dt>Роль<\/dt><dd>Студент-тимлид<\/dd>/)
  assert.match(html, /<dt>Цель<\/dt><dd>Собрать план спринта<\/dd>/)
  assert.match(html, /<dt>Задача<\/dt><dd>Оценить задачи<\/dd>/)

  const storyMapCss = readFileSync(join(root, 'src', 'workspace', 'storyMap.css'), 'utf8')
  assert.match(storyMapCss, /\.story-map-task--active\s*\{[\s\S]*border-color:\s*var\(--accent\);[\s\S]*background:\s*#eef2ff;/)
  assert.doesNotMatch(storyMapCss, /border-left:\s*3px/)
  assert.match(storyMapCss, /@media \(prefers-reduced-motion: reduce\)/)

  const goalButtonRule = storyMapCss.match(/\.story-map-goal-header \.workspace-icon-button\s*\{[^}]*\}/)?.[0] ?? ''
  assert.ok(goalButtonRule.length > 0)
  assert.doesNotMatch(goalButtonRule, /position:\s*absolute/)
  assert.doesNotMatch(goalButtonRule, /pointer-events:\s*none/)
  assert.doesNotMatch(storyMapCss, /\.story-map-goal-header:hover \.story-map-goal-input/)

  const roleButtonRule = storyMapCss.match(/\.story-map-role-box \.workspace-icon-button\s*\{[^}]*\}/)?.[0] ?? ''
  assert.ok(roleButtonRule.length > 0)
  assert.doesNotMatch(roleButtonRule, /pointer-events:\s*none/)

  assert.equal(getStoryMapReviewBanner(false, 'canvas'), null)
  const reviewHtml = renderToStaticMarkup(createElement(StoryMap, {
    value: { roles: [] },
    onChange: () => {},
    needsReview: true,
    reviewTrigger: 'canvas',
    onConfirmReviewed: async () => {},
  }))
  assert.match(reviewHtml, /class="story-map-review-banner"/)
  assert.match(reviewHtml, /Раздел «Lean Canvas» обновился позже User Story Map/)
  assert.match(reviewHtml, /class="story-map-review-confirm-btn"[^>]*>Проверено — сохранить актуальность</)
})

test('Theory: адаптивное состояние оглавления shouldDefaultTheoryNavOpen и SSR-рендер', () => {
  assert.equal(shouldDefaultTheoryNavOpen(390), false)
  assert.equal(shouldDefaultTheoryNavOpen(768), false)
  assert.equal(shouldDefaultTheoryNavOpen(900), false)
  assert.equal(shouldDefaultTheoryNavOpen(901), true)
  assert.equal(shouldDefaultTheoryNavOpen(1024), true)

  const html = renderToStaticMarkup(createElement(Theory, {
    section: 'ikr',
    onPosition: () => {},
    onOpenTab: () => {},
  }))
  assert.match(html, /<details class="theory-nav" open/)

  const theorySource = readFileSync(join(root, 'src', 'workspace', 'Theory.tsx'), 'utf8')
  assert.match(theorySource, /matchMedia\('\(max-width: 900px\)'\)/)
  assert.match(theorySource, /ResizeObserver/)

  const theoryCss = readFileSync(join(root, 'src', 'workspace', 'theory.css'), 'utf8')
  assert.match(theoryCss, /@media \(min-width:\s*901px\)\s*\{\s*@container \(max-width:\s*550px\)/)
  assert.match(theoryCss, /@media \(max-width:\s*900px\)/)
  assert.match(theoryCss, /\.theory-nav summary\s*\{\s*min-height:\s*44px;/)
})

test('ИКР 6.2: мягкая проверка уклона в реализацию срабатывает на артефакт и исчезает при описании эффекта', () => {
  assert.equal(checkIkrImplementationBias({ levels: ['', '', ''], funnel: [] }), null)
  assert.equal(
    checkIkrImplementationBias({
      levels: ['', 'Если самой системы нет, задача всё равно решается без ручного ввода', ''],
      funnel: [],
    }),
    null,
  )

  const bias = checkIkrImplementationBias({
    levels: ['Сделать удобное мобильное приложение для учёта подписок', '', ''],
    funnel: [],
  })
  assert.ok(bias)
  assert.match(bias.reason, /инструмент или реализацию/)
  assert.match(bias.question, /Что изменится у пользователя/)

  assert.equal(
    checkIkrImplementationBias({
      levels: ['Пользователь сразу видит лишние подписки без ручного ввода', '', ''],
      funnel: [],
    }),
    null,
  )

  const hintHtml = renderToStaticMarkup(createElement(Ikr, {
    value: { levels: ['Сделать приложение', '', ''], funnel: [] },
    onChange: () => {},
    error: '',
  }))
  assert.match(hintHtml, /class="ikr-soft-hint" role="note"/)
  assert.match(hintHtml, /Что изменится у пользователя/)

  const cleanHtml = renderToStaticMarkup(createElement(Ikr, {
    value: { levels: ['Пользователь экономит 20 минут в неделю без ручного ввода', '', ''], funnel: [] },
    onChange: () => {},
    error: '',
  }))
  assert.doesNotMatch(cleanHtml, /ikr-soft-hint/)

  const artifactCss = readFileSync(join(root, 'src', 'workspace', 'artifact.css'), 'utf8')
  assert.match(artifactCss, /\.ikr-soft-hint\s*\{/)
  assert.doesNotMatch(artifactCss, /\.ikr-soft-hint[\s\S]*border-left:\s*3px/)
})
