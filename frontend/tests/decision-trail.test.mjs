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

const { ArtifactHistory } = await vite.ssrLoadModule('/src/workspace/ArtifactHistory.tsx')
const {
  DecisionTrailCard,
  filterContributionVersions,
  resolveVisibleTrailEntry,
} = await vite.ssrLoadModule('/src/workspace/DecisionTrail.tsx')
const { Ikr, checkIkrImplementationBias } = await vite.ssrLoadModule('/src/workspace/Ikr.tsx')
const { Smarter, getSmarterReviewBanner } = await vite.ssrLoadModule('/src/workspace/Smarter.tsx')
const { Research } = await vite.ssrLoadModule('/src/workspace/Research.tsx')
const { Canvas } = await vite.ssrLoadModule('/src/workspace/Canvas.tsx')
const { StoryMap } = await vite.ssrLoadModule('/src/workspace/StoryMap.tsx')
const { createEmptyCanvas } = await vite.ssrLoadModule('/src/api/artifacts.ts')
const { buildDecisionCardMarkdown, decisionCardFilename, sanitizeAuthorName, stripEmails } =
  await vite.ssrLoadModule('/src/workspace/decisionCardExport.ts')

const appliedByA = {
  version: 2,
  author_user_id: 'u-a',
  author_name: 'Анна',
  source: 'ai_draft',
  created_at: '2026-12-13T10:15:00Z',
  rationale: 'Учли интервью со студентами',
  summary: 'Добавлен вывод о регулярных списаниях',
  cited_source_ids: ['M01', 'R02'],
}

const appliedByB = {
  version: 1,
  author_user_id: 'u-b',
  author_name: 'Борис',
  source: 'ai_draft',
  created_at: '2026-12-13T09:00:00Z',
  rationale: 'Подтвердили гипотезу на защите',
  summary: 'Обновлена формулировка проблемы',
  cited_source_ids: ['M01'],
}

const deletedAuthorMinimal = {
  version: 3,
  author_user_id: null,
  author_name: null,
  source: 'manual',
  created_at: '2026-12-13T11:00:00Z',
  rationale: null,
  summary: null,
  cited_source_ids: [],
}

test('filterContributionVersions разделяет «Все» и «Мой вклад» по user_id без учёта удалённых', () => {
  const sameNameDifferentId = { ...appliedByB, author_name: 'Анна', version: 4 }
  const list = [sameNameDifferentId, deletedAuthorMinimal, appliedByA]

  assert.deepEqual(filterContributionVersions(list, 'all', 'u-a'), list)
  assert.deepEqual(filterContributionVersions(list, 'mine', 'u-a'), [appliedByA])
  assert.deepEqual(filterContributionVersions(list, 'mine', 'u-b'), [sameNameDifferentId])
  assert.deepEqual(filterContributionVersions(list, 'mine', null), [])
  assert.deepEqual(filterContributionVersions(list, 'mine', ''), [])
})

test('DecisionTrailCard показывает только существующие подтверждённые поля и различает своего/коллегу', () => {
  const ownHtml = renderToStaticMarkup(
    createElement(DecisionTrailCard, {
      entry: appliedByA,
      currentUserId: 'u-a',
      onOpenHistory: () => {},
    }),
  )
  assert.match(ownHtml, /Подтверждённый вклад/)
  assert.match(ownHtml, /Версия 2/)
  assert.match(ownHtml, /Предложение ИИ/)
  assert.match(ownHtml, /Анна/)
  assert.match(ownHtml, /Мой вклад/)
  assert.match(ownHtml, /Добавлен вывод о регулярных списаниях/)
  assert.match(ownHtml, /M01/)
  assert.match(ownHtml, /R02/)
  assert.match(ownHtml, /Причина: Учли интервью со студентами/)
  assert.match(ownHtml, />История<\/button>/)

  const teammateHtml = renderToStaticMarkup(
    createElement(DecisionTrailCard, {
      entry: appliedByB,
      currentUserId: 'u-a',
    }),
  )
  assert.match(teammateHtml, /Борис/)
  assert.doesNotMatch(teammateHtml, /Мой вклад/)

  const minimalHtml = renderToStaticMarkup(
    createElement(DecisionTrailCard, {
      entry: deletedAuthorMinimal,
      currentUserId: 'u-a',
    }),
  )
  assert.match(minimalHtml, /Версия 3/)
  assert.match(minimalHtml, /Правка/)
  assert.doesNotMatch(minimalHtml, /Удалённый аккаунт/)
  assert.doesNotMatch(minimalHtml, /Мой вклад/)
  assert.doesNotMatch(minimalHtml, /Источники/)
  assert.doesNotMatch(minimalHtml, /Причина/)
  assert.doesNotMatch(minimalHtml, />—</)
})

test('ArtifactHistory рендерит фильтр вклада только при переданном currentUserId', () => {
  const withUserHtml = renderToStaticMarkup(
    createElement(ArtifactHistory, {
      projectId: 'p1',
      currentUserId: 'u-a',
      onClose: () => {},
      onRestore: async () => {},
    }),
  )
  assert.match(withUserHtml, /role="group" aria-label="Фильтр вклада"/)
  assert.match(withUserHtml, />Все<\/button>/)
  assert.match(withUserHtml, />Мой вклад<\/button>/)

  const withoutUserHtml = renderToStaticMarkup(
    createElement(ArtifactHistory, {
      projectId: 'p1',
      onClose: () => {},
      onRestore: async () => {},
    }),
  )
  assert.doesNotMatch(withoutUserHtml, /aria-label="Фильтр вклада"/)
})

test('Компоненты артефактов выводят слот decisionTrail, а Research скрывает его на вкладке «Материалы»', () => {
  const marker = createElement('div', { 'data-testid': 'trail-slot' }, 'Маркер вклада')

  const ikrHtml = renderToStaticMarkup(
    createElement(Ikr, {
      value: { levels: ['', '', ''], funnel: [] },
      onChange: () => {},
      error: '',
      decisionTrail: marker,
    }),
  )
  assert.match(ikrHtml, /Маркер вклада/)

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
      decisionTrail: marker,
    }),
  )
  assert.match(smarterHtml, /Маркер вклада/)

  const canvasHtml = renderToStaticMarkup(
    createElement(Canvas, {
      value: createEmptyCanvas(),
      onChange: () => {},
      error: '',
      decisionTrail: marker,
    }),
  )
  assert.match(canvasHtml, /Маркер вклада/)

  const storyMapHtml = renderToStaticMarkup(
    createElement(StoryMap, {
      value: { roles: [] },
      onChange: () => {},
      error: '',
      decisionTrail: marker,
    }),
  )
  assert.match(storyMapHtml, /Маркер вклада/)

  const basePlan = {
    goals: [],
    questions: [],
    hypotheses: [],
    audience: '',
    tasks: [],
    outcomes: '',
    expanded: null,
  }
  const researchPlanHtml = renderToStaticMarkup(
    createElement(Research, {
      plan: basePlan,
      onChange: () => {},
      error: '',
      activeTab: 'plan',
      materialEditor: { draft: null, initial: null, saving: false },
      setMaterialEditor: () => {},
      decisionTrail: marker,
    }),
  )
  assert.match(researchPlanHtml, /Маркер вклада/)

  const researchMaterialsHtml = renderToStaticMarkup(
    createElement(Research, {
      plan: basePlan,
      onChange: () => {},
      error: '',
      activeTab: 'materials',
      materialEditor: { draft: null, initial: null, saving: false },
      setMaterialEditor: () => {},
      onSaveMaterial: async () => undefined,
      decisionTrail: marker,
    }),
  )
  assert.doesNotMatch(researchMaterialsHtml, /Маркер вклада/)
})

test('resolveVisibleTrailEntry удерживает след при росте версии того же модуля и скрывает для чужого/version 0', () => {
  const loaded = { moduleKey: 'p1:ikr', entry: appliedByA }
  assert.equal(resolveVisibleTrailEntry(loaded, 'p1', 'ikr', 1), appliedByA)
  assert.equal(resolveVisibleTrailEntry(loaded, 'p1', 'ikr', 2), appliedByA)
  assert.equal(resolveVisibleTrailEntry(loaded, 'p1', 'smarter', 1), null)
  assert.equal(resolveVisibleTrailEntry(loaded, 'p2', 'ikr', 1), null)
  assert.equal(resolveVisibleTrailEntry(loaded, 'p1', 'ikr', 0), null)
  assert.equal(resolveVisibleTrailEntry(null, 'p1', 'ikr', 1), null)
})

test('CSS следа решения самодостаточен и соблюдает Flat-By-Default из DESIGN.md', () => {
  const trailCss = readFileSync(join(root, 'src/workspace/decisionTrail.css'), 'utf8')
  const historyCss = readFileSync(join(root, 'src/workspace/historyDialog.css'), 'utf8')
  assert.match(trailCss, /\.history-source-badge\s*\{/)
  assert.doesNotMatch(historyCss, /\.history-source-badge/)
  const scopeActiveMatch = historyCss.match(/\.history-scope-btn--active\s*\{[^}]*\}/)
  assert.ok(scopeActiveMatch, 'ожидается правило .history-scope-btn--active')
  assert.doesNotMatch(scopeActiveMatch[0], /box-shadow/)

  const exportBarMatch = historyCss.match(/\.history-export-bar\s*\{[^}]*\}/)
  assert.ok(exportBarMatch, 'ожидается правило .history-export-bar')
  assert.doesNotMatch(exportBarMatch[0], /border-left/)
  assert.doesNotMatch(exportBarMatch[0], /box-shadow/)
})

test('buildDecisionCardMarkdown формирует v1 карточку из 5 секций без email и лишних техполей', () => {
  const v1 = {
    ...appliedByB,
    version: 1,
    author_name: 'Борис <boris@urfu.ru>',
    data: {
      level_1_self_service: 'Студент сам видит график',
      level_2_no_system: '',
      level_3_no_need: '',
      funnel_levels: [],
    },
  }
  const md = buildDecisionCardMarkdown({
    projectTitle: 'Трекер подписок УрФУ',
    module: 'ikr',
    version: v1,
    includeAuthorName: true,
  })

  assert.equal(decisionCardFilename('ikr', 1), 'decision-ikr-v1.md')
  assert.match(md, /^# Карточка решения: ИКР \(v1\)/)
  assert.match(md, /\*\*Проект:\*\* Трекер подписок УрФУ/)
  assert.match(md, /\*\*Тип правки:\*\* Предложение ИИ/)
  assert.match(md, /\*\*Подтвердил\(а\):\*\* Борис <\[email скрыт\]>/)
  assert.doesNotMatch(md, /boris@urfu\.ru/)
  assert.doesNotMatch(md, /u-b/)
  assert.match(md, /## 1\. Что предполагали\nПервая зафиксированная версия раздела\./)
  assert.match(md, /## 2\. На какой материал опирались\n- Обезличенные коды источников: `M01`/)
  assert.match(md, /## 3\. Что изменили[\s\S]*\*\*Самообслуживание:\*\* Студент сам видит график/)
  assert.match(md, /## 4\. Почему согласились\nПодтвердили гипотезу на защите/)
  assert.match(md, /## 5\. Что ещё требует проверки/)
})

test('buildDecisionCardMarkdown для v2 показывает дифф с v1, needs_review, скрывает автора и не содержит email/сырых интервью', () => {
  const prevCanvas = {
    ...appliedByB,
    version: 1,
    data: {
      problem: [{ id: 'c1', text: 'Студенты забывают отменять триал' }],
      solution: [],
      key_metrics: [],
      uvp: [],
      unfair_advantage: [],
      channels: [],
      customer_segments: [],
      cost_structure: [],
      revenue_streams: [],
    },
  }
  const currCanvas = {
    ...appliedByA,
    version: 2,
    author_name: 'anna@urfu.ru',
    rationale: 'Контакт респондента respondent@mail.ru удалён, решение подтверждено командой',
    data: {
      ...prevCanvas.data,
      problem: [{ id: 'c1', text: 'Регулярные списания без уведомления' }],
      solution: [{ id: 's1', text: 'Напоминание за 3 дня' }],
    },
  }

  const mdHiddenAuthor = buildDecisionCardMarkdown({
    projectTitle: 'Подписки',
    module: 'canvas',
    version: currCanvas,
    previousVersion: prevCanvas,
    includeAuthorName: false,
    needsReview: true,
    reviewTrigger: 'research_analysis',
  })

  assert.doesNotMatch(mdHiddenAuthor, /\*\*Подтвердил\(а\):\*\*/)
  assert.doesNotMatch(mdHiddenAuthor, /anna@urfu\.ru|respondent@mail\.ru/)
  const section1Match = mdHiddenAuthor.match(/## 1\. Что предполагали([\s\S]*?)## 2\./)
  assert.ok(section1Match)
  assert.match(section1Match[1], /Студенты забывают отменять триал/)
  assert.doesNotMatch(section1Match[1], /Напоминание за 3 дня/)
  assert.match(mdHiddenAuthor, /## 2\. На какой материал опирались\n- Обезличенные коды источников: `M01`, `R02`/)
  assert.match(mdHiddenAuthor, /## 3\. Что изменили[\s\S]*\*\*Кратко:\*\* Добавлен вывод о регулярных списаниях/)
  assert.match(mdHiddenAuthor, /Регулярные списания без уведомления/)
  assert.match(mdHiddenAuthor, /Напоминание за 3 дня/)
  assert.match(mdHiddenAuthor, /## 4\. Почему согласились\nКонтакт респондента \[email скрыт\] удалён, решение подтверждено командой/)
  assert.match(mdHiddenAuthor, /- \[ \] Раздел отмечен «Нужно пересмотреть» \(обновился раздел «Анализ материалов»\)/)
  assert.match(mdHiddenAuthor, /- \[ \] Заполнить блок Lean Canvas «Ключевые метрики»/)

  const mdOnlyEmailAuthor = buildDecisionCardMarkdown({
    projectTitle: 'Подписки',
    module: 'canvas',
    version: currCanvas,
    previousVersion: prevCanvas,
    includeAuthorName: true,
  })
  assert.doesNotMatch(mdOnlyEmailAuthor, /\*\*Подтвердил\(а\):\*\*/)
})

test('buildDecisionCardMarkdown корректно обрабатывает пустые rationale/summary/cited_source_ids', () => {
  assert.equal(stripEmails('mail user.name+1@urfu.ru'), 'mail [email скрыт]')
  const md = buildDecisionCardMarkdown({
    module: 'smarter',
    version: {
      ...deletedAuthorMinimal,
      version: 2,
      data: {
        specific: 'Сделать напоминания',
        measurable: '',
        achievable: '',
        relevant: '',
        time_bound: '',
        evaluate: '',
        reevaluate: '',
      },
    },
  })
  assert.match(md, /## 1\. Что предполагали\nПредыдущая версия для сравнения недоступна\./)
  assert.match(md, /## 2\. На какой материал опирались\nОбезличенные коды источников не привязаны к этой версии\./)
  assert.match(md, /## 4\. Почему согласились\nПричина не указана\./)
  assert.match(md, /- \[ \] Заполнить критерий M \(Измеримость\)/)
  assert.doesNotMatch(md, /\bnull\b|\bundefined\b/)
})

test('buildDecisionCardMarkdown для research_analysis собирает источники из findings, открытые проверки и форматирует локальную дату', () => {
  assert.equal(sanitizeAuthorName('anna@urfu.ru'), null)
  assert.equal(sanitizeAuthorName('Анна Петрова <anna@urfu.ru>'), 'Анна Петрова <[email скрыт]>')
  assert.equal(sanitizeAuthorName('   '), null)

  const isoTimestamp = '2026-12-13T21:30:00Z'
  const parsed = new Date(isoTimestamp)
  const expectedLocalDate = `${String(parsed.getDate()).padStart(2, '0')}.${String(
    parsed.getMonth() + 1,
  ).padStart(2, '0')}.${parsed.getFullYear()}`

  const analysisVersion = {
    ...appliedByA,
    version: 1,
    created_at: isoTimestamp,
    cited_source_ids: [],
    data: {
      summary: 'Синтез интервью по подпискам',
      findings: [
        { id: 'f1', text: 'Пользователи забывают про автопродление', cited_source_ids: ['M01', 'R03'] },
      ],
      hypothesis_verdicts: [
        { hypothesis: 'Нужны пуши за 3 дня', verdict: 'inconclusive', evidence: 'Нужно больше данных' },
        { hypothesis: 'Дорогой тариф мешает', verdict: 'confirmed', evidence: 'Подтверждено в M01' },
      ],
      next_actions: ['Провести 3 доп. интервью по сегменту Б'],
    },
  }

  const md = buildDecisionCardMarkdown({
    projectTitle: 'Трекер',
    module: 'research_analysis',
    version: analysisVersion,
  })
  assert.match(md, new RegExp(`\\*\\*Дата:\\*\\* ${expectedLocalDate.replaceAll('.', '\\.')}`))
  assert.match(md, /## 2\. На какой материал опирались\n- Обезличенные коды источников: `M01`, `R03`/)
  const section5 = md.split('## 5. Что ещё требует проверки')[1] ?? ''
  assert.match(section5, /- \[ \] Следующий шаг: Провести 3 доп\. интервью по сегменту Б/)
  assert.match(section5, /- \[ \] Проверить гипотезу \(Недостаточно данных\): Нужны пуши за 3 дня/)
  assert.doesNotMatch(section5, /Дорогой тариф мешает/)

  const dateOnlyMd = buildDecisionCardMarkdown({
    projectTitle: 'Трекер',
    module: 'research_analysis',
    version: { ...analysisVersion, created_at: '2026-12-14' },
  })
  assert.match(dateOnlyMd, /\*\*Дата:\*\* 14\.12\.2026/)
  assert.doesNotMatch(dateOnlyMd, /## 6\. Упражнение «Передай решение»/)

  const handoffMd = buildDecisionCardMarkdown({
    projectTitle: 'Трекер',
    module: 'research_analysis',
    version: analysisVersion,
    includeHandoffExercise: true,
  })
  assert.match(handoffMd, /## 6\. Упражнение «Передай решение» \(для напарника\)/)
  assert.match(handoffMd, /- \[ \] \*\*Что меняется в продукте после этого решения\?\*\* Опишите своими словами в 1–2 предложениях\./)
  assert.match(handoffMd, /- \[ \] \*\*Какое новое свидетельство из интервью или метрик заставило бы пересмотреть это решение\?\*\*/)
})

test('ArtifactHistory помечает текущую версию, автора «Подтвердил(а):» и чекбокс «Передай решение»', () => {
  const previewDetail = {
    ...appliedByA,
    data: {
      level_1_self_service: 'Студент видит списание заранее',
      level_2_no_system: '',
      level_3_no_need: '',
      funnel_levels: [],
    },
  }
  const html = renderToStaticMarkup(
    createElement(ArtifactHistory, {
      projectId: 'p1',
      currentUserId: 'u-a',
      initialVersions: [appliedByA, appliedByB],
      initialPreview: previewDetail,
      onClose: () => {},
      onRestore: async () => {},
    }),
  )

  assert.match(html, /class="history-current-badge">Текущая<\/span>/)
  assert.equal((html.match(/history-current-badge/g) ?? []).length, 2)
  assert.match(html, /Подтвердил\(а\): Анна/)
  assert.match(html, /Подтвердил\(а\): Борис/)
  assert.match(html, /class="history-preview-author">Подтвердил\(а\): Анна<\/span>/)
  assert.match(html, /Добавить вопросы упражнения «Передай решение»/)
})

test('Идея 6.2: checkIkrImplementationBias и Ikr показывают спокойный хинт без блокировки', () => {
  const appBias = checkIkrImplementationBias({
    levels: ['Сделать удобное приложение', '', ''],
    funnel: [],
  })
  assert.deepEqual(appBias, {
    reason: 'Формулировка описывает инструмент или реализацию, а не желаемый эффект.',
    question: 'Что изменится у пользователя, когда эта задача будет решена?',
  })

  const botBias = checkIkrImplementationBias({
    levels: ['Создать телеграм-бот для заметок', '', ''],
    funnel: [],
  })
  assert.ok(botBias)

  for (const biasedText of [
    'Сделать приложение для студентов',
    'Сделать сайт для клиентов',
    'Сделать удобное приложение для студентов',
  ]) {
    assert.ok(
      checkIkrImplementationBias({ levels: [biasedText, '', ''], funnel: [] }),
      `Ожидалась мягкая подсказка 6.2 для: ${biasedText}`,
    )
  }

  assert.equal(
    checkIkrImplementationBias({
      levels: ['Приложение помогает студенту находить аудиторию за 2 минуты без очередей', '', ''],
      funnel: [],
    }),
    null,
  )

  assert.equal(
    checkIkrImplementationBias({
      levels: ['Пользователь сразу видит расход без ручного ввода', '', ''],
      funnel: [],
    }),
    null,
  )
  assert.equal(
    checkIkrImplementationBias({
      levels: ['', 'Системы нет, а функция выполняется', ''],
      funnel: [],
    }),
    null,
  )
  assert.equal(
    checkIkrImplementationBias({
      levels: ['', 'Если самой системы не существует, задача всё равно решается', ''],
      funnel: [],
    }),
    null,
  )
  assert.equal(checkIkrImplementationBias({ levels: ['', '', ''], funnel: [] }), null)

  const biasedHtml = renderToStaticMarkup(
    createElement(Ikr, {
      value: { levels: ['Сделать удобное приложение', '', ''], funnel: [] },
      onChange: () => {},
      error: '',
    }),
  )
  assert.match(biasedHtml, /<aside class="ikr-soft-hint" role="note">/)
  assert.match(biasedHtml, /Формулировка описывает инструмент или реализацию, а не желаемый эффект\./)
  assert.match(biasedHtml, /Что изменится у пользователя, когда эта задача будет решена\?/)

  const cleanHtml = renderToStaticMarkup(
    createElement(Ikr, {
      value: { levels: ['Пользователь сразу видит расход без ручного ввода', '', ''], funnel: [] },
      onChange: () => {},
      error: '',
    }),
  )
  assert.doesNotMatch(cleanHtml, /ikr-soft-hint/)

  const artifactCss = readFileSync(join(root, 'src/workspace/artifact.css'), 'utf8')
  const hintRule = artifactCss.match(/\.ikr-soft-hint\s*\{[^}]*\}/)
  assert.ok(hintRule, 'ожидается правило .ikr-soft-hint')
  assert.doesNotMatch(hintRule[0], /border-left/)
  assert.doesNotMatch(hintRule[0], /box-shadow/)
})

test('DF-04: Smarter отображает баннер пересмотра и confirmArtifactReviewed подключён симметрично', () => {
  assert.equal(getSmarterReviewBanner(false, 'ikr'), null)
  const ikrTriggerBanner = getSmarterReviewBanner(true, 'ikr')
  assert.equal(ikrTriggerBanner?.triggerTitle, 'ИКР')
  assert.match(ikrTriggerBanner?.reason ?? '', /Раздел «ИКР» обновился позже SMARTER/)
  const selfTriggerBanner = getSmarterReviewBanner(true, 'smarter')
  assert.equal(selfTriggerBanner?.triggerTitle, null)

  const baseCriteria = {
    specific: 'Конкретная цель',
    measurable: '',
    achievable: '',
    relevant: '',
    time_bound: '',
    evaluate: '',
    reevaluate: '',
  }
  const reviewHtml = renderToStaticMarkup(
    createElement(Smarter, {
      value: { criteria: baseCriteria, expanded: null },
      onChange: () => {},
      error: '',
      needsReview: true,
      reviewTrigger: 'ikr',
      onConfirmReviewed: async () => {},
    }),
  )
  assert.match(reviewHtml, /class="smarter-review-banner"/)
  assert.match(reviewHtml, /Нужно пересмотреть критерии/)
  assert.match(reviewHtml, /Раздел «ИКР» обновился позже SMARTER/)
  assert.match(reviewHtml, /Проверено — сохранить актуальность/)

  const cleanHtml = renderToStaticMarkup(
    createElement(Smarter, {
      value: { criteria: baseCriteria, expanded: null },
      onChange: () => {},
      error: '',
      needsReview: false,
    }),
  )
  assert.doesNotMatch(cleanHtml, /smarter-review-banner/)

  const smarterCss = readFileSync(join(root, 'src/workspace/smarter.css'), 'utf8')
  assert.match(smarterCss, /\.smarter-review-banner\s*\{/)
  assert.match(smarterCss, /@media \(pointer: coarse\)[\s\S]*\.smarter-review-confirm-btn/)
  assert.match(smarterCss, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.smarter-review-confirm-btn/)

  const contextSrc = readFileSync(join(root, 'src/workspace/WorkspaceContext.tsx'), 'utf8')
  const panelSrc = readFileSync(join(root, 'src/workspace/WorkspacePanel.tsx'), 'utf8')
  assert.match(contextSrc, /confirmArtifactReviewed:\s*\(module:\s*ArtifactModule\)\s*=>\s*Promise<void>/)
  assert.doesNotMatch(contextSrc, /confirmCanvasReviewed/)
  assert.match(panelSrc, /actions\.confirmArtifactReviewed\('smarter'\)/)
  assert.match(panelSrc, /actions\.confirmArtifactReviewed\('canvas'\)/)
  assert.match(panelSrc, /actions\.confirmArtifactReviewed\('story_map'\)/)
})
