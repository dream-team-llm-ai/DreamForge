import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { after, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const vite = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false } })
after(() => vite.close())

test('Правовые страницы показывают честную редакцию учебного пилота УрФУ и ссылку к регистрации', async () => {
  const { LegalPage, DEFAULT_OPERATOR_NAME, DEFAULT_OPERATOR_CONTACT, resolvePilotOperator } =
    await vite.ssrLoadModule('/src/Legal.tsx')
  const html = renderToStaticMarkup(createElement(LegalPage, { document: 'consent' }))
  assert.match(html, /Редакция учебного пилота УрФУ \(ИРИТ-РТФ\)/)
  assert.match(html, /Редакция pilot-2026-12/)
  assert.ok(!html.includes('Проект документа для утверждения перед публичным запуском'))
  assert.ok(html.includes(DEFAULT_OPERATOR_NAME))
  assert.ok(html.includes(DEFAULT_OPERATOR_CONTACT))
  assert.match(html, /href="\/register"[^>]*>К регистрации/)
  assert.match(html, /href="\/consent"[^>]*>Согласие/)

  assert.deepEqual(resolvePilotOperator({ VITE_OPERATOR_NAME: '  ', VITE_OPERATOR_CONTACT: '' }), {
    name: DEFAULT_OPERATOR_NAME,
    contact: DEFAULT_OPERATOR_CONTACT,
  })
  assert.deepEqual(
    resolvePilotOperator({
      VITE_OPERATOR_NAME: '  Кафедра ИРИТ-РТФ  ',
      VITE_OPERATOR_CONTACT: ' pilot@urfu.example ',
    }),
    { name: 'Кафедра ИРИТ-РТФ', contact: 'pilot@urfu.example' },
  )
})

test('LegalPage безопасно экранирует кастомные контакты оператора от HTML/XSS', async () => {
  const { LegalPage } = await vite.ssrLoadModule('/src/Legal.tsx')
  const html = renderToStaticMarkup(
    createElement(LegalPage, {
      document: 'privacy',
      operator: {
        name: '<script>alert(1)</script>УрФУ',
        contact: '"onerror="alert(2) mail@urfu.example',
      },
    }),
  )
  assert.ok(!html.includes('<script>'))
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;УрФУ'))
  assert.ok(html.includes('mail@urfu.example'))
})

test('AccountAvatar принимает только data:image/png|jpeg|webp;base64 и отклоняет https/javascript/svg', async () => {
  const { AccountAvatar } = await vite.ssrLoadModule('/src/AccountSettingsModal.tsx')

  for (const unsafeUrl of [
    'https://evil.example/avatar.png',
    'javascript:alert(1)',
    'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIj48L3N2Zz4=',
  ]) {
    const html = renderToStaticMarkup(
      createElement(AccountAvatar, { name: 'Иван', email: 'ivan@urfu.ru', avatarUrl: unsafeUrl }),
    )
    assert.ok(!html.includes('<img'), `Expected no <img> for ${unsafeUrl}, got ${html}`)
    assert.ok(html.includes('>И<'))
  }

  for (const safeUrl of [
    'data:image/png;base64,iVBORw0KGgo=',
    'data:image/jpeg;base64,/9j/4AAQ',
    'data:image/webp;base64,UklGRg==',
  ]) {
    const html = renderToStaticMarkup(
      createElement(AccountAvatar, { name: 'Иван', email: 'ivan@urfu.ru', avatarUrl: safeUrl }),
    )
    assert.ok(html.includes(`<img src="${safeUrl}"`), `Expected <img> for ${safeUrl}`)
  }
})

test('Восстановление пароля показывает помощь и правовые ссылки', async () => {
  const { PasswordReset } = await vite.ssrLoadModule('/src/PasswordReset.tsx')
  const html = renderToStaticMarkup(createElement(PasswordReset, { initialEmail: '', onBack: () => {} }))
  assert.match(html, /Введите подтверждённый адрес почты/)
  assert.match(html, /href="\/faq"[^>]*>Помощь с доступом/)
  assert.match(html, /Вернуться ко входу/)
  assert.match(html, /aria-label="Правовые документы"/)
})

test('Help, LegalPage, Registration и NotificationsList используют единую шапку, SVG-иконки и ссылки возврата', async () => {
  const [{ Help }, { LegalPage }, { Registration }, { NotificationsList }, { ProjectExportView }, { AdminPanelView }] =
    await Promise.all([
      vite.ssrLoadModule('/src/Help.tsx'),
      vite.ssrLoadModule('/src/Legal.tsx'),
      vite.ssrLoadModule('/src/Registration.tsx'),
      vite.ssrLoadModule('/src/Notifications.tsx'),
      vite.ssrLoadModule('/src/ProjectExport.tsx'),
      vite.ssrLoadModule('/src/Admin.tsx'),
    ])

  const helpHtml = renderToStaticMarkup(createElement(Help))
  assert.match(helpHtml, /class="project-header"/)
  assert.match(helpHtml, /class="support-back-link"/)
  assert.match(helpHtml, /class="faq-chevron"[^>]*aria-hidden="true"/)
  assert.match(helpHtml, /aria-current="page"[^>]*>FAQ</)

  const legalHtml = renderToStaticMarkup(createElement(LegalPage, { document: 'privacy' }))
  assert.match(legalHtml, /class="project-header"/)
  assert.match(legalHtml, /class="support-back-link"/)
  assert.match(legalHtml, /aria-current="page"[^>]*>Конфиденциальность</)

  const regHtml = renderToStaticMarkup(createElement(Registration, { profile: null, onComplete: () => {} }))
  assert.ok(!regHtml.includes('id="invite_code"'))
  assert.ok(!regHtml.includes('Код приглашения'))
  assert.match(regHtml, /class="external-link-icon"/)

  const notifHtml = renderToStaticMarkup(createElement(NotificationsList, { items: [], offset: 0 }))
  assert.match(notifHtml, /class="project-header"/)
  assert.match(notifHtml, /class="support-back-link"/)
  assert.match(notifHtml, /Перейти к проектам/)

  const exportHtml = renderToStaticMarkup(
    createElement(ProjectExportView, { project: { id: 'p1', title: 'Тест', description: '' }, exportData: null }),
  )
  assert.match(exportHtml, /class="project-header"/)
  assert.match(exportHtml, /class="project-action-row export-actions"/)
  assert.match(exportHtml, /class="support-back-link"/)

  const adminHtml = renderToStaticMarkup(createElement(AdminPanelView, { accounts: [] }))
  assert.match(adminHtml, /class="project-header"/)
  assert.match(adminHtml, /class="support-back-link"/)
})

function findExternalHttpUrls(text) {
  const allowedPrefixes = [
    'https://schema.org',
    'http://www.sitemaps.org/schemas/sitemap/0.9',
    'http://www.w3.org/2000/svg',
  ]
  const matches = text.match(/https?:\/\/[^\s"'<>`\\)]+/g) ?? []
  return matches.filter(url => !allowedPrefixes.some(prefix => url.startsWith(prefix)))
}

test('index.html содержит корректные метаданные, OpenGraph ru_RU, локальные иконки, JSON-LD WebApplication и 0 внешних CDN', () => {
  const html = readFileSync(join(root, 'index.html'), 'utf8')
  assert.match(html, /<html lang="ru">/)
  assert.match(html, /<meta name="theme-color" content="#1b1c21" \/>/)
  assert.match(
    html,
    /<title>DreamForge — ИИ-тренер продуктовой разработки для студенческих команд<\/title>/,
  )
  assert.match(html, /<meta\s+name="description"/)
  assert.match(html, /<meta name="robots" content="index, follow" \/>/)
  assert.match(html, /<meta property="og:type" content="website" \/>/)
  assert.match(html, /<meta property="og:locale" content="ru_RU" \/>/)
  assert.match(html, /<meta property="og:site_name" content="DreamForge" \/>/)
  assert.match(html, /<meta property="og:title"/)
  assert.match(html, /<meta\s+property="og:description"/)
  assert.match(html, /<meta property="og:image" content="\/og-cover\.png" \/>/)
  assert.match(html, /<meta property="og:image:width" content="1200" \/>/)
  assert.match(html, /<meta property="og:image:height" content="630" \/>/)
  assert.match(html, /<meta name="twitter:card" content="summary_large_image" \/>/)
  assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="\/favicon\.svg" \/>/)
  assert.match(html, /<link rel="icon" href="\/favicon\.ico" sizes="32x32" \/>/)
  assert.match(html, /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png" \/>/)
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest" \/>/)
  assert.ok(!/<link[^>]+rel="canonical"/i.test(html), 'index.html не должен задавать статический canonical / для всех маршрутов')

  const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)
  assert.ok(ldMatch, 'Отсутствует JSON-LD')
  const schema = JSON.parse(ldMatch[1])
  assert.equal(schema['@type'], 'WebApplication')
  assert.equal(schema.inLanguage, 'ru')
  assert.equal(schema.name, 'DreamForge')
  assert.equal(schema.isAccessibleForFree, true)

  assert.deepEqual(findExternalHttpUrls(html), [])
})

test('seo.ts формирует index/canonical для публичных страниц, noindex для приватных и скрывает токен invite', async () => {
  const { PUBLIC_SITEMAP_PATHS, applyDocumentSeo, resolveRouteSeo } = await vite.ssrLoadModule('/src/seo.ts')

  const publicRoutes = [
    [{ name: 'login' }, '/login'],
    [{ name: 'register' }, '/register'],
    [{ name: 'help' }, '/faq'],
    [{ name: 'legal', document: 'terms' }, '/terms'],
    [{ name: 'legal', document: 'privacy' }, '/privacy'],
    [{ name: 'legal', document: 'consent' }, '/consent'],
    [{ name: 'legal', document: 'cookies' }, '/cookies'],
  ]
  assert.deepEqual(
    PUBLIC_SITEMAP_PATHS,
    publicRoutes.map(([, p]) => p),
  )

  const seenTitles = new Set()
  const seenDescriptions = new Set()
  for (const [route, expectedPath] of publicRoutes) {
    const meta = resolveRouteSeo(route)
    assert.equal(meta.robots, 'index, follow')
    assert.equal(meta.canonicalPath, expectedPath)
    assert.ok(meta.title.length >= 20 && meta.title.length <= 70, `Unexpected title length: ${meta.title}`)
    assert.ok(
      meta.description.length >= 80 && meta.description.length <= 180,
      `Unexpected description length: ${meta.description}`,
    )
    assert.ok(!seenTitles.has(meta.title), `Duplicate title: ${meta.title}`)
    assert.ok(!seenDescriptions.has(meta.description), `Duplicate description: ${meta.description}`)
    seenTitles.add(meta.title)
    seenDescriptions.add(meta.description)
  }

  const privateRoutes = [
    { name: 'projects' },
    { name: 'project-new' },
    { name: 'onboarding', projectId: 'p1' },
    { name: 'workspace', projectId: 'p1' },
    { name: 'export', projectId: 'p1' },
    { name: 'admin' },
    { name: 'search' },
    { name: 'notifications' },
    { name: 'invite', token: 'secret_invite_token_value' },
    { name: 'unknown', path: '/missing' },
  ]
  for (const route of privateRoutes) {
    const meta = resolveRouteSeo(route)
    assert.equal(meta.robots, 'noindex, nofollow', `Expected noindex for ${route.name}`)
    if (route.name === 'invite' || route.name === 'unknown') {
      assert.equal(meta.canonicalPath, null)
    }
  }
  assert.equal(resolveRouteSeo({ name: 'workspace', projectId: 'p1' }, { projectError: 'not-found' }).canonicalPath, null)

  // Mock DOM check для applyDocumentSeo
  const makeNode = tagName => {
    const attrs = new Map()
    return {
      tagName,
      setAttribute(name, value) { attrs.set(name, String(value)) },
      getAttribute(name) { return attrs.get(name) ?? null },
      remove() {
        const idx = headChildren.indexOf(this)
        if (idx >= 0) headChildren.splice(idx, 1)
      },
    }
  }
  const headChildren = []
  const mockDoc = {
    title: '',
    head: {
      appendChild(node) { headChildren.push(node) },
      querySelector(selector) {
        const metaMatch = /^meta\[(name|property)="([^"]+)"\]$/.exec(selector)
        if (metaMatch) {
          return headChildren.find(n => n.tagName === 'meta' && n.getAttribute(metaMatch[1]) === metaMatch[2]) ?? null
        }
        if (selector === 'link[rel="canonical"]') {
          return headChildren.find(n => n.tagName === 'link' && n.getAttribute('rel') === 'canonical') ?? null
        }
        return null
      },
    },
    createElement(tag) { return makeNode(tag) },
  }

  applyDocumentSeo(resolveRouteSeo({ name: 'legal', document: 'terms' }), mockDoc, 'https://dreamforge.example')
  assert.equal(mockDoc.head.querySelector('link[rel="canonical"]')?.getAttribute('href'), 'https://dreamforge.example/terms')
  assert.equal(mockDoc.head.querySelector('meta[property="og:url"]')?.getAttribute('content'), 'https://dreamforge.example/terms')
  assert.equal(mockDoc.head.querySelector('meta[property="og:image"]')?.getAttribute('content'), 'https://dreamforge.example/og-cover.png')
  assert.equal(mockDoc.head.querySelector('meta[name="twitter:image"]')?.getAttribute('content'), 'https://dreamforge.example/og-cover.png')
  assert.equal(mockDoc.head.querySelector('meta[name="robots"]')?.getAttribute('content'), 'index, follow')

  applyDocumentSeo(resolveRouteSeo({ name: 'invite', token: 'secret' }), mockDoc, 'https://dreamforge.example')
  assert.equal(mockDoc.head.querySelector('link[rel="canonical"]'), null)
  assert.equal(mockDoc.head.querySelector('meta[property="og:url"]'), null)
  assert.equal(mockDoc.head.querySelector('meta[name="robots"]')?.getAttribute('content'), 'noindex, nofollow')
})

test('public/ статические SEO-файлы, иконки и og-cover.png валидны и закрывают приватные маршруты', () => {
  const publicDir = join(root, 'public')
  const robots = readFileSync(join(publicDir, 'robots.txt'), 'utf8')
  assert.match(robots, /User-agent: \*/)
  assert.match(robots, /User-agent: Yandex/)
  assert.match(robots, /Clean-param: from&utm_source/)
  assert.match(robots, /Sitemap: \/sitemap\.xml/)
  for (const blocked of ['/api/', '/projects/', '/projects', '/admin', '/search', '/notifications', '/invite']) {
    const matches = robots.match(new RegExp(`^Disallow: ${blocked.replace('/', '\\/')}$`, 'gm')) ?? []
    assert.equal(matches.length, 2, `Ожидался Disallow: ${blocked} в обеих секциях (* и Yandex)`)
  }
  assert.ok(!/Disallow:\s*\/assets\//.test(robots))

  const sitemap = readFileSync(join(publicDir, 'sitemap.xml'), 'utf8')
  assert.match(sitemap, /http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9/)
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1])
  assert.deepEqual(locs, ['/login', '/register', '/faq', '/terms', '/privacy', '/consent', '/cookies'])
  assert.deepEqual(findExternalHttpUrls(sitemap), [])

  const manifestRaw = readFileSync(join(publicDir, 'manifest.webmanifest'), 'utf8')
  const manifest = JSON.parse(manifestRaw)
  assert.equal(manifest.lang, 'ru')
  assert.equal(manifest.theme_color, '#1b1c21')
  assert.equal(manifest.background_color, '#f3f4f8')
  assert.deepEqual(findExternalHttpUrls(manifestRaw), [])
  for (const icon of manifest.icons) {
    assert.ok(existsSync(join(publicDir, icon.src.replace(/^\//, ''))), `Не найдена иконка ${icon.src}`)
  }

  const faviconSvg = readFileSync(join(publicDir, 'favicon.svg'), 'utf8')
  assert.match(faviconSvg, /#1b1c21/i)
  assert.match(faviconSvg, /#4f46e5/i)
  assert.deepEqual(findExternalHttpUrls(faviconSvg), [])

  const pngExpectations = [
    ['og-cover.png', 1200, 630],
    ['apple-touch-icon.png', 180, 180],
    ['icon-192.png', 192, 192],
    ['icon-512.png', 512, 512],
  ]
  for (const [fileName, width, height] of pngExpectations) {
    const buf = readFileSync(join(publicDir, fileName))
    assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${fileName} не PNG`)
    assert.equal(buf.readUInt32BE(16), width, `${fileName} width`)
    assert.equal(buf.readUInt32BE(20), height, `${fileName} height`)
  }

  const icoBuf = readFileSync(join(publicDir, 'favicon.ico'))
  assert.equal(icoBuf.readUInt16LE(0), 0)
  assert.equal(icoBuf.readUInt16LE(2), 1)
  assert.equal(icoBuf.readUInt16LE(4), 1)
  assert.equal(icoBuf.readUInt8(6), 32)
  assert.equal(icoBuf.readUInt8(7), 32)

  for (const errFile of ['404.html', '500.html', '503.html']) {
    const html = readFileSync(join(publicDir, errFile), 'utf8')
    assert.match(html, /<meta name="robots" content="noindex, nofollow">/, errFile)
    assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="\/favicon\.svg">/, errFile)
  }
})

test('deploy/Caddyfile отдаёт все SEO-файлы без ослабления CSP/no-store, а vite.config.ts корректно резолвит origin', async () => {
  const caddyfile = readFileSync(resolve(root, '..', 'deploy', 'Caddyfile'), 'utf8')
  for (const seoPath of [
    '/robots.txt',
    '/sitemap.xml',
    '/manifest.webmanifest',
    '/favicon.svg',
    '/favicon.ico',
    '/apple-touch-icon.png',
    '/icon-192.png',
    '/icon-512.png',
    '/og-cover.png',
  ]) {
    assert.ok(caddyfile.includes(`handle ${seoPath} {`), `Отсутствует handle ${seoPath} в deploy/Caddyfile`)
  }
  assert.match(caddyfile, /Content-Security-Policy "default-src 'self'/)
  assert.match(caddyfile, /X-Frame-Options "DENY"/)
  assert.match(caddyfile, /header Cache-Control "no-store"/)
  assert.match(caddyfile, /@public_spa path_regexp public_spa/)
  assert.match(caddyfile, /@private_spa path_regexp private_spa/)
  const publicBlock = caddyfile.match(/handle @public_spa \{[\s\S]*?\n\t\}/)?.[0] ?? ''
  const privateBlock = caddyfile.match(/handle @private_spa \{[\s\S]*?\n\t\}/)?.[0] ?? ''
  const apiBlock = caddyfile.match(/handle @api \{[\s\S]*?\n\t\}/)?.[0] ?? ''
  assert.ok(!publicBlock.includes('X-Robots-Tag'), '@public_spa не должен отдавать X-Robots-Tag noindex')
  assert.ok(privateBlock.includes('header X-Robots-Tag "noindex, nofollow"'), '@private_spa обязан отдавать X-Robots-Tag noindex, nofollow')
  assert.ok(apiBlock.includes('header X-Robots-Tag "noindex, nofollow"'), '@api обязан отдавать X-Robots-Tag noindex, nofollow')

  const { resolveSiteUrl, rewriteRobotsTxt, rewriteSeoHtml, rewriteSitemapXml } =
    await vite.ssrLoadModule('/vite.config.ts')

  assert.equal(resolveSiteUrl({}), '')
  assert.equal(resolveSiteUrl({ DREAMFORGE_DOMAIN: ':80' }), '')
  assert.equal(resolveSiteUrl({ DREAMFORGE_DOMAIN: 'localhost:5173' }), '')
  assert.equal(resolveSiteUrl({ VITE_SITE_URL: 'https://127.0.0.1:8080' }), '')
  assert.equal(resolveSiteUrl({ VITE_SITE_URL: 'bad<script>' }), '')
  assert.equal(resolveSiteUrl({ DREAMFORGE_DOMAIN: 'dreamforge.example' }), 'https://dreamforge.example')
  assert.equal(resolveSiteUrl({ VITE_SITE_URL: 'https://df.urfu.ru/' }), 'https://df.urfu.ru')

  const rewrittenHtml = rewriteSeoHtml(readFileSync(join(root, 'index.html'), 'utf8'), 'https://df.urfu.ru')
  assert.match(rewrittenHtml, /<meta property="og:image" content="https:\/\/df\.urfu\.ru\/og-cover\.png" \/>/)
  assert.match(rewrittenHtml, /<meta name="twitter:image" content="https:\/\/df\.urfu\.ru\/og-cover\.png" \/>/)
  const rewrittenLdMatch = rewrittenHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)
  assert.ok(rewrittenLdMatch)
  assert.equal(JSON.parse(rewrittenLdMatch[1]).url, 'https://df.urfu.ru/')
  assert.equal(
    rewriteRobotsTxt('Sitemap: /sitemap.xml\n', 'https://df.urfu.ru'),
    'Sitemap: https://df.urfu.ru/sitemap.xml\n',
  )
  assert.equal(
    rewriteSitemapXml('<url><loc>/faq</loc></url>', 'https://df.urfu.ru'),
    '<url><loc>https://df.urfu.ru/faq</loc></url>',
  )
})
