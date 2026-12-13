import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const srcDir = join(root, 'src')
const vite = await createServer({
  root,
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false },
})
after(() => vite.close())

function collectFiles(dir, ext) {
  const result = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) result.push(...collectFiles(full, ext))
    else if (entry.endsWith(ext)) result.push(full)
  }
  return result
}

const collectCssFiles = dir => collectFiles(dir, '.css')

test('shouldCollapseSplitPanels переключает в узкий split только при < MIN_SPLIT_PANE_PX и сохраняет фокус', async () => {
  const { MIN_SPLIT_PANE_PX, shouldCollapseSplitPanels } = await vite.ssrLoadModule('/src/workspace/Workspace.tsx')
  assert.equal(MIN_SPLIT_PANE_PX, 340)
  assert.equal(shouldCollapseSplitPanels(0, 50), false)
  assert.equal(shouldCollapseSplitPanels(1156, 28), true)
  assert.equal(shouldCollapseSplitPanels(814, 40), true)
  assert.equal(shouldCollapseSplitPanels(640, 50), true)
  assert.equal(shouldCollapseSplitPanels(1156, 33), false)
  assert.equal(shouldCollapseSplitPanels(814, 50), false)

  const source = readFileSync(join(srcDir, 'workspace/Workspace.tsx'), 'utf8')
  assert.match(source, /dividerRef = useRef<HTMLDivElement>\(null\)/)
  assert.match(source, /pendingNarrowFocus = useRef<'collapse' \| 'expand' \| null>\(null\)/)
  assert.match(source, /hiddenSlot\?\.contains\(activeEl\)/)
  assert.match(source, /panelWidth >= MIN_SPLIT_PANE_PX \* 2 \+ 8/)
  assert.match(source, /dividerRef\.current\.focus\(\)/)
  assert.match(source, /narrowActiveButton\.current\?\.focus\(\)/)
})

test('CSS соблюдает 60fps composite-only анимации, top-layer allow-discrete и чистый prefers-reduced-motion', () => {
  const cssFiles = collectCssFiles(srcDir)
  assert.ok(cssFiles.length >= 20)

  const forbiddenTransitionProps = new Set([
    'all',
    'width',
    'height',
    'top',
    'left',
    'right',
    'bottom',
    'margin',
    'padding',
    'box-shadow',
    'max-height',
    'flex',
  ])

  for (const file of cssFiles) {
    const rel = relative(root, file).replaceAll('\\', '/')
    const text = readFileSync(file, 'utf8')

    assert.ok(!/transition\s*:\s*all\b/i.test(text), `${rel}: transition: all is forbidden`)
    assert.ok(!/:hover[^{]*\{[^}]*transform\s*:/i.test(text), `${rel}: hover transform is forbidden`)
    assert.ok(!/0\.01ms/.test(text), `${rel}: replace 0.01ms reduced-motion hack with none`)
    assert.ok(!/transition\s*:[^;]*allow-discrete/i.test(text), `${rel}: keep allow-discrete outside transition shorthand`)

    for (const match of text.matchAll(/transition-property\s*:\s*([^;{}]+);/g)) {
      for (const prop of match[1].split(',').map(s => s.trim().toLowerCase())) {
        assert.ok(!forbiddenTransitionProps.has(prop), `${rel}: forbidden transition-property ${prop}`)
      }
    }
    for (const match of text.matchAll(/transition\s*:\s*([^;{}]+);/g)) {
      const value = match[1].trim().toLowerCase()
      if (value === 'none') continue
      for (const segment of value.split(',')) {
        const prop = segment.trim().split(/\s+/)[0]
        assert.ok(!forbiddenTransitionProps.has(prop), `${rel}: forbidden transition shorthand property ${prop}`)
      }
    }
  }

  const stylesCss = readFileSync(join(srcDir, 'styles.css'), 'utf8')
  for (const token of ['--ease-out', '--ease-in-out', '--ease-drawer', '--dur-press', '--dur-fast', '--dur-ui', '--dur-modal']) {
    assert.ok(stylesCss.includes(token), `Missing timing token ${token} in styles.css`)
  }
  assert.match(stylesCss, /@media \(prefers-reduced-motion: reduce\)[\s\S]*::backdrop[\s\S]*animation:\s*none !important;[\s\S]*transition:\s*none !important;/)
  assert.match(stylesCss, /\.cookie-notice[\s\S]*@starting-style\s*\{[\s\S]*\.cookie-notice/)

  for (const dialogFile of ['workspace/backlog.css', 'workspace/historyDialog.css', 'workspace/teamMembers.css', 'accountMenu.css']) {
    const content = readFileSync(join(srcDir, dialogFile), 'utf8')
    assert.match(content, /transition-behavior:\s*allow-discrete;/, dialogFile)
    assert.match(content, /@starting-style/, dialogFile)
    assert.match(content, /@media \(prefers-reduced-motion: reduce\)[\s\S]*::backdrop/, `${dialogFile}: ::backdrop in reduced-motion`)
  }

  const backlogCss = readFileSync(join(srcDir, 'workspace/backlog.css'), 'utf8')
  assert.match(backlogCss, /\.backlog-action-menu \.backlog-actions[\s\S]*transform-origin:\s*top right;/)
  assert.match(backlogCss, /@starting-style\s*\{\s*\.backlog-action-menu\[open\] \.backlog-actions/)
})

test('WCAG AA контраст и отсутствие устаревших бледных hex-токенов', () => {
  const cssFiles = collectCssFiles(srcDir)
  for (const file of cssFiles) {
    const rel = relative(root, file).replaceAll('\\', '/')
    const text = readFileSync(file, 'utf8')
    for (const badHex of ['#9ca3af', '#8798b0', '#78869c', '#b45309']) {
      assert.ok(!text.toLowerCase().includes(badHex), `${rel}: stale low-contrast color ${badHex}`)
    }
    const hex94Matches = text.match(/#94a3b8/gi) ?? []
    if (hex94Matches.length > 0) {
      assert.equal(rel, 'src/styles.css', `${rel}: #94a3b8 only allowed for --on-dark-muted in styles.css`)
    }
  }
})

test('Доступность таблиц, изображений, форм дат и пропуск вкладок Sprints/TeamReviews без вложенных label', async () => {
  const { AdminPanelView } = await vite.ssrLoadModule('/src/Admin.tsx')
  const adminHtml = renderToStaticMarkup(createElement(AdminPanelView, {
    accounts: [{
      id: 'u1',
      name: 'Студент',
      email: 'student@urfu.ru',
      is_admin: false,
      banned_until: null,
      ban_reason: null,
      turns: 2,
      model_requests: 2,
      prompt_tokens: 100,
      completion_tokens: 50,
      measured_turns: 2,
    }],
  }))
  assert.match(adminHtml, /<div class="admin-table-wrap" tabindex="0" role="region" aria-label="Таблица аккаунтов">/i)
  assert.equal((adminHtml.match(/<th scope="col">/g) ?? []).length, 5)

  const { ProjectExportView } = await vite.ssrLoadModule('/src/ProjectExport.tsx')
  const exportHtml = renderToStaticMarkup(createElement(ProjectExportView, {
    project: { id: 'p1', title: 'Демо', description: '' },
    exportData: { sections: [], backlog: [['Задача 1', 'К выполнению', 'Готово']] },
  }))
  assert.equal((exportHtml.match(/<th scope="col">/g) ?? []).length, 3)

  const { AppHeader, BackLink } = await vite.ssrLoadModule('/src/ui.tsx')
  const headerHtml = renderToStaticMarkup(createElement(AppHeader, { surface: 'page' }))
  assert.match(headerHtml, /<img[^>]*width="23"[^>]*height="20"/)
  const backHtml = renderToStaticMarkup(createElement(BackLink, { href: '/projects', label: 'К проектам' }))
  assert.match(backHtml, /<img[^>]*width="11"[^>]*height="12"/)

  const sprintsSource = readFileSync(join(srcDir, 'workspace/Sprints.tsx'), 'utf8')
  assert.match(sprintsSource, /htmlFor=\{`sprint-start-\$\{currentSprint\.id\}`\}/)
  assert.match(sprintsSource, /aria-label="Начало спринта"/)
  assert.match(sprintsSource, /aria-label="Окончание спринта"/)
  assert.match(sprintsSource, /tabIndex=\{0\}\s+role="region"\s+aria-label="Задачи спринта"/)

  const reviewsSource = readFileSync(join(srcDir, 'workspace/TeamReviews.tsx'), 'utf8')
  assert.match(reviewsSource, /htmlFor=\{`review-date-\$\{currentReview\.id\}`\}/)
  assert.match(reviewsSource, /aria-label="Дата встречи"/)

  const tsxFiles = collectFiles(srcDir, '.tsx')
  for (const file of tsxFiles) {
    const rel = relative(root, file).replaceAll('\\', '/')
    if (rel === 'src/workspace/RussianDateInput.tsx') continue
    const source = readFileSync(file, 'utf8')
    assert.ok(!/<input\b[^>]*\btype="date"/s.test(source), `${rel}: native <input type="date"> forbidden outside RussianDateInput.tsx`)
  }

  const { ResearchMaterialsView } = await vite.ssrLoadModule('/src/workspace/ResearchMaterials.tsx')
  const draft = {
    id: 'm1',
    title: 'Интервью',
    kind: 'interview',
    status: 'conducted',
    conducted_at: '2026-12-10',
    plan_action_ref: '',
    content: 'Текст',
  }
  const materialsHtml = renderToStaticMarkup(createElement(ResearchMaterialsView, {
    materials: [],
    editor: { draft, initial: draft, saving: false },
    setEditor: () => {},
    onSave: async () => undefined,
  }))
  assert.match(materialsHtml, /<label for="material-conducted-at">Дата проведения<\/label>/i)
  assert.match(materialsHtml, /id="material-conducted-at"/)
  assert.match(materialsHtml, /placeholder="дд\.мм\.гггг"/)
  assert.match(materialsHtml, /value="10\.12\.2026"/)
  assert.match(materialsHtml, /aria-label="Открыть календарь: Дата проведения"/)
  assert.match(materialsHtml, /<button[^>]*aria-label="Открыть календарь: Дата проведения"[^>]*><svg[^>]*aria-hidden="true"/)
})
