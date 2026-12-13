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
const { Ikr } = await vite.ssrLoadModule('/src/workspace/Ikr.tsx')
const { Smarter } = await vite.ssrLoadModule('/src/workspace/Smarter.tsx')
const { Research } = await vite.ssrLoadModule('/src/workspace/Research.tsx')
const { Canvas } = await vite.ssrLoadModule('/src/workspace/Canvas.tsx')
const { StoryMap } = await vite.ssrLoadModule('/src/workspace/StoryMap.tsx')
const { createEmptyCanvas } = await vite.ssrLoadModule('/src/api/artifacts.ts')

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
})
