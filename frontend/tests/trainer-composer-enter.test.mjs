import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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

const trainerMod = await vite.ssrLoadModule('/src/workspace/Trainer.tsx')
const { Trainer, isSingleInsertedLineBreak, shouldSubmitTrainerComposerKey } = trainerMod

function baseKeyEvent(overrides = {}) {
  return {
    key: 'Enter',
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    repeat: false,
    isComposing: false,
    keyCode: 13,
    nativeEvent: { isComposing: false, keyCode: 13 },
    ...overrides,
  }
}

test('shouldSubmitTrainerComposerKey отправляет только по голому Enter вне IME и repeat', () => {
  assert.equal(shouldSubmitTrainerComposerKey(baseKeyEvent()), true)

  assert.equal(shouldSubmitTrainerComposerKey(baseKeyEvent({ shiftKey: true })), false)
  assert.equal(shouldSubmitTrainerComposerKey(baseKeyEvent({ ctrlKey: true })), false)
  assert.equal(shouldSubmitTrainerComposerKey(baseKeyEvent({ metaKey: true })), false)
  assert.equal(shouldSubmitTrainerComposerKey(baseKeyEvent({ altKey: true })), false)
  assert.equal(shouldSubmitTrainerComposerKey(baseKeyEvent({ repeat: true })), false)

  assert.equal(shouldSubmitTrainerComposerKey(baseKeyEvent({ isComposing: true })), false)
  assert.equal(shouldSubmitTrainerComposerKey(baseKeyEvent({ nativeEvent: { isComposing: true } })), false)
  assert.equal(shouldSubmitTrainerComposerKey(baseKeyEvent({ keyCode: 229 })), false)
  assert.equal(shouldSubmitTrainerComposerKey(baseKeyEvent({ nativeEvent: { keyCode: 229 } })), false)

  assert.equal(shouldSubmitTrainerComposerKey(baseKeyEvent({ key: 'a' })), false)
  assert.equal(shouldSubmitTrainerComposerKey(baseKeyEvent({ key: 'Escape' })), false)
})

test('Trainer рендерит enterKeyHint="send" и подсказку Enter на кнопке отправки', () => {
  const html = renderToStaticMarkup(
    createElement(Trainer, {
      draft: 'Привет',
      materials: [],
      materialIds: [],
      draftErrors: {},
      draftOperations: new Map(),
      busy: false,
      mode: 'general',
      onDraft: () => {},
      onMaterialIds: () => {},
      onSend: () => {},
      onApplyDraft: async () => {},
      onDismissDraft: async () => {},
      onManualFinding: () => {},
    }),
  )

  assert.match(html, /<textarea[^>]*class="trainer-input"[^>]*enterKeyHint="send"/i)
  const submitMatch = /<button[^>]*type="submit"[^>]*>/.exec(html)
  assert.ok(submitMatch, 'Кнопка отправки type="submit" должна рендериться')
  assert.match(submitMatch[0], /aria-keyshortcuts="Enter"/)
  assert.match(submitMatch[0], /title="Отправить сообщение \(Enter\)"/)
})

test('handleComposerKeyDown предотвращает вставку перевода строки по Enter даже при busy или невалидном тексте', () => {
  const source = readFileSync(new URL('../src/workspace/Trainer.tsx', import.meta.url), 'utf8')
  const match = /function handleComposerKeyDown[\s\S]*?\n  \}/.exec(source)
  assert.ok(match, 'handleComposerKeyDown должен существовать в Trainer.tsx')
  const body = match[0]
  const preventIdx = body.indexOf('event.preventDefault()')
  const canSendIdx = body.indexOf('if (canSend)')
  assert.ok(preventIdx !== -1, 'event.preventDefault() должен вызываться')
  assert.ok(canSendIdx !== -1, 'if (canSend) должен проверяться')
  assert.ok(preventIdx < canSendIdx, 'event.preventDefault() должен вызываться до проверки canSend')
})

test('isSingleInsertedLineBreak определяет одиночный перенос строки в конце, середине и начале', () => {
  assert.equal(isSingleInsertedLineBreak('Проверка Enter', 'Проверка Enter\n'), true)
  assert.equal(isSingleInsertedLineBreak('ПерваяВторая', 'Первая\nВторая'), true)
  assert.equal(isSingleInsertedLineBreak('Текст', '\nТекст'), true)

  assert.equal(isSingleInsertedLineBreak('Текст', 'Текст!'), false)
  assert.equal(isSingleInsertedLineBreak('Текст', 'Текст\n\n'), false)
  assert.equal(isSingleInsertedLineBreak('Текст\n', 'Текст'), false)
  assert.equal(isSingleInsertedLineBreak('Текст', 'Текст'), false)
})

test('Trainer и useWorkspaceTrainer защищают от лишнего переноса и очищают draft по trim', () => {
  const trainerSource = readFileSync(new URL('../src/workspace/Trainer.tsx', import.meta.url), 'utf8')
  assert.match(trainerSource, /onBeforeInput=\{handleComposerBeforeInput\}/)
  assert.match(trainerSource, /isSingleInsertedLineBreak\(draft,\s*nextValue\)/)

  const hookSource = readFileSync(
    new URL('../src/workspace/hooks/useWorkspaceTrainer.ts', import.meta.url),
    'utf8',
  )
  assert.match(hookSource, /previous\s*===\s*text\s*\|\|\s*previous\.trim\(\)\s*===\s*content/)
})
