import assert from 'node:assert/strict'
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

const { buildExportData, formatDateRu, formatExportResultCell, ProjectExportView } = await vite.ssrLoadModule('/src/ProjectExport.tsx')
const { ProjectDocument } = await vite.ssrLoadModule('/src/workspace/ProjectDocument.tsx')

const RAW_ENGLISH_KEYS = [
  'level 2 no system',
  'target audience',
  'action plan',
  'deadline',
  'owner',
  'method',
  'evaluate',
  'reevaluate',
  'final statement',
  'uvp',
  'short description',
  'expected result',
  'owner user id',
  'assignee user id',
  'sprint id',
  'author user id',
  'definition of done',
  'implementation plan',
  'conducted at',
  'start date',
  'end date',
  'pain points',
  'plan action ref',
  'due date',
]

test('Экспорт полного проекта рендерит все 10 разделов без сырых английских ключей, UUID и undefined/NaN', () => {
  const project = {
    id: 'proj-1',
    title: 'DreamForge Пилот',
    description: 'Платформа сопровождения продуктовой разработки',
  }

  const artifacts = [
    {
      id: 'a-ikr',
      module_type: 'ikr',
      status: 'done',
      version: 2,
      data: {
        level_1_self_service: 'Команда сама уточняет гипотезы',
        level_2_no_system: 'Проблемы решаются до обращения в поддержку',
        level_3_no_need: 'Сценарий выполняется мгновенно',
        funnel_levels: [
          { order: 1, text: 'Регистрация команды' },
          { order: 2, text: 'Первый проверенный артефакт' },
        ],
      },
    },
    {
      id: 'a-plan',
      module_type: 'research_plan',
      status: 'done',
      version: 1,
      data: {
        goals: ['Проверить востребованность тренажёра'],
        research_questions: ['Где команды теряют время при планировании?'],
        hypotheses: [
          {
            statement: 'Шаблон интервью экономит 2 часа',
            verification_method: 'Серия из 5 интервью',
            success_criterion: '4 из 5 команд подтверждают экономию',
            status: 'confirmed',
          },
        ],
        target_audience: {
          segments: ['Студенческие команды', 'Начинающие продакт-менеджеры'],
          geography: 'Екатеринбург и РФ',
          pain_points: ['Нет структуры работы с артефактами'],
          size: '5-7 человек в команде',
          age: '19-26 лет',
          characteristics: 'Учебные и хакатонные проекты',
          context: 'Сжатые сроки спринта',
          needs: ['Единое рабочее пространство'],
        },
        action_plan: [
          {
            action: 'Провести 5 проблемных интервью',
            deadline: '2026-12-10',
            owner: 'Анна',
            method: 'Глубинное интервью',
            status: 'plan',
          },
        ],
        expected_results: 'Подтверждённый список болей',
        methods: ['Интервью', 'Опрос'],
      },
    },
    {
      id: 'a-analysis',
      module_type: 'research_analysis',
      status: 'done',
      version: 1,
      data: {
        summary: 'Команды чаще всего путаются на переходе от USM к бэклогу',
        findings: [
          {
            id: 'f-1',
            text: 'Нужна привязка задач к ролям USM',
            cited_source_ids: ['M01'],
          },
        ],
        hypothesis_verdicts: [
          {
            hypothesis: 'Шаблон интервью экономит 2 часа',
            verdict: 'confirmed',
            evidence: 'Подтверждено в 4 интервью',
          },
        ],
        next_actions: ['Сформировать цели SMARTER'],
      },
    },
    {
      id: 'a-smarter',
      module_type: 'smarter',
      status: 'done',
      version: 1,
      data: {
        specific: 'Запустить пилот для 10 команд',
        measurable: 'Доля завершённых спринтов >= 80%',
        achievable: 'Команда из 6 человек за 2 недели',
        relevant: 'Повышает качество защиты проектов',
        time_bound: 'До 19.12.2026',
        evaluate: 'Еженедельный разбор метрик',
        reevaluate: 'Корректировка после первого демо',
        final_statement: 'Запустить пилот для 10 команд до 19.12.2026 с вовлечением >= 80%',
      },
    },
    {
      id: 'a-canvas',
      module_type: 'canvas',
      status: 'done',
      version: 1,
      data: {
        problem: [{ id: 'c-1', text: 'Разрозненные документы' }],
        solution: [{ id: 'c-2', text: 'ИИ-тренер и единая доска PDLC' }],
        key_metrics: [{ id: 'c-3', text: 'Число активных спринтов' }],
        uvp: [{ id: 'c-4', text: 'От идеи к первому спринту за 1 вечер' }],
        unfair_advantage: [{ id: 'c-5', text: 'Методическая база УрФУ' }],
        channels: [{ id: 'c-6', text: 'Учебные хакатоны' }],
        customer_segments: [{ id: 'c-7', text: 'Проектные команды 5-7 человек' }],
        cost_structure: [{ id: 'c-8', text: 'Инференс LLM и хостинг' }],
        revenue_streams: [{ id: 'c-9', text: 'Пилотные лицензии вузов' }],
      },
    },
    {
      id: 'a-usm',
      module_type: 'story_map',
      status: 'done',
      version: 1,
      data: {
        roles: [
          {
            id: 'r-1',
            name: 'Продакт-менеджер',
            goals: [
              {
                id: 'g-1',
                title: 'Сформировать бэклог',
                tasks: [
                  {
                    id: 't-1',
                    title: 'Декомпозировать USM',
                    short_description: 'Выделить задачи для первого спринта',
                    description: 'Перенести ключевые сценарии в бэклог',
                    expected_result: 'Готовый список задач с критериями приёмки',
                  },
                ],
              },
            ],
          },
        ],
      },
    },
  ]

  const materials = [
    {
      id: 'mat-1',
      project_id: 'proj-1',
      code: 'M01',
      title: 'Интервью с капитаном команды',
      kind: 'interview',
      status: 'conducted',
      conducted_at: '2026-12-05T10:30:00Z',
      plan_action_ref: 'Шаг 1',
      created_by: 'user-uuid-hidden',
      content: 'Команде не хватает прозрачной связи между целями и спринтом.',
      created_at: '2026-12-05T11:00:00Z',
    },
  ]

  const backlog = {
    backlog_version: 3,
    items: [
      {
        id: 'b-1',
        project_id: 'proj-1',
        title: 'Сверстать экран экспорта',
        item_type: 'task',
        priority: 'high',
        status: 'in_progress',
        epic: 'Экспорт',
        assignee_user_id: 'uuid-assignee-secret',
        executor: 'human',
        executor_reason: 'Требуется проверка вёрстки',
        estimate_hours: 4,
        story_points: 3,
        acceptance_criteria: ['Все 10 разделов отображаются на русском', 'Нет сырых UUID'],
        position: 0,
        version: 1,
        created_at: '2026-12-06T09:00:00Z',
        updated_at: '2026-12-06T09:00:00Z',
      },
    ],
  }

  const sprints = [
    {
      id: 'sp-1',
      project_id: 'proj-1',
      number: 1,
      title: 'Спринт 1',
      status: 'active',
      goal: 'Подготовить демо для защиты',
      start_date: '2026-12-01',
      end_date: '2026-12-14',
      team_availability: { members: [], reserve_hours: 4, notes: '' },
      capacity_unit: 'hours',
      capacity_limit: 40,
      implementation_plan: [],
      definition_of_done: 'Все тесты проходят, экспорт проверен',
      version: 1,
      capacity_summary: {
        capacity_unit: 'hours',
        capacity_limit: 40,
        raw_member_hours: 44,
        available_hours: 40,
        reserve_hours: 4,
        planned_total: 4,
        remaining_capacity: 36,
        over_capacity: false,
        unestimated_item_ids: [],
        unestimated_count: 0,
      },
      created_at: '2026-12-01T09:00:00Z',
      updated_at: '2026-12-01T09:00:00Z',
      items: backlog.items,
    },
  ]

  const reviews = [
    {
      id: 'rev-1',
      project_id: 'proj-1',
      sprint_id: 'uuid-sprint-secret',
      kind: 'daily',
      review_date: '2026-12-07',
      author_user_id: 'uuid-author-secret',
      version: 1,
      summary: 'Синхронизация по экспорту',
      items: {
        completed: ['Настроен маршрут экспорта'],
        planned: ['Проверить печатную форму'],
        blockers: ['Ожидаем макет'],
        demonstrated: [],
        feedback: [],
        improvements: [],
      },
      created_at: '2026-12-07T09:00:00Z',
      updated_at: '2026-12-07T09:00:00Z',
    },
    {
      id: 'rev-2',
      project_id: 'proj-1',
      sprint_id: 'uuid-sprint-secret',
      kind: 'demo',
      review_date: '2026-12-11',
      author_user_id: 'uuid-author-secret',
      version: 1,
      summary: 'Промежуточный показ заказчику',
      items: {
        completed: [],
        planned: [],
        blockers: [],
        demonstrated: ['Показан экспорт отчёта'],
        feedback: ['Перевести все заголовки на русский'],
        improvements: [],
      },
      created_at: '2026-12-11T15:00:00Z',
      updated_at: '2026-12-11T15:00:00Z',
    },
    {
      id: 'rev-3',
      project_id: 'proj-1',
      sprint_id: 'uuid-sprint-secret',
      kind: 'retro',
      review_date: '2026-12-13',
      author_user_id: 'uuid-author-secret',
      version: 1,
      summary: 'Итоги спринта 1',
      items: {
        completed: [],
        planned: [],
        blockers: [],
        demonstrated: [],
        feedback: [],
        improvements: [
          {
            action: 'Автоматизировать проверку экспорта тестом',
            owner_user_id: 'uuid-owner-secret',
            due_date: '2026-12-15',
          },
        ],
      },
      created_at: '2026-12-13T17:00:00Z',
      updated_at: '2026-12-13T17:00:00Z',
    },
  ]

  const exportData = buildExportData({ artifacts, materials, backlog, sprints, reviews })
  const html = renderToStaticMarkup(createElement(ProjectExportView, { project, exportData }))

  const expectedHeadings = [
    'ИКР',
    'План исследования',
    'Анализ материалов',
    'Цели SMARTER',
    'Lean Canvas',
    'User Story Map',
    'Материалы',
    'Спринты',
    'Командные встречи',
    'Бэклог',
  ]
  for (const heading of expectedHeadings) {
    assert.ok(html.includes(`<h2>${heading}</h2>`), `Отсутствует заголовок раздела: ${heading}`)
  }

  // Проверяем русские подписи ключевых полей и форматирование дат
  assert.ok(html.includes('Без системы'))
  assert.ok(html.includes('Уникальное ценностное предложение'))
  assert.ok(html.includes('Итоговая формулировка'))
  assert.ok(html.includes('Критерии готовности (DoD)'))
  assert.ok(html.includes('05.12.2026'))
  assert.ok(html.includes('01.12.2026'))
  assert.ok(html.includes('14.12.2026'))
  assert.ok(html.includes('Дейли · 07.12.2026'))
  assert.ok(html.includes('Демо · 11.12.2026'))
  assert.ok(html.includes('Ретроспектива · 13.12.2026'))
  assert.ok(html.includes('Интервью'))
  assert.ok(html.includes('Проведено'))
  assert.ok(html.includes('Запланировано'))
  assert.ok(html.includes('Активен'))
  assert.ok(html.includes('В работе'))

  // Проверяем отсутствие скрытых UUID и сырых английских ключей
  assert.ok(!html.includes('uuid-owner-secret'))
  assert.ok(!html.includes('uuid-assignee-secret'))
  assert.ok(!html.includes('uuid-sprint-secret'))
  assert.ok(!html.includes('uuid-author-secret'))
  assert.ok(!html.includes('user-uuid-hidden'))

  const lowerHtml = html.toLowerCase()
  for (const rawKey of RAW_ENGLISH_KEYS) {
    assert.ok(!lowerHtml.includes(rawKey), `Обнаружен непереведённый ключ "${rawKey}" в HTML`)
  }
  assert.ok(!/\bundefined\b/.test(html), 'Обнаружено "undefined" в HTML')
  assert.ok(!/\bNaN\b/.test(html), 'Обнаружено "NaN" в HTML')
})

test('ProjectDocument переводит план реализации и скрывает технические идентификаторы', () => {
  const html = renderToStaticMarkup(
    createElement(ProjectDocument, {
      value: {
        implementation_plan: [
          {
            action: 'Подготовить миграцию',
            executor: 'agent',
            assignee_user_id: 'secret-assignee-id',
            deadline: '2026-12-18',
          },
        ],
        sprint_id: 'secret-sprint-id',
        author_user_id: 'secret-author-id',
        owner_user_id: 'secret-owner-id',
      },
    }),
  )

  assert.ok(html.includes('План реализации'))
  assert.ok(html.includes('Исполнитель'))
  assert.ok(html.includes('ИИ-агент'))
  assert.ok(!html.includes('secret-assignee-id'))
  assert.ok(!html.includes('secret-sprint-id'))
  assert.ok(!html.includes('secret-author-id'))
  assert.ok(!html.includes('secret-owner-id'))
  assert.ok(!html.toLowerCase().includes('implementation plan'))
})

test('Пустые и частичные элементы экспорта и formatDateRu никогда не выводят undefined или NaN', () => {
  assert.equal(formatDateRu(null), '')
  assert.equal(formatDateRu(undefined), '')
  assert.equal(formatDateRu(''), '')
  assert.equal(formatDateRu('not-a-date'), '')
  assert.equal(formatDateRu('2026-12-13'), '13.12.2026')
  assert.equal(formatDateRu('2026-12-13T23:59:59Z'), '13.12.2026')

  const exportData = buildExportData({
    artifacts: [{ id: null, module_type: 'ikr', status: 'not_started', version: 0, data: {} }],
    materials: [
      {
        id: 'm-empty',
        project_id: 'p-1',
        code: '',
        title: 'Черновик заметки',
        kind: 'note',
        status: 'planned',
        conducted_at: null,
        plan_action_ref: null,
        created_by: null,
        content: '',
        created_at: '',
      },
    ],
    backlog: {
      backlog_version: 1,
      items: [
        {
          id: 'b-partial',
          project_id: 'p-1',
          title: 'Задача без критериев',
          item_type: 'task',
          priority: 'low',
          status: 'todo',
          epic: '',
          assignee_user_id: null,
          executor: 'human',
          executor_reason: '',
          estimate_hours: Number.NaN,
          story_points: null,
          acceptance_criteria: [],
          position: 0,
          version: 1,
          created_at: '',
          updated_at: '',
        },
      ],
    },
    sprints: [
      {
        id: 's-empty',
        project_id: 'p-1',
        number: 1,
        title: 'Спринт без дат',
        status: 'draft',
        goal: '',
        start_date: null,
        end_date: undefined,
        team_availability: { members: [], reserve_hours: 0, notes: '' },
        capacity_unit: 'hours',
        capacity_limit: 0,
        implementation_plan: [],
        definition_of_done: '',
        version: 1,
        capacity_summary: {
          capacity_unit: 'hours',
          capacity_limit: 0,
          raw_member_hours: 0,
          available_hours: 0,
          reserve_hours: 0,
          planned_total: 0,
          remaining_capacity: 0,
          over_capacity: false,
          unestimated_item_ids: [],
          unestimated_count: 0,
        },
        created_at: '',
        updated_at: '',
        items: [],
      },
    ],
    reviews: [
      {
        id: 'r-empty',
        project_id: 'p-1',
        sprint_id: null,
        kind: 'daily',
        review_date: '',
        author_user_id: null,
        version: 1,
        summary: '',
        items: {
          completed: [],
          planned: [],
          blockers: [],
          demonstrated: [],
          feedback: [],
          improvements: [],
        },
        created_at: '',
        updated_at: '',
      },
    ],
  })

  const html = renderToStaticMarkup(
    createElement(ProjectExportView, {
      project: { id: 'p-1', title: 'Частичный проект', description: '' },
      exportData,
    }),
  )

  assert.ok(!/\bundefined\b/.test(html), 'Обнаружено "undefined" в частичном экспорте')
  assert.ok(!/\bNaN\b/.test(html), 'Обнаружено "NaN" в частичном экспорте')
  assert.ok(html.includes('Спринт без дат'))
  assert.ok(html.includes('Черновик заметки'))
  assert.ok(html.includes('Задача без критериев'))
  assert.ok(html.includes('К выполнению'))
  assert.ok(html.includes('export-legend'))
  assert.ok(html.includes('Содержимое сохранено'))
})

test('Экспорт сопоставляет статус needs_review из overview и выводит легенду и бейджи разделов', () => {
  const overview = {
    project_id: 'p-1',
    title: 'Проект',
    onboarding_completed: true,
    recommended_step: 'Пересмотреть Canvas',
    current_stage: 'canvas',
    project_status: 'in_progress',
    phases: [
      {
        key: 'design',
        title: 'Проектирование',
        done: 2,
        total: 3,
        modules: [
          { key: 'ikr', title: 'ИКР', status: 'done', needs_review: false, review_trigger: null },
          { key: 'canvas', title: 'Lean Canvas', status: 'done', needs_review: true, review_trigger: 'research_analysis' },
          { key: 'backlog', title: 'Бэклог', status: 'in_progress', needs_review: true, review_trigger: 'canvas' },
        ],
      },
    ],
  }

  const exportData = buildExportData({
    artifacts: [
      {
        id: 'a-ikr',
        module_type: 'ikr',
        status: 'done',
        version: 1,
        data: { level_1_self_service: 'Участник сам видит итог', level_2_no_system: '', level_3_no_need: '', funnel_levels: [] },
      },
      {
        id: 'a-canvas',
        module_type: 'canvas',
        status: 'done',
        version: 1,
        data: { problem: [{ id: 'c1', text: 'Проблема' }] },
      },
    ],
    materials: [],
    backlog: {
      backlog_version: 1,
      items: [
        {
          id: 'b1',
          project_id: 'p-1',
          title: 'Проверить гипотезу',
          item_type: 'task',
          priority: 'medium',
          status: 'todo',
          epic: '',
          assignee_user_id: null,
          executor: 'human',
          executor_reason: '',
          estimate_hours: 2,
          story_points: null,
          acceptance_criteria: ['Готово'],
          position: 0,
          version: 1,
          created_at: '',
          updated_at: '',
        },
      ],
    },
    sprints: [],
    reviews: [],
    overview,
  })

  assert.equal(exportData.savedCount, 1)
  assert.equal(exportData.needsReviewCount, 2)
  assert.equal(exportData.backlogNeedsReview, true)
  assert.equal(exportData.sections.find(s => s.title === 'ИКР')?.needsReview, false)
  assert.equal(exportData.sections.find(s => s.title === 'Lean Canvas')?.needsReview, true)

  const html = renderToStaticMarkup(
    createElement(ProjectExportView, {
      project: { id: 'p-1', title: 'Проект со статусами', description: '' },
      exportData,
    }),
  )

  assert.match(html, /class="export-legend">Содержимое сохранено · разделы с пометкой «Требуется пересмотр» нуждаются в проверке командой \(сохранено: 1, требуется пересмотр: 2\)<\/p>/)
  assert.match(html, /<h2>ИКР<\/h2><span class="export-status-badge export-status-badge--saved">Содержимое сохранено<\/span>/)
  assert.match(html, /<h2>Lean Canvas<\/h2><span class="export-status-badge export-status-badge--review">Требуется пересмотр<\/span>/)
  assert.match(html, /<h2>Бэклог<\/h2><span class="export-status-badge export-status-badge--review">Требуется пересмотр<\/span>/)
})

test('Экспорт учитывает needs_review из ArtifactOut (включая research_analysis) и сбой /overview', () => {
  const artifacts = [
    {
      id: 'a-analysis',
      module_type: 'research_analysis',
      status: 'done',
      version: 2,
      needs_review: true,
      data: { summary: 'Выводы после 1 волны' },
    },
  ]
  const sprints = [
    {
      id: 'sp-1',
      project_id: 'p-1',
      number: 1,
      title: 'Спринт 1',
      status: 'active',
      goal: 'Цель',
      start_date: null,
      end_date: null,
      team_availability: { members: [], reserve_hours: 0, notes: '' },
      capacity_unit: 'hours',
      capacity_limit: 10,
      implementation_plan: [],
      definition_of_done: '',
      version: 1,
      capacity_summary: {
        capacity_unit: 'hours',
        capacity_limit: 10,
        raw_member_hours: 0,
        available_hours: 10,
        reserve_hours: 0,
        planned_total: 0,
        remaining_capacity: 10,
        over_capacity: false,
        unestimated_item_ids: [],
        unestimated_count: 0,
      },
      created_at: '',
      updated_at: '',
      items: [],
    },
  ]

  const okWithOverview = buildExportData({
    artifacts,
    materials: [],
    backlog: { backlog_version: 1, items: [] },
    sprints,
    reviews: [],
    overview: null,
  })
  assert.equal(okWithOverview.needsReviewCount, 1)
  assert.equal(okWithOverview.sections.find(s => s.title === 'Анализ материалов')?.needsReview, true)

  const failedOverview = buildExportData({
    artifacts,
    materials: [],
    backlog: { backlog_version: 1, items: [] },
    sprints,
    reviews: [],
    overview: null,
    overviewUnavailable: true,
  })
  assert.equal(failedOverview.reviewStatusUnavailable, true)
  assert.equal(failedOverview.needsReviewCount, 1)
  assert.equal(failedOverview.sections.find(s => s.title === 'Спринты')?.reviewStatusUnknown, true)

  const html = renderToStaticMarkup(
    createElement(ProjectExportView, {
      project: { id: 'p-1', title: 'Сбой обзора', description: '' },
      exportData: failedOverview,
    }),
  )
  assert.match(html, /Не удалось проверить актуальность разделов/)
  assert.match(html, /<h2>Анализ материалов<\/h2><span class="export-status-badge export-status-badge--review">Требуется пересмотр<\/span>/)
  assert.match(html, /<h2>Спринты<\/h2><span class="export-status-badge export-status-badge--unknown">Актуальность не проверена<\/span>/)
})

test('Экспорт бэклога рендерит безопасную 4-ю колонку «Результат» только для http/https и защищает от XSS', () => {
  assert.deepEqual(formatExportResultCell(null), { href: null, label: '—' })
  assert.deepEqual(formatExportResultCell('   '), { href: null, label: '—' })
  assert.deepEqual(formatExportResultCell(' https://example.com/pr/42 '), {
    href: 'https://example.com/pr/42',
    label: 'https://example.com/pr/42',
  })
  assert.deepEqual(formatExportResultCell('http://localhost:3000/demo'), {
    href: 'http://localhost:3000/demo',
    label: 'http://localhost:3000/demo',
  })
  assert.deepEqual(formatExportResultCell('javascript:alert(1)'), {
    href: null,
    label: 'javascript:alert(1)',
  })
  assert.deepEqual(formatExportResultCell('data:text/html,<script>alert(1)</script>'), {
    href: null,
    label: 'data:text/html,<script>alert(1)</script>',
  })
  assert.deepEqual(formatExportResultCell('vbscript:msgbox(1)'), {
    href: null,
    label: 'vbscript:msgbox(1)',
  })

  const makeItem = (id, title, result_url) => ({
    id,
    project_id: 'p-1',
    title,
    item_type: 'task',
    priority: 'medium',
    status: 'done',
    epic: '',
    assignee_user_id: null,
    executor: 'agent',
    executor_reason: '',
    estimate_hours: 2,
    story_points: null,
    acceptance_criteria: ['Готово'],
    result_url,
    position: 0,
    version: 1,
    created_at: '',
    updated_at: '',
  })

  const exportData = buildExportData({
    artifacts: [],
    materials: [],
    backlog: {
      backlog_version: 1,
      items: [
        makeItem('b1', 'Безопасный HTTPS', 'https://git.urfu.ru/demo/pull/1'),
        makeItem('b2', 'Локальный HTTP', 'http://127.0.0.1:8000/docs'),
        makeItem('b3', 'XSS javascript', 'javascript:alert(1)'),
        makeItem('b4', 'XSS data', 'data:text/html,<script>alert(1)</script>'),
        makeItem('b5', 'Пустой результат', null),
      ],
    },
    sprints: [],
    reviews: [],
  })

  const html = renderToStaticMarkup(
    createElement(ProjectExportView, {
      project: { id: 'p-1', title: 'Экспорт с результатами', description: '' },
      exportData,
    }),
  )

  assert.match(html, /<th scope="col">Результат<\/th>/)
  assert.match(
    html,
    /<a class="export-result-link" href="https:\/\/git\.urfu\.ru\/demo\/pull\/1" target="_blank" rel="noopener noreferrer">https:\/\/git\.urfu\.ru\/demo\/pull\/1<\/a>/,
  )
  assert.match(
    html,
    /<a class="export-result-link" href="http:\/\/127\.0\.0\.1:8000\/docs" target="_blank" rel="noopener noreferrer">http:\/\/127\.0\.0\.1:8000\/docs<\/a>/,
  )
  assert.match(html, /<td><span>javascript:alert\(1\)<\/span><\/td>/)
  assert.match(html, /<td><span>data:text\/html,&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/span><\/td>/)
  assert.match(html, /<td><span>—<\/span><\/td>/)
  assert.ok(!/href="javascript:/i.test(html))
  assert.ok(!/href="data:/i.test(html))
})
