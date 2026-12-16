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
    exportData: { sections: [], backlog: [['Задача 1', 'К выполнению', 'Готово', 'https://example.com/pr/1']] },
  }))
  assert.equal((exportHtml.match(/<th scope="col">/g) ?? []).length, 4)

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

test('keyframes используют только composite-only свойства, поповеры задают transform-origin, а reduced-motion покрывает модули', () => {
  const forbiddenKeyframeProps = new Set([
    'width',
    'height',
    'top',
    'left',
    'right',
    'bottom',
    'margin',
    'margin-top',
    'margin-bottom',
    'margin-left',
    'margin-right',
    'padding',
    'padding-top',
    'padding-bottom',
    'padding-left',
    'padding-right',
    'max-height',
    'box-shadow',
    'flex',
  ])

  for (const file of collectCssFiles(srcDir)) {
    const rel = relative(root, file).replaceAll('\\', '/')
    const text = readFileSync(file, 'utf8')
    let index = 0
    while (index < text.length) {
      const start = text.indexOf('@keyframes', index)
      if (start === -1) break
      const braceStart = text.indexOf('{', start)
      if (braceStart === -1) break
      let depth = 0
      let end = braceStart
      for (; end < text.length; end += 1) {
        if (text[end] === '{') depth += 1
        else if (text[end] === '}') {
          depth -= 1
          if (depth === 0) break
        }
      }
      const block = text.slice(braceStart + 1, end)
      for (const propMatch of block.matchAll(/(?:^|[;{\s])([a-z-]+)\s*:/gi)) {
        const prop = propMatch[1].toLowerCase()
        assert.ok(!forbiddenKeyframeProps.has(prop), `${rel}: forbidden layout property "${prop}" in @keyframes`)
      }
      index = end + 1
    }
  }

  const workspaceCss = readFileSync(join(srcDir, 'workspace/workspace.css'), 'utf8')
  assert.match(workspaceCss, /\.workspace-menu\s*\{[\s\S]*transform-origin:\s*top left;/)
  assert.match(workspaceCss, /\.workspace-tabs-menu\s*\{[^}]*transform-origin:\s*top right;/)
  assert.match(workspaceCss, /\.trainer-thinking::before\s*\{[\s\S]*animation:\s*df-pulse/)
  assert.match(workspaceCss, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.trainer-thinking,\s*\.trainer-thinking::before\s*\{\s*animation:\s*none;/)

  const searchCss = readFileSync(join(srcDir, 'workspace/workspaceSearch.css'), 'utf8')
  assert.match(searchCss, /\.workspace-search-popover\s*\{[\s\S]*transform-origin:\s*top right;/)
  assert.match(searchCss, /@media \(pointer: coarse\)[\s\S]*\.workspace-search-clear[\s\S]*min-height:\s*44px;/)
  assert.match(searchCss, /@media \(pointer: coarse\)[\s\S]*\.workspace-search-mobile-close[\s\S]*min-height:\s*44px;/)

  const trainerCss = readFileSync(join(srcDir, 'workspace/trainer.css'), 'utf8')
  assert.ok(
    trainerCss.indexOf('.trainer-overview-btn {') < trainerCss.lastIndexOf('@media (pointer: coarse)'),
    'trainer.css: @media (pointer: coarse) must come after .trainer-style-option and .trainer-overview-btn base rules',
  )

  const accountCss = readFileSync(join(srcDir, 'accountMenu.css'), 'utf8')
  assert.match(accountCss, /\.account-menu-popover\s*\{[\s\S]*transform-origin:\s*top right;/)

  for (const cssFile of ['styles.css', 'workspace/canvas.css', 'workspace/trainer.css', 'workspace/sprints.css', 'workspace/teamReviews.css']) {
    const content = readFileSync(join(srcDir, cssFile), 'utf8')
    assert.match(content, /@media \(prefers-reduced-motion: reduce\)/, `${cssFile}: missing prefers-reduced-motion`)
  }
})

test('Canvas подсвечивает только изменившиеся внешним обновлением блоки без CLS и отключается при reduced-motion', async () => {
  const { createEmptyCanvas } = await vite.ssrLoadModule('/src/api/artifacts.ts')
  const { diffCanvasUpdatedBlocks } = await vite.ssrLoadModule('/src/workspace/Canvas.tsx')

  const base = createEmptyCanvas()
  assert.deepEqual(diffCanvasUpdatedBlocks(base, { ...base }), [])

  const next = {
    ...base,
    problem: [{ id: 'p1', text: 'Срыв сроков на интервью' }],
    uvp: [{ id: 'u1', text: 'Единое пространство PDLC' }],
  }
  assert.deepEqual(diffCanvasUpdatedBlocks(base, next), ['problem', 'uvp'])

  const edited = {
    ...next,
    problem: [{ id: 'p1', text: 'Срыв сроков и потеря контекста' }],
  }
  assert.deepEqual(diffCanvasUpdatedBlocks(next, edited), ['problem'])

  const canvasCss = readFileSync(join(srcDir, 'workspace/canvas.css'), 'utf8')
  assert.match(canvasCss, /\.canvas-block--updated::after\s*\{[\s\S]*pointer-events:\s*none;[\s\S]*animation:\s*canvas-block-updated/)
  assert.match(canvasCss, /@keyframes canvas-block-updated\s*\{[\s\S]*opacity:\s*1;[\s\S]*opacity:\s*0;[\s\S]*\}/)
  assert.match(canvasCss, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.canvas-block--updated::after\s*\{\s*animation:\s*none;/)
})

test('Регрессия визуального осмотра: полная ширина FAQ, вкладки без сжатия, табы настроек и иконка тренера', () => {
  const stylesCss = readFileSync(join(srcDir, 'styles.css'), 'utf8')
  assert.match(stylesCss, /\.faq-card details\s*\{\s*width:\s*100%;/)
  assert.match(stylesCss, /\.faq-card details p\s*\{\s*max-width:\s*66ch;/)

  const tabFocusCss = readFileSync(join(srcDir, 'workspace/workspaceTabFocus.css'), 'utf8')
  assert.match(tabFocusCss, /\.workspace-tabs\s+\.workspace-tab:not\(\.workspace-tab--active\)\s*\{\s*flex:\s*0 0 auto;/)

  const workspaceCss = readFileSync(join(srcDir, 'workspace/workspace.css'), 'utf8')
  assert.match(workspaceCss, /@media \(max-width: 767px\)[\s\S]*\.workspace-panel-badge\s*\{\s*display:\s*none;\s*\}/)
  assert.match(workspaceCss, /@media \(max-width: 767px\)[\s\S]*\.workspace-tabs \.workspace-tab:not\(\.workspace-tab--active\)\s*\{\s*flex:\s*0 0 auto;/)

  const accountCss = readFileSync(join(srcDir, 'accountMenu.css'), 'utf8')
  assert.match(accountCss, /@media \(max-width: 480px\)[\s\S]*\.account-settings-tabs\s*\{[\s\S]*flex-wrap:\s*wrap;/)
  assert.match(accountCss, /@media \(max-width: 480px\)[\s\S]*\.account-settings-tab\s*\{[\s\S]*font-size:\s*12\.5px;/)

  const trainerSvg = readFileSync(join(root, 'project-trainer.svg'), 'utf8')
  assert.doesNotMatch(trainerSvg, /M3\.9375 3\.9375/)
  assert.match(trainerSvg, /fill="#A5B4FC"/)
})

test('P3 (пункт 4): длинное имя проекта доступно по фокусу/нажатию, а вкладки и кнопки панелей доступны с клавиатуры', async () => {
  const { ProjectSwitcher } = await vite.ssrLoadModule('/src/workspace/ProjectSwitcher.tsx')
  const longTitle = 'Очень длинное название учебного проекта команды УрФУ с проверкой переноса без обрезки'
  const project = {
    id: 'p-long',
    title: longTitle,
    description: '',
    onboarding_completed: true,
    onboarding: { idea_summary: '', needs_idea_help: false, team_info: '', experience_level: '' },
    backlog_version: 0,
    created_at: '2026-12-10T10:00:00Z',
    updated_at: '2026-12-10T10:00:00Z',
  }

  const switcherHtml = renderToStaticMarkup(createElement(ProjectSwitcher, {
    currentProject: project,
    collapsed: false,
    onLoadProjects: async () => [project],
    onSelectProject: () => {},
    onCreateProject: () => {},
    onOpenProjects: () => {},
  }))
  assert.match(switcherHtml, /aria-describedby="workspace-project-tooltip"/)
  assert.match(switcherHtml, new RegExp(`id="workspace-project-tooltip"[^>]*role="tooltip"[^>]*>${longTitle}<`))

  const switcherSource = readFileSync(join(srcDir, 'workspace/ProjectSwitcher.tsx'), 'utf8')
  assert.match(switcherSource, /className="project-switcher-current"[\s\S]*project-switcher-current-title[\s\S]*currentProject\.title/)
  assert.match(switcherSource, /aria-describedby=\{open \? undefined : tooltipId\}/)

  const switcherCss = readFileSync(join(srcDir, 'workspace/projectSwitcher.css'), 'utf8')
  assert.match(switcherCss, /\.project-switcher-tooltip\s*\{[\s\S]*max-width:\s*min\(320px,\s*calc\(100vw - 24px\)\);[\s\S]*white-space:\s*normal;[\s\S]*overflow-wrap:\s*anywhere;/)
  assert.match(switcherCss, /\.workspace-project:is\(:focus,\s*:focus-visible\)\s*\+\s*\.project-switcher-tooltip/)
  assert.match(switcherCss, /\.workspace-project\[aria-expanded="true"\]\s*\+\s*\.project-switcher-tooltip\s*\{\s*display:\s*none;\s*\}/)
  assert.match(switcherCss, /\.project-switcher-current-title\s*\{[\s\S]*white-space:\s*normal;[\s\S]*overflow-wrap:\s*anywhere;/)
  assert.match(switcherCss, /\.project-switcher-item-title\s*\{[\s\S]*white-space:\s*normal;[\s\S]*overflow-wrap:\s*anywhere;/)
  assert.doesNotMatch(switcherCss, /\.project-switcher-item-title\s*\{[^}]*text-overflow:\s*ellipsis/)

  const panelSource = readFileSync(join(srcDir, 'workspace/WorkspacePanel.tsx'), 'utf8')
  assert.match(panelSource, /useEffect\(\(\)\s*=>\s*\{[\s\S]*tab-\$\{panel\.id\}-\$\{panel\.active\}[\s\S]*scrollIntoView\(\{\s*block:\s*'nearest',\s*inline:\s*'nearest'\s*\}\)[\s\S]*\[panel\.id,\s*panel\.active\]/)
  assert.match(panelSource, /Развернуть \$\{panelAccusative\}/)
  assert.match(panelSource, /Закрыть \$\{panelAccusative\}/)
  assert.match(panelSource, /левую панель[\s\S]*правую панель/)

  const tabFocusCss = readFileSync(join(srcDir, 'workspace/workspaceTabFocus.css'), 'utf8')
  assert.match(tabFocusCss, /\.workspace-toolbar\s*:is\(button,\s*\[role="tab"\]\):focus-visible\s*\{\s*outline:\s*2px solid var\(--accent\);/)
})
