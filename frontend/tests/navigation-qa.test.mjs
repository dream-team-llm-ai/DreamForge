import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const vite = await createServer({ root, configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false } })
after(() => vite.close())
const { default: Search, SearchResult } = await vite.ssrLoadModule('/src/Search.tsx')
const { Field } = await vite.ssrLoadModule('/src/ui.tsx')

const hit = { id: 'one', title: 'M01', project_id: 'p 1', project_title: 'Проект', onboarding_completed: true }

test('Результаты ведут к материалу, анализу и задаче после настройки', () => {
  const cases = [
    [{ ...hit, kind: 'material' }, '/projects/p%201?tool=research&amp;item=one&amp;section=materials'],
    [{ ...hit, kind: 'artifact', title: 'research_analysis' }, '/projects/p%201?tool=research&amp;section=analysis'],
    [{ ...hit, kind: 'task' }, '/projects/p%201?tool=backlog&amp;item=one'],
  ]
  for (const [result, path] of cases) {
    const markup = renderToStaticMarkup(createElement(SearchResult, { hit: result }))
    assert.ok(markup.includes(`href="${path}"`), markup)
    assert.ok(!markup.includes('Продолжить настройку проекта'))
  }
})

test('Недоступный результат явно предлагает закончить настройку', () => {
  for (const kind of ['material', 'artifact', 'task']) {
    const markup = renderToStaticMarkup(createElement(SearchResult, { hit: { ...hit, kind, onboarding_completed: false } }))
    assert.match(markup, /завершите настройку проекта/)
    assert.match(markup, /href="\/projects\/p%201\/onboarding">Продолжить настройку проекта/)
    assert.ok(!markup.includes('>M01</a>'))
  }
})

test('Подсказка поля сохраняется при наличии ошибки', () => {
  const markup = renderToStaticMarkup(createElement(Field, { id: 'invite', label: 'Код', 'aria-describedby': 'invite-help', error: 'Ошибка' }))
  assert.match(markup, /aria-describedby="invite-help invite-error"/)
})

test('Возврат к адресу поиска восстанавливает запрос', () => {
  const previousWindow = globalThis.window
  globalThis.window = { history: { state: { dreamforgeSearchQuery: 'напоминание' } } }
  try {
    const markup = renderToStaticMarkup(createElement(Search))
    assert.match(markup, /value="напоминание"/)
    assert.match(markup, /Ищем/)
  } finally {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  }
})
