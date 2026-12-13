import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const vite = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false } })
after(() => vite.close())

test('Правовые страницы показывают базовую редакцию для хакатонного пилота и ссылку к регистрации', async () => {
  const { LegalPage } = await vite.ssrLoadModule('/src/Legal.tsx')
  const html = renderToStaticMarkup(createElement(LegalPage, { document: 'consent' }))
  assert.match(html, /Базовая редакция для учебного хакатонного пилота/)
  assert.match(html, /Редакция pilot-2026-12/)
  assert.match(html, /href="\/register"[^>]*>К регистрации/)
  assert.match(html, /href="\/consent"[^>]*>Согласие/)
})

test('Восстановление пароля показывает помощь и правовые ссылки', async () => {
  const { PasswordReset } = await vite.ssrLoadModule('/src/PasswordReset.tsx')
  const html = renderToStaticMarkup(createElement(PasswordReset, { initialEmail: '', onBack: () => {} }))
  assert.match(html, /Введите подтверждённый адрес почты/)
  assert.match(html, /href="\/faq"[^>]*>Помощь с доступом/)
  assert.match(html, /Вернуться ко входу/)
  assert.match(html, /aria-label="Правовые документы"/)
})
