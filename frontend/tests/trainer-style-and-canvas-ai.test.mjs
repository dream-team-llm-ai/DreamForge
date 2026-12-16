import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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

const [clientMod, trainerMod, storageMod, panelsMod, hookMod, trainerViewMod, canvasViewMod] = await Promise.all([
  load('api/client.ts'),
  load('api/trainer.ts'),
  load('workspace/workspaceStorage.ts'),
  load('workspace/panels.ts'),
  load('workspace/hooks/useWorkspaceTrainer.ts'),
  load('workspace/Trainer.tsx'),
  load('workspace/Canvas.tsx'),
])

beforeEach(() => {
  storage.clear()
  fetchQueue = []
  fetchCalls = []
  clientMod.setAccessToken('jwt-test')
})

test('workspaceStorage: normalizeTrainerStyle, restoreWorkspace и workspaceDocument сохраняют trainer_style без localStorage', () => {
  assert.equal(storageMod.normalizeTrainerStyle(undefined), 'coach')
  assert.equal(storageMod.normalizeTrainerStyle('unknown'), 'coach')
  assert.equal(storageMod.normalizeTrainerStyle('autonomous'), 'autonomous')
  assert.equal(storageMod.normalizeTrainerStyle('consultant'), 'consultant')

  const emptyRestored = storageMod.restoreWorkspace({
    project_id: 'p1',
    schema_version: 1,
    revision: 0,
    updated_at: null,
    state: {
      panels: [],
      active_panel_id: null,
      maximized_panel_id: null,
      sidebar_collapsed: false,
      active_dialog_id: null,
      trainer_style: 'consultant',
      theory_positions: {},
      trainer_seen_tools: [],
    },
  }, [])
  assert.equal(emptyRestored.trainerStyle, 'consultant')

  const restoredDefault = storageMod.restoreWorkspace({
    project_id: 'p1',
    schema_version: 1,
    revision: 3,
    updated_at: null,
    state: {
      panels: [{ id: 'left', width_ratio: 0.62, active_tab_id: 'canvas', tabs: [{ id: 'canvas', kind: 'tool', module_key: 'canvas' }] }],
      active_panel_id: 'left',
      maximized_panel_id: null,
      sidebar_collapsed: false,
      active_dialog_id: null,
      theory_positions: {},
      trainer_seen_tools: [],
    },
  }, [])
  assert.equal(restoredDefault.trainerStyle, 'coach')

  const restoredAuto = storageMod.restoreWorkspace({
    project_id: 'p1',
    schema_version: 1,
    revision: 4,
    updated_at: null,
    state: {
      panels: [{ id: 'left', width_ratio: 0.62, active_tab_id: 'canvas', tabs: [{ id: 'canvas', kind: 'tool', module_key: 'canvas' }] }],
      active_panel_id: 'left',
      maximized_panel_id: null,
      sidebar_collapsed: false,
      active_dialog_id: null,
      trainer_style: 'autonomous',
      theory_positions: {},
      trainer_seen_tools: [],
    },
  }, [])
  assert.equal(restoredAuto.trainerStyle, 'autonomous')

  const beforeKeys = Array.from(storage.keys())
  const doc = storageMod.workspaceDocument(restoredAuto, null)
  assert.equal(doc.trainer_style, 'autonomous')
  assert.deepEqual(Array.from(storage.keys()), beforeKeys)
})

test('trainer.ts & useWorkspaceTrainer: style прокидывается в payload, key и 409 DIALOG_ALREADY_EXISTS fallback', async () => {
  const targets = { sprint: null, team_review: null }
  const coachTurn = hookMod.trainerTurnPayload('d1', 'Собери Canvas', 'canvas', null, targets, [], undefined, false, 'coach')
  const autoTurn = hookMod.trainerTurnPayload('d1', 'Собери Canvas', 'canvas', null, targets, [], undefined, false, 'autonomous')
  assert.equal(coachTurn.payload.style, 'coach')
  assert.equal(autoTurn.payload.style, 'autonomous')
  assert.notEqual(coachTurn.key, autoTurn.key)

  const detail = {
    id: 'd1',
    project_id: 'p1',
    module_type: 'canvas',
    title: 'Lean Canvas',
    last_activity_at: '2026-12-15T12:00:00Z',
    created_at: '2026-12-15T12:00:00Z',
    updated_at: '2026-12-15T12:00:00Z',
    turns: [
      {
        run_status: 'succeeded',
        user_message: {
          id: 'u1',
          client_message_id: 'cm-first',
          author_user_id: 'usr1',
          author_name: 'Денис',
          content: 'Собери Canvas',
          mode: 'canvas',
          active_field: null,
          target_id: null,
          material_ids: [],
          created_at: '2026-12-15T12:00:00Z',
        },
        assistant_message: null,
      },
    ],
  }

  // 1) first-message forwards style
  mockFetch(() => jsonResponse({ dialog_id: 'd1', user_message: detail.turns[0].user_message, run_status: 'succeeded' }))
  mockFetch(() => jsonResponse(detail))
  await trainerMod.sendTurnWithRecovery({
    projectId: 'p1',
    dialogId: 'd1',
    isFirst: true,
    payload: {
      dialog_id: 'd1',
      client_message_id: 'cm-first',
      content: 'Собери Canvas',
      mode: 'canvas',
      style: 'autonomous',
      active_field: null,
      target_id: null,
      material_ids: [],
    },
  })
  const firstBody = JSON.parse(fetchCalls[0].init.body)
  assert.equal(firstBody.style, 'autonomous')

  // 2) sendMessage + 409 DIALOG_ALREADY_EXISTS fallback preserve style
  fetchCalls = []
  mockFetch(() => jsonResponse({ error: { code: 'DIALOG_ALREADY_EXISTS', message: 'exists' } }, 409))
  mockFetch(() => jsonResponse({ ...detail, turns: [] }))
  mockFetch(() => jsonResponse({ dialog_id: 'd1', user_message: detail.turns[0].user_message, run_status: 'succeeded' }))
  mockFetch(() => jsonResponse({
    ...detail,
    turns: [{ ...detail.turns[0], user_message: { ...detail.turns[0].user_message, client_message_id: 'cm-next' } }],
  }))
  await trainerMod.sendTurnWithRecovery({
    projectId: 'p1',
    dialogId: 'd1',
    isFirst: true,
    payload: {
      dialog_id: 'd1',
      client_message_id: 'cm-next',
      content: 'Помогите',
      mode: 'canvas',
      style: 'consultant',
      active_field: null,
      target_id: null,
      material_ids: [],
    },
  })
  const fallbackBody = JSON.parse(fetchCalls[2].init.body)
  assert.equal(fallbackBody.style, 'consultant')
})

test('panels.ts: open-trainer-beside открывает тренера рядом с Canvas из 1, 2 и развёрнутой панели', () => {
  const singleCanvas = {
    panels: [{ id: 'left', tabs: ['canvas'], active: 'canvas' }],
    focused: 'left',
    maximized: null,
    visited: ['canvas'],
    theorySeen: [],
    theory: {},
    theoryScroll: {},
  }
  const splitBeside = panelsMod.updateLayout(singleCanvas, { type: 'open-trainer-beside', stage: 'canvas' })
  assert.equal(splitBeside.panels.length, 2)
  assert.equal(splitBeside.panels[0].active, 'canvas')
  assert.equal(splitBeside.panels[1].active, 'trainer')
  assert.equal(splitBeside.focused, 'right')
  assert.equal(splitBeside.maximized, null)
  assert.equal(panelsMod.trainerScope(splitBeside), 'canvas')

  const bothInLeftMaximized = {
    panels: [
      { id: 'left', tabs: ['canvas', 'trainer'], active: 'canvas' },
      { id: 'right', tabs: ['overview'], active: 'overview' },
    ],
    focused: 'left',
    maximized: 'left',
    visited: ['canvas'],
    theorySeen: [],
    theory: {},
    theoryScroll: {},
  }
  const movedAside = panelsMod.updateLayout(bothInLeftMaximized, { type: 'open-trainer-beside', stage: 'canvas' })
  assert.equal(movedAside.maximized, null)
  assert.equal(movedAside.focused, 'right')
  assert.deepEqual(movedAside.panels[0].tabs, ['canvas'])
  assert.equal(movedAside.panels[0].active, 'canvas')
  assert.equal(movedAside.panels[1].active, 'trainer')
  assert.ok(movedAside.panels[1].tabs.includes('trainer'))
  assert.equal(panelsMod.trainerScope(movedAside), 'canvas')

  const atTabLimitWithTheory = {
    panels: [
      { id: 'left', tabs: ['overview', 'ikr', 'research', 'smarter', 'canvas'], active: 'canvas' },
      { id: 'right', tabs: ['stories', 'backlog', 'sprints', 'theory-ikr', 'theory-canvas'], active: 'stories' },
    ],
    focused: 'left',
    maximized: 'left',
    visited: ['canvas'],
    theorySeen: [],
    theory: {},
    theoryScroll: {},
  }
  const replacedTheory = panelsMod.updateLayout(atTabLimitWithTheory, { type: 'open-trainer-beside', stage: 'canvas' })
  assert.equal(panelsMod.tabCount(replacedTheory), panelsMod.tabLimit)
  assert.equal(replacedTheory.maximized, null)
  assert.equal(replacedTheory.focused, 'right')
  assert.equal(replacedTheory.panels[1].active, 'trainer')
  assert.ok(replacedTheory.panels[1].tabs.includes('trainer'))

  const atTabLimitWithoutTheoryOrTrainer = {
    panels: [
      { id: 'left', tabs: ['overview', 'ikr', 'research', 'smarter', 'canvas'], active: 'canvas' },
      { id: 'right', tabs: ['stories', 'backlog', 'sprints', 'overview', 'ikr'], active: 'stories' },
    ],
    focused: 'left',
    maximized: 'left',
    visited: ['canvas'],
    theorySeen: [],
    theory: {},
    theoryScroll: {},
  }
  const capped = panelsMod.updateLayout(atTabLimitWithoutTheoryOrTrainer, { type: 'open-trainer-beside', stage: 'canvas' })
  assert.equal(panelsMod.tabCount(capped), panelsMod.tabLimit)
  assert.equal(capped.maximized, null)
  assert.equal(capped.panels.some(panel => panel.tabs.includes('trainer')), false)
})

test('Trainer.tsx и Canvas.tsx: рендер 3-позиционного radiogroup и кнопки «Собрать Canvas с ИИ»', () => {
  const trainerHtml = renderToStaticMarkup(createElement(trainerViewMod.Trainer, {
    draft: '',
    materials: [],
    materialIds: [],
    draftErrors: {},
    draftOperations: new Map(),
    busy: false,
    mode: 'canvas',
    style: 'consultant',
    onDraft: () => {},
    onMaterialIds: () => {},
    onSend: () => {},
    onApplyDraft: async () => {},
    onDismissDraft: async () => {},
    onManualFinding: () => {},
    onStyleChange: () => {},
  }))
  assert.match(trainerHtml, /role="radiogroup"/)
  assert.match(trainerHtml, /aria-label="Режим работы ИИ-тренера"/)
  assert.match(trainerHtml, />Авто<\/button>/)
  assert.match(trainerHtml, />Тренер<\/button>/)
  assert.match(trainerHtml, />Консультант<\/button>/)
  assert.match(trainerHtml, /Только консультирует и задаёт вопросы, сам не заполняет/)
  assert.match(trainerHtml, /role="radio" aria-checked="true" tabindex="0"[^>]*>Консультант<\/button>/)

  const emptyCanvas = {
    problem: [],
    solution: [],
    key_metrics: [],
    uvp: [],
    unfair_advantage: [],
    channels: [],
    customer_segments: [],
    cost_structure: [],
    revenue_streams: [],
  }
  const canvasIdleHtml = renderToStaticMarkup(createElement(canvasViewMod.Canvas, {
    value: emptyCanvas,
    onChange: () => {},
    onAssembleWithAi: () => {},
    aiBusy: false,
  }))
  assert.match(canvasIdleHtml, /Собрать Canvas с ИИ/)
  assert.doesNotMatch(canvasIdleHtml, /canvas-assemble-btn" disabled/)

  const canvasBusyHtml = renderToStaticMarkup(createElement(canvasViewMod.Canvas, {
    value: emptyCanvas,
    onChange: () => {},
    onAssembleWithAi: () => {},
    aiBusy: true,
  }))
  assert.match(canvasBusyHtml, /disabled=""/)
  assert.match(canvasBusyHtml, /aria-busy="true"/)
  assert.match(canvasBusyHtml, /Собираем Canvas…/)
})

test('Контракты Stage 2: клавиатура radiogroup, touch >= 44px, reduced-motion, 0 any и 0 внешних CDN', () => {
  const read = rel => readFileSync(new URL('../src/' + rel, import.meta.url), 'utf8')
  const trainerSrc = read('workspace/Trainer.tsx')
  const trainerCss = read('workspace/trainer.css')
  const canvasSrc = read('workspace/Canvas.tsx')
  const canvasCss = read('workspace/canvas.css')
  const contextSrc = read('workspace/WorkspaceContext.tsx')
  const typesSrc = read('api/types.ts')

  assert.match(trainerSrc, /event\.altKey\s*\|\|\s*event\.ctrlKey\s*\|\|\s*event\.metaKey\s*\|\|\s*event\.shiftKey/)
  assert.match(trainerSrc, /ArrowLeft/)
  assert.match(trainerSrc, /ArrowRight/)
  assert.match(trainerCss, /\.trainer-style-option\s*\{[\s\S]*min-width:\s*0/)
  assert.match(trainerCss, /@media \(pointer: coarse\)[\s\S]*\.trainer-style-option\s*\{\s*min-height:\s*44px/)
  assert.match(trainerCss, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.trainer-style-option/)
  assert.match(canvasSrc, /Собрать Canvas с ИИ/)
  assert.match(canvasSrc, /aria-label=\{aiBusy\s*\?\s*'Собираем Canvas…/)
  assert.match(canvasCss, /@media \(pointer: coarse\)[\s\S]*\.canvas-assemble-btn/)
  assert.match(canvasCss, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.canvas-assemble-btn/)
  assert.match(contextSrc, /open-trainer-beside/)
  assert.match(contextSrc, /setAssemblingCanvas/)
  assert.match(contextSrc, /style:\s*'autonomous'/)

  for (const src of [trainerSrc, canvasSrc, contextSrc, typesSrc]) {
    assert.doesNotMatch(src, /:\s*any\b|<any>|as\s+any\b/)
    assert.doesNotMatch(src, /https?:\/\//)
  }
  assert.doesNotMatch(read('workspace/workspaceStorage.ts'), /localStorage/)

  const hookSrc = read('workspace/hooks/useWorkspaceTrainer.ts')
  assert.match(hookSrc, /pendingNewDialogIdRef\s*=\s*useRef\(new Map<StageId \| 'general', string>\(\)\)/)
  assert.match(hookSrc, /pendingNewDialogIdRef\.current\.get\(effectiveDialogScope\)/)
  assert.match(hookSrc, /pendingNewDialogIdRef\.current\.delete\(dialogScope\)/)
  assert.match(hookSrc, /resolveRebuildStyleOverride/)
})

test('resolveRebuildStyleOverride временно переключает стиль только из режима Консультант', async () => {
  const { resolveRebuildStyleOverride } = await load('workspace/hooks/useWorkspaceTrainer.ts')
  const fullCanvas = resolveRebuildStyleOverride({ artifact_type: 'canvas', scope: 'full' }, 'consultant')
  assert.equal(fullCanvas.style, 'autonomous')
  assert.match(fullCanvas.statusNotice ?? '', /Консультант/)

  const fieldSmarter = resolveRebuildStyleOverride({ artifact_type: 'smarter', scope: 'field' }, 'consultant')
  assert.equal(fieldSmarter.style, 'coach')
  assert.match(fieldSmarter.statusNotice ?? '', /Консультант/)

  assert.deepEqual(resolveRebuildStyleOverride({ artifact_type: 'canvas', scope: 'full' }, 'coach'), {})
  assert.deepEqual(resolveRebuildStyleOverride({ artifact_type: 'smarter', scope: 'field' }, 'autonomous'), {})
})

test('DF-01 & DF-03: canTriggerTrainerRetry, retryLastSend и немедленный flush при смене trainerStyle', async () => {
  const { canTriggerTrainerRetry } = hookMod
  const { shouldFlushWorkspaceImmediately } = await load('workspace/hooks/useWorkspaceLayout.ts')

  assert.equal(canTriggerTrainerRetry(undefined, '', false), false)
  assert.equal(canTriggerTrainerRetry(undefined, '   ', false), false)
  assert.equal(canTriggerTrainerRetry(undefined, 'Текст запроса', false), true)
  assert.equal(canTriggerTrainerRetry(undefined, '', true), true)
  assert.equal(canTriggerTrainerRetry('d1', 'Текст запроса', true), false)
  assert.equal(canTriggerTrainerRetry('d1', '', true), false)

  assert.equal(shouldFlushWorkspaceImmediately('coach', 'coach'), false)
  assert.equal(shouldFlushWorkspaceImmediately('coach', 'autonomous'), true)
  assert.equal(shouldFlushWorkspaceImmediately('autonomous', 'consultant'), true)

  const read = rel => readFileSync(new URL('../src/' + rel, import.meta.url), 'utf8')
  const hookSrc = read('workspace/hooks/useWorkspaceTrainer.ts')
  const panelSrc = read('workspace/TrainerPanel.tsx')
  const contextSrc = read('workspace/WorkspaceContext.tsx')
  const layoutSrc = read('workspace/hooks/useWorkspaceLayout.ts')

  assert.match(hookSrc, /lastFailedSendRef\.current\s*=\s*failedParams/)
  assert.match(hookSrc, /canRetrySend:\s*Boolean\(lastFailedSend && lastFailedSend\.mode === trainerMode\)/)
  assert.match(hookSrc, /retryLastSend/)
  assert.match(panelSrc, /canTriggerTrainerRetry\(pendingDialog, draft, state\.canRetrySend\)/)
  assert.match(panelSrc, /actions\.retryLastSend\(\)/)
  assert.match(contextSrc, /canRetrySend:\s*trainer\.canRetrySend/)
  assert.match(contextSrc, /retryLastSend:\s*trainer\.retryLastSend/)
  assert.match(layoutSrc, /prevTrainerStyleRef\s*=\s*useRef\(trainerStyle\)/)
  assert.match(layoutSrc, /shouldFlushWorkspaceImmediately\(prevTrainerStyleRef\.current, trainerStyle\)/)
  assert.match(layoutSrc, /if \(flushNow\) \{\s*void flush\(\)\.catch\(\(\) => undefined\)/)
})
