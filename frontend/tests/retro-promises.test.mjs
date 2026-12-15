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
  RETRO_PROMISE_CONFLICT_MESSAGE,
  collectPreviousRetroPromises,
  confirmRetroPromise,
} = await vite.ssrLoadModule('/src/api/teamReviews.ts')
const { ApiError } = await vite.ssrLoadModule('/src/api/client.ts')
const { TeamReviews } = await vite.ssrLoadModule('/src/workspace/TeamReviews.tsx')
const { ProjectExportView, buildExportData } = await vite.ssrLoadModule('/src/ProjectExport.tsx')

const MEMBERS = [
  {
    user_id: 'u1',
    name: 'Анна Петрова',
    email: 'anna@example.com',
    role: 'owner',
    joined_at: '2026-12-01T10:00:00Z',
  },
  {
    user_id: 'u2',
    name: 'Борис Соколов',
    email: 'boris@example.com',
    role: 'member',
    joined_at: '2026-12-02T10:00:00Z',
  },
]

function makeReview(overrides = {}) {
  return {
    id: 'rev-1',
    project_id: 'proj-1',
    sprint_id: 'sprint-1',
    kind: 'retro',
    review_date: '2026-12-10',
    author_user_id: 'u1',
    version: 1,
    summary: 'Итоги ретро',
    items: {
      completed: [],
      planned: [],
      blockers: [],
      demonstrated: [],
      feedback: [],
      improvements: [],
    },
    created_at: '2026-12-10T10:00:00Z',
    updated_at: '2026-12-10T10:00:00Z',
    ...overrides,
  }
}

test('collectPreviousRetroPromises отбирает только открытые прошлые Retro и закрытые в текущем Retro', () => {
  const dailyWithImp = makeReview({
    id: 'daily-1',
    kind: 'daily',
    review_date: '2026-12-11',
    items: {
      ...makeReview().items,
      improvements: [{ action: 'Из Daily не поднимается' }],
    },
  })
  const retroOld = makeReview({
    id: 'retro-1',
    review_date: '2026-12-05',
    created_at: '2026-12-05T10:00:00Z',
    items: {
      ...makeReview().items,
      improvements: [
        { action: 'Старое открытое обещание', owner_user_id: 'u2', due_date: '2026-12-12' },
        {
          action: 'Закрыто ранее в другом ретро',
          status: 'done',
          outcome_note: 'Сделано давно',
          verified_in_review_id: 'retro-other',
          verified_at: '2026-12-07',
        },
        {
          action: 'Проверено именно в Retro 2',
          status: 'done',
          outcome_note: 'Проверили на втором ретро',
          verified_in_review_id: 'retro-2',
          verified_at: '2026-12-14',
        },
      ],
    },
  })
  const retroRecent = makeReview({
    id: 'retro-1b',
    review_date: '2026-12-12',
    created_at: '2026-12-12T10:00:00Z',
    items: {
      ...makeReview().items,
      improvements: [
        { action: 'Свежее открытое обещание', status: 'open' },
      ],
    },
  })
  const retro2 = makeReview({
    id: 'retro-2',
    review_date: '2026-12-14',
    created_at: '2026-12-14T10:00:00Z',
  })
  const retroFuture = makeReview({
    id: 'retro-3',
    review_date: '2026-12-20',
    created_at: '2026-12-20T10:00:00Z',
    items: {
      ...makeReview().items,
      improvements: [{ action: 'Будущее обещание', status: 'open' }],
    },
  })

  const all = [retroFuture, retro2, retroRecent, dailyWithImp, retroOld]
  const forRetro2 = collectPreviousRetroPromises(all, retro2)

  assert.deepEqual(
    forRetro2.map(entry => `${entry.sourceReview.id}:${entry.improvementIndex}:${entry.item.action}`),
    [
      'retro-1b:0:Свежее открытое обещание',
      'retro-1:0:Старое открытое обещание',
      'retro-1:2:Проверено именно в Retro 2',
    ],
  )

  assert.deepEqual(collectPreviousRetroPromises(all, dailyWithImp), [])
  assert.deepEqual(
    collectPreviousRetroPromises(all, retroOld).map(entry => entry.item.action),
    [],
  )
})

test('confirmRetroPromise требует непустое наблюдение, обновляет sourceReview и обрабатывает 409', async () => {
  const sourceRetro = makeReview({
    id: 'retro-1',
    version: 3,
    items: {
      ...makeReview().items,
      improvements: [
        {
          action: 'Добавлять критерий приёмки в агентные задачи',
          owner_user_id: 'u2',
          due_date: '2026-12-15',
          status: 'open',
        },
        {
          action: 'Второе обещание остаётся открытым',
          status: 'open',
        },
      ],
    },
  })

  let saveCalled = 0
  const emptyRes = await confirmRetroPromise({
    sourceReview: sourceRetro,
    improvementIndex: 0,
    currentReviewId: 'retro-2',
    outcomeNote: '   ',
    verifiedAt: '2026-12-14',
    saveReview: async next => {
      saveCalled += 1
      return next
    },
  })
  assert.equal(emptyRes.ok, false)
  assert.equal(emptyRes.conflict, false)
  assert.match(emptyRes.message, /наблюдение об эффекте/i)
  assert.equal(saveCalled, 0)

  let captured = null
  const okRes = await confirmRetroPromise({
    sourceReview: sourceRetro,
    improvementIndex: 0,
    currentReviewId: 'retro-2',
    outcomeNote: '  в 4 из 5 агентных задач был критерий приёмки  ',
    verifiedAt: '2026-12-14',
    saveReview: async (next, optimistic) => {
      assert.equal(optimistic, false)
      captured = next
      return { ...next, version: 4 }
    },
  })
  assert.equal(okRes.ok, true)
  assert.equal(okRes.review?.version, 4)
  assert.deepEqual(captured?.items.improvements[0], {
    action: 'Добавлять критерий приёмки в агентные задачи',
    owner_user_id: 'u2',
    due_date: '2026-12-15',
    status: 'done',
    outcome_note: 'в 4 из 5 агентных задач был критерий приёмки',
    verified_in_review_id: 'retro-2',
    verified_at: '2026-12-14',
  })
  assert.equal(captured?.items.improvements[1].status, 'open')

  const conflictRes = await confirmRetroPromise({
    sourceReview: sourceRetro,
    improvementIndex: 0,
    currentReviewId: 'retro-2',
    outcomeNote: 'Проверено',
    verifiedAt: '2026-12-14',
    saveReview: async () => {
      throw new ApiError(409, 'REVIEW_VERSION_CONFLICT', 'Версия устарела')
    },
  })
  assert.equal(conflictRes.ok, false)
  assert.equal(conflictRes.conflict, true)
  assert.equal(conflictRes.message, RETRO_PROMISE_CONFLICT_MESSAGE)
})

test('TeamReviews SSR отображает открытые и проверенные обещания прошлых ретроспектив', () => {
  const retro1Open = makeReview({
    id: 'retro-1',
    review_date: '2026-12-10',
    items: {
      ...makeReview().items,
      improvements: [
        {
          action: 'Фиксировать критерии приёмки в задачах для агента',
          owner_user_id: 'u2',
          due_date: '2026-12-15',
          status: 'open',
        },
      ],
    },
  })
  const retro2 = makeReview({
    id: 'retro-2',
    review_date: '2026-12-14',
    summary: 'Второе ретро',
  })

  const openHtml = renderToStaticMarkup(
    createElement(TeamReviews, {
      reviews: [retro2, retro1Open],
      sprints: [{ id: 'sprint-1', title: 'Спринт 1' }],
      activeSprintId: 'sprint-1',
      members: MEMBERS,
      onChange: async next => next,
    }),
  )
  assert.match(openHtml, /Обещания прошлых ретроспектив \(1\)/)
  assert.match(openHtml, /Retro от 10\.12\.2026 · Спринт 1/)
  assert.match(openHtml, /Фиксировать критерии приёмки в задачах для агента/)
  assert.match(openHtml, /Ответственный: Борис Соколов/)
  assert.match(openHtml, /Срок: 15\.12\.2026/)
  assert.match(openHtml, /Например: в 4 из 5 агентных задач был критерий приёмки/)
  assert.match(openHtml, /aria-describedby="retro-promise-note-retro-2-retro-1-0-hint"/)
  assert.doesNotMatch(openHtml, /team-reviews-promises-box--done/)
  assert.match(openHtml, /<button[^>]*disabled=""[^>]*>Подтвердить выполнение<\/button>/)

  const impIdx = openHtml.indexOf('Улучшения и договорённости')
  const toggleIdx = openHtml.indexOf('Показать все секции встречи')
  assert.ok(impIdx >= 0 && toggleIdx > impIdx, 'Для Retro блок «Улучшения и договорённости» должен идти выше переключателя секций')

  const retro1Verified = makeReview({
    ...retro1Open,
    version: 2,
    items: {
      ...retro1Open.items,
      improvements: [
        {
          action: 'Фиксировать критерии приёмки в задачах для агента',
          owner_user_id: 'u2',
          due_date: '2026-12-15',
          status: 'done',
          outcome_note: 'в 4 из 5 агентных задач был критерий приёмки',
          verified_in_review_id: 'retro-2',
          verified_at: '2026-12-14',
        },
      ],
    },
  })

  const verifiedInRetro2Html = renderToStaticMarkup(
    createElement(TeamReviews, {
      reviews: [retro2, retro1Verified],
      sprints: [],
      activeSprintId: null,
      members: MEMBERS,
      onChange: async next => next,
    }),
  )
  assert.match(verifiedInRetro2Html, /team-reviews-promises-box--done/)
  assert.match(verifiedInRetro2Html, /Проверено в этом ретро: 1/)
  assert.match(verifiedInRetro2Html, />Выполнено</)
  assert.match(verifiedInRetro2Html, /в 4 из 5 агентных задач был критерий приёмки/)
  assert.match(verifiedInRetro2Html, /Проверено 14\.12\.2026/)

  const retro1VerifiedEmptyMeta = makeReview({
    ...retro1Open,
    version: 2,
    items: {
      ...retro1Open.items,
      improvements: [
        {
          action: 'Фиксировать критерии приёмки в задачах для агента',
          status: 'done',
          outcome_note: null,
          verified_in_review_id: 'retro-2',
          verified_at: null,
        },
      ],
    },
  })
  const verifiedEmptyMetaHtml = renderToStaticMarkup(
    createElement(TeamReviews, {
      reviews: [retro2, retro1VerifiedEmptyMeta],
      sprints: [],
      activeSprintId: null,
      members: MEMBERS,
      onChange: async next => next,
    }),
  )
  assert.doesNotMatch(verifiedEmptyMetaHtml, /team-reviews-promise-outcome/)

  const ownListHtml = renderToStaticMarkup(
    createElement(TeamReviews, {
      reviews: [retro1Verified],
      sprints: [],
      activeSprintId: null,
      members: MEMBERS,
      onChange: async next => next,
    }),
  )
  assert.match(ownListHtml, /team-reviews-imp-badge--done">Выполнено</)
  assert.match(ownListHtml, /Наблюдение об эффекте: в 4 из 5 агентных задач был критерий приёмки/)
})

test('ProjectExportView скрывает verified_in_review_id и показывает Наблюдение об эффекте и статус', () => {
  const exportData = buildExportData({
    artifacts: [],
    materials: [],
    backlog: { backlog_version: 1, items: [] },
    sprints: [],
    reviews: [
      makeReview({
        id: 'retro-1',
        review_date: '2026-12-14',
        items: {
          ...makeReview().items,
          improvements: [
            {
              action: 'Добавить чек-лист приёмки',
              owner_user_id: 'u1',
              due_date: '2026-12-15',
              status: 'done',
              outcome_note: 'в 4 из 5 агентных задач был критерий приёмки',
              verified_in_review_id: 'secret-retro-2-uuid',
              verified_at: '2026-12-14',
            },
            {
              action: 'Открытое улучшение',
              status: 'open',
            },
          ],
        },
      }),
    ],
  })

  const html = renderToStaticMarkup(
    createElement(ProjectExportView, {
      project: { id: 'proj-1', title: 'Тест экспорта', description: '' },
      exportData,
    }),
  )
  assert.ok(!html.includes('secret-retro-2-uuid'), 'UUID verified_in_review_id не должен попадать в экспорт')
  assert.ok(html.includes('Наблюдение об эффекте'))
  assert.ok(html.includes('в 4 из 5 агентных задач был критерий приёмки'))
  assert.ok(html.includes('Дата проверки'))
  assert.ok(html.includes('Открыто'))
})
