import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const vite = await createServer({ root, configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false } })
after(() => vite.close())

test('Дата отображается и читается однозначно, включая високосный день и пробелы', async () => {
  const { displayDate, parseDate } = await vite.ssrLoadModule('/src/workspace/RussianDateInput.tsx')
  assert.equal(displayDate('2026-03-04'), '04.03.2026')
  assert.equal(displayDate(''), '')
  assert.equal(parseDate('04.03.2026'), '2026-03-04')
  assert.equal(parseDate(' 04.03.2026 '), '2026-03-04')
  assert.equal(parseDate('29.02.2024'), '2024-02-29')
  assert.equal(parseDate('29.02.2026'), null)
  assert.equal(parseDate('31.04.2026'), null)
  assert.equal(parseDate('04/03/2026'), null)
  assert.equal(parseDate(''), null)
})

test('RussianDateInput рендерит доступный ДД.ММ.ГГГГ инпут, SVG-календарь и поддерживает Escape/описание ошибки', async () => {
  const { RussianDateInput } = await vite.ssrLoadModule('/src/workspace/RussianDateInput.tsx')
  const html = renderToStaticMarkup(createElement(RussianDateInput, {
    id: 'sprint-start-1',
    'aria-label': 'Начало спринта',
    value: '2026-12-15',
    onChange: () => {},
  }))
  assert.match(html, /type="text"/)
  assert.match(html, /inputMode="text"/)
  assert.match(html, /placeholder="дд\.мм\.гггг"/)
  assert.match(html, /autoComplete="off"|autocomplete="off"/)
  assert.match(html, /id="sprint-start-1"/)
  assert.match(html, /value="15\.12\.2026"/)
  assert.match(html, /aria-label="Открыть календарь: Начало спринта"/)
  assert.match(html, /<svg[^>]*aria-hidden="true"/)
  assert.ok(!html.includes('📅'))

  const source = readFileSync(join(root, 'src/workspace/RussianDateInput.tsx'), 'utf8')
  assert.match(source, /event\.key !== 'Escape'/)
  assert.match(source, /aria-describedby=\{invalid \? errorId : undefined\}/)
  assert.ok(!/input\.focus\(\)/.test(source), 'Calendar trigger must not focus aria-hidden date input')
})

test('todayLocalIso и createTeamReviewDraft используют локальную дату при переходе полуночи UTC+05', async () => {
  const transformed = await vite.transformRequest('/src/api/date.ts')
  assert.ok(transformed?.code, 'date.ts module should exist')
  const moduleUrl = `data:text/javascript;base64,${Buffer.from(transformed.code, 'utf8').toString('base64')}`
  const localMidnightCheck = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { todayLocalIso } from ${JSON.stringify(moduleUrl)};`
      + `const d = new Date('2026-12-14T01:00:00+05:00');`
      + `if (d.toISOString().slice(0, 10) !== '2026-12-13') throw new Error('Expected UTC 2026-12-13');`
      + `if (todayLocalIso(d) !== '2026-12-14') throw new Error('Got ' + todayLocalIso(d));`,
    ],
    { env: { ...process.env, TZ: 'Asia/Yekaterinburg' }, encoding: 'utf8' },
  )
  assert.equal(localMidnightCheck, '')

  const { createTeamReviewDraft } = await vite.ssrLoadModule('/src/api/teamReviews.ts')
  const draft = createTeamReviewDraft('daily', null, new Date(2026, 11, 14, 1, 0, 0))
  assert.equal(draft.review_date, '2026-12-14')

  const { TeamReviews } = await vite.ssrLoadModule('/src/workspace/TeamReviews.tsx')
  const html = renderToStaticMarkup(createElement(TeamReviews, {
    reviews: [draft],
    sprints: [],
    activeSprintId: null,
    members: [],
    onChange: async next => next,
  }))
  assert.match(html, /локальная дата браузера/)
})
