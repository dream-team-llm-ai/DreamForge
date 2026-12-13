import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const vite = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false } })
after(() => vite.close())

test('Дата отображается и читается однозначно, включая високосный день', async () => {
  const { displayDate, parseDate } = await vite.ssrLoadModule('/src/workspace/RussianDateInput.tsx')
  assert.equal(displayDate('2026-03-04'), '04.03.2026')
  assert.equal(parseDate('04.03.2026'), '2026-03-04')
  assert.equal(parseDate('29.02.2024'), '2024-02-29')
  assert.equal(parseDate('29.02.2026'), null)
  assert.equal(parseDate('31.04.2026'), null)
  assert.equal(parseDate('04/03/2026'), null)
})
