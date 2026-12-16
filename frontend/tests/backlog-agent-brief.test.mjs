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

const {
  AGENT_BRIEF_CONFLICT_MESSAGE,
  AGENT_BRIEF_CYCLE_STEPS,
  buildAgentBrief,
  formatBacklogCycleTime,
  getAgentBriefAcceptanceState,
  resolveBriefStatusResultUrl,
  safeExternalHttpUrl,
  updateBacklogStatusFromBrief,
  validateResultUrl,
} = await vite.ssrLoadModule('/src/api/backlog.ts')
const { ApiError } = await vite.ssrLoadModule('/src/api/client.ts')
const { AgentBriefModalContent, Backlog } = await vite.ssrLoadModule('/src/workspace/Backlog.tsx')

const sampleItem = {
  id: 'item-1',
  project_id: 'proj-1',
  title: 'Собрать парсер выписок',
  item_type: 'task',
  priority: 'high',
  status: 'todo',
  epic: 'Импорт',
  assignee_user_id: null,
  executor: 'agent',
  executor_reason: 'Чёткая алгоритмическая спецификация',
  estimate_hours: 4,
  story_points: 3,
  acceptance_criteria: ['Выделяет регулярные списания', 'Покрыто модульными тестами'],
  position: 0,
  version: 2,
  created_at: '2026-12-14T10:00:00Z',
  updated_at: '2026-12-14T10:00:00Z',
}

test('buildAgentBrief и AGENT_BRIEF_CYCLE_STEPS явно описывают внешний запуск и приёмку', () => {
  const brief = buildAgentBrief(sampleItem, [])
  assert.match(brief.brief_markdown, /## Передача внешнему агенту и приёмка/)
  assert.match(brief.brief_markdown, /вне DreamForge/)
  assert.match(brief.brief_markdown, /подтвердите статус задачи в бэклоге DreamForge/)

  assert.deepEqual(AGENT_BRIEF_CYCLE_STEPS, [
    'Скопируйте задание и передайте внешнему ИИ-агенту вне DreamForge',
    'Проверьте результат по критериям приёмки',
    'Подтвердите выполнение задачи',
  ])
})

test('getAgentBriefAcceptanceState рассчитывает доступность действий владельца по статусу и критериям', () => {
  const todoUnchecked = getAgentBriefAcceptanceState('todo', 2, 0)
  assert.equal(todoUnchecked.canStartWork, true)
  assert.equal(todoUnchecked.canConfirmDone, false)
  assert.equal(todoUnchecked.isDone, false)

  const todoOneChecked = getAgentBriefAcceptanceState('todo', 2, 1)
  assert.equal(todoOneChecked.canStartWork, true)
  assert.equal(todoOneChecked.canConfirmDone, true)
  assert.equal(todoOneChecked.isDone, false)

  const inProgressOneChecked = getAgentBriefAcceptanceState('in_progress', 2, 1)
  assert.equal(inProgressOneChecked.canStartWork, false)
  assert.equal(inProgressOneChecked.canConfirmDone, true)
  assert.equal(inProgressOneChecked.isDone, false)

  const todoNoCriteria = getAgentBriefAcceptanceState('todo', 0, 0)
  assert.equal(todoNoCriteria.canStartWork, true)
  assert.equal(todoNoCriteria.canConfirmDone, true)
  assert.equal(todoNoCriteria.isDone, false)

  const alreadyDone = getAgentBriefAcceptanceState('done', 2, 0)
  assert.equal(alreadyDone.canStartWork, false)
  assert.equal(alreadyDone.canConfirmDone, false)
  assert.equal(alreadyDone.isDone, true)

  const clampedOverflow = getAgentBriefAcceptanceState('todo', 2, 5)
  assert.match(clampedOverflow.hint, /Проверено критериев: 2 из 2/)
})

test('updateBacklogStatusFromBrief отправляет expected_version и обрабатывает 409 и обычные ошибки', async () => {
  let receivedArgs = null
  const updatedItem = { ...sampleItem, status: 'done', version: 3 }
  const okResult = await updateBacklogStatusFromBrief(sampleItem, 'done', async (id, payload) => {
    receivedArgs = { id, payload }
    return updatedItem
  })
  assert.deepEqual(receivedArgs, {
    id: 'item-1',
    payload: { status: 'done', expected_version: 2 },
  })
  assert.deepEqual(okResult, { ok: true, item: updatedItem })

  const conflictResult = await updateBacklogStatusFromBrief(sampleItem, 'done', async () => {
    throw new ApiError(409, 'BACKLOG_VERSION_CONFLICT', 'Старая версия')
  })
  assert.deepEqual(conflictResult, {
    ok: false,
    conflict: true,
    message: AGENT_BRIEF_CONFLICT_MESSAGE,
  })

  const apiErrorResult = await updateBacklogStatusFromBrief(sampleItem, 'in_progress', async () => {
    throw new ApiError(500, 'INTERNAL_ERROR', 'Сервер временно недоступен')
  })
  assert.deepEqual(apiErrorResult, {
    ok: false,
    conflict: false,
    message: 'Сервер временно недоступен',
  })

  const genericErrorResult = await updateBacklogStatusFromBrief(sampleItem, 'in_progress', async () => {
    throw new Error('Unexpected')
  })
  assert.deepEqual(genericErrorResult, {
    ok: false,
    conflict: false,
    message: 'Не удалось обновить статус задачи.',
  })
})

test('Backlog меню строки и AgentBriefModalContent: «Задание для агента», внешний запуск и приёмка владельцем', () => {
  const tableHtml = renderToStaticMarkup(createElement(Backlog, {
    items: [sampleItem],
    members: [],
    onCreate: async () => sampleItem,
    onUpdate: async () => sampleItem,
    onDelete: async () => {},
    onReorder: async () => {},
    backlogVersion: 1,
  }))
  assert.match(tableHtml, /aria-label="Задание для агента для «Собрать парсер выписок»"/)
  assert.match(tableHtml, />Задание для агента<\/button>/)
  assert.doesNotMatch(tableHtml, />AgentBrief<\/button>/)

  const sampleBrief = buildAgentBrief(sampleItem, [])

  const todoHtml = renderToStaticMarkup(createElement(AgentBriefModalContent, {
    item: sampleItem,
    brief: sampleBrief,
    loading: false,
    loadError: '',
    checkedCriteria: [],
    copied: false,
    updating: false,
    actionError: '',
    actionNotice: '',
    onToggleCriterion: () => {},
    onStatusChange: () => {},
    onCopy: () => {},
    onRetryLoad: () => {},
    onClose: () => {},
  }))
  assert.match(todoHtml, /<h2 id="backlog-brief-title">Задание для агента: Собрать парсер выписок<\/h2>/)
  assert.match(todoHtml, /class="backlog-modal-header backlog-modal-header--brief"/)
  assert.match(todoHtml, /class="backlog-brief-meta"/)
  assert.match(todoHtml, /Формат AgentBrief/)
  assert.match(todoHtml, /вне DreamForge/)
  assert.match(todoHtml, /Приёмка результата владельцем/)
  assert.equal((todoHtml.match(/type="checkbox"/g) ?? []).length, 2)
  assert.match(todoHtml, />Перевести в работу<\/button>/)
  assert.match(todoHtml, /disabled=""[^>]*>Критерии проверены — закрыть задачу<\/button>/)

  const inProgressCheckedHtml = renderToStaticMarkup(createElement(AgentBriefModalContent, {
    item: { ...sampleItem, status: 'in_progress' },
    brief: sampleBrief,
    loading: false,
    loadError: '',
    checkedCriteria: [0],
    copied: false,
    updating: false,
    actionError: '',
    actionNotice: '',
    onToggleCriterion: () => {},
    onStatusChange: () => {},
    onCopy: () => {},
    onRetryLoad: () => {},
    onClose: () => {},
  }))
  assert.doesNotMatch(inProgressCheckedHtml, />Перевести в работу<\/button>/)
  assert.match(inProgressCheckedHtml, /Проверено критериев: 1 из 2/)
  assert.match(inProgressCheckedHtml, /<button type="button" class="backlog-primary-btn">Критерии проверены — закрыть задачу<\/button>/)

  const noCriteriaHtml = renderToStaticMarkup(createElement(AgentBriefModalContent, {
    item: { ...sampleItem, acceptance_criteria: [] },
    brief: { ...sampleBrief, acceptance_criteria: [] },
    loading: false,
    loadError: '',
    checkedCriteria: [],
    copied: false,
    updating: false,
    actionError: '',
    actionNotice: '',
    onToggleCriterion: () => {},
    onStatusChange: () => {},
    onCopy: () => {},
    onRetryLoad: () => {},
    onClose: () => {},
  }))
  assert.match(noCriteriaHtml, /<button type="button" class="backlog-primary-btn">Критерии проверены — закрыть задачу<\/button>/)
  assert.match(
    noCriteriaHtml,
    /class="backlog-brief-step" data-step-state="active"><span class="backlog-brief-step-num" aria-hidden="true">1<\/span>/,
  )

  const doneHtml = renderToStaticMarkup(createElement(AgentBriefModalContent, {
    item: { ...sampleItem, status: 'done' },
    brief: sampleBrief,
    loading: false,
    loadError: '',
    checkedCriteria: [0],
    copied: false,
    updating: false,
    actionError: '',
    actionNotice: '',
    onToggleCriterion: () => {},
    onStatusChange: () => {},
    onCopy: () => {},
    onRetryLoad: () => {},
    onClose: () => {},
  }))
  assert.match(doneHtml, /backlog-pill--status-done">Готово<\/span>/)
  assert.match(doneHtml, /Выполнение подтверждено владельцем/)
  assert.doesNotMatch(doneHtml, />Перевести в работу<\/button>/)
  assert.doesNotMatch(doneHtml, />Критерии проверены — закрыть задачу<\/button>/)

  const conflictHtml = renderToStaticMarkup(createElement(AgentBriefModalContent, {
    item: sampleItem,
    brief: sampleBrief,
    loading: false,
    loadError: '',
    checkedCriteria: [0],
    copied: false,
    updating: false,
    actionError: AGENT_BRIEF_CONFLICT_MESSAGE,
    actionNotice: '',
    onToggleCriterion: () => {},
    onStatusChange: () => {},
    onCopy: () => {},
    onRetryLoad: () => {},
    onClose: () => {},
  }))
  assert.match(conflictHtml, /role="alert"/)
  assert.ok(conflictHtml.includes(AGENT_BRIEF_CONFLICT_MESSAGE))
})

test('validateResultUrl, safeExternalHttpUrl и formatBacklogCycleTime валидируют URL и форматируют медиану 0010', () => {
  assert.deepEqual(validateResultUrl('   '), { ok: true, value: null })
  assert.deepEqual(validateResultUrl('  https://github.com/org/repo/pull/42  '), {
    ok: true,
    value: 'https://github.com/org/repo/pull/42',
  })
  assert.equal(validateResultUrl('http://localhost:5173/demo').ok, true)
  assert.equal(validateResultUrl('javascript:alert(1)').ok, false)
  assert.equal(validateResultUrl('data:text/html,<script>alert(1)</script>').ok, false)
  assert.equal(validateResultUrl('file:///etc/passwd').ok, false)
  assert.equal(validateResultUrl('/relative/path').ok, false)
  assert.equal(validateResultUrl('https://example.com/with space').ok, false)
  assert.equal(validateResultUrl(`https://example.com/${'a'.repeat(500)}`).ok, false)

  assert.equal(safeExternalHttpUrl('javascript:alert(1)'), null)
  assert.equal(safeExternalHttpUrl('https://example.com/pr/1'), 'https://example.com/pr/1')

  assert.equal(formatBacklogCycleTime(null), 'Медиана выполнения: нет данных')
  assert.equal(formatBacklogCycleTime({ median_hours: null, sample_size: 0 }), 'Медиана выполнения: нет данных')
  assert.equal(formatBacklogCycleTime({ median_hours: 4, sample_size: 1 }), 'Медиана выполнения: 4 ч (1 задача)')
  assert.equal(formatBacklogCycleTime({ median_hours: 2.5, sample_size: 3 }), 'Медиана выполнения: 2,5 ч (3 задачи)')
  assert.equal(formatBacklogCycleTime({ median_hours: 12, sample_size: 5 }), 'Медиана выполнения: 12 ч (5 задач)')
  assert.equal(formatBacklogCycleTime({ median_hours: 0, sample_size: 1 }), 'Медиана выполнения: <1 мин (1 задача)')
  assert.equal(formatBacklogCycleTime({ median_hours: 0.0083, sample_size: 2 }), 'Медиана выполнения: <1 мин (2 задачи)')
  assert.equal(formatBacklogCycleTime({ median_hours: 0.0167, sample_size: 1 }), 'Медиана выполнения: 1 мин (1 задача)')
  assert.equal(formatBacklogCycleTime({ median_hours: 0.25, sample_size: 5 }), 'Медиана выполнения: 15 мин (5 задач)')
  assert.equal(formatBacklogCycleTime({ median_hours: 0.75, sample_size: 3 }), 'Медиана выполнения: 45 мин (3 задачи)')
  assert.equal(formatBacklogCycleTime({ median_hours: 0.995, sample_size: 1 }), 'Медиана выполнения: 1 ч (1 задача)')
})

test('Backlog и AgentBriefModalContent безопасно рендерят result_url, разделитель удаления и cycle_time', async () => {
  const safeItem = { ...sampleItem, result_url: 'https://github.com/org/repo/pull/7' }
  const unsafeItem = { ...sampleItem, id: 'item-2', title: 'Небезопасная ссылка', result_url: 'javascript:alert(1)' }

  const listHtml = renderToStaticMarkup(createElement(Backlog, {
    items: [safeItem, unsafeItem],
    cycleTime: { median_hours: 3.5, sample_size: 2 },
    members: [],
    onCreate: async () => safeItem,
    onUpdate: async () => safeItem,
    onDelete: async () => {},
    onReorder: async () => {},
    backlogVersion: 2,
  }))
  assert.match(listHtml, /class="backlog-cycle-time">Медиана выполнения: 3,5 ч \(2 задачи\)<\/p>/)
  assert.match(listHtml, /class="backlog-actions-danger-group"/)
  assert.match(listHtml, /<a[^>]*href="https:\/\/github\.com\/org\/repo\/pull\/7"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/)
  assert.doesNotMatch(listHtml, /javascript:alert/)

  const briefWithSafe = buildAgentBrief(safeItem, [])
  assert.match(briefWithSafe.brief_markdown, /https:\/\/github\.com\/org\/repo\/pull\/7/)
  const briefWithUnsafe = buildAgentBrief(unsafeItem, [])
  assert.doesNotMatch(briefWithUnsafe.brief_markdown, /javascript:alert/)

  const briefHtml = renderToStaticMarkup(createElement(AgentBriefModalContent, {
    item: safeItem,
    brief: briefWithSafe,
    loading: false,
    loadError: '',
    checkedCriteria: [0],
    copied: false,
    updating: false,
    actionError: '',
    actionNotice: '',
    resultUrl: safeItem.result_url,
    onResultUrlChange: () => {},
    onSaveResultUrl: () => {},
    onToggleCriterion: () => {},
    onStatusChange: () => {},
    onCopy: () => {},
    onRetryLoad: () => {},
    onClose: () => {},
  }))
  assert.match(briefHtml, /Ссылка на результат \(https:\/\/…\)/)
  assert.match(briefHtml, /Сохранить ссылку/)
  assert.match(briefHtml, /target="_blank" rel="noopener noreferrer"/)

  let patchedPayload = null
  await updateBacklogStatusFromBrief(
    safeItem,
    'done',
    async (_id, payload) => {
      patchedPayload = payload
      return { ...safeItem, status: 'done', version: 3 }
    },
    'https://github.com/org/repo/pull/8',
  )
  assert.deepEqual(patchedPayload, {
    status: 'done',
    expected_version: 2,
    result_url: 'https://github.com/org/repo/pull/8',
  })

  assert.equal(validateResultUrl('https:example.com').ok, false)
  assert.deepEqual(
    resolveBriefStatusResultUrl(false, 'https://old.example.com', 'https://colleague.example.com'),
    { ok: true, value: undefined },
  )
  assert.deepEqual(
    resolveBriefStatusResultUrl(true, 'https://mine.example.com', 'https://colleague.example.com'),
    { ok: true, value: 'https://mine.example.com' },
  )
})

