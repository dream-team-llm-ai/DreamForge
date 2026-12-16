import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'

/** Извлекает безопасный https-origin из VITE_SITE_URL или DREAMFORGE_DOMAIN (иначе пустая строка). */
export function resolveSiteUrl(
  env: { VITE_SITE_URL?: string; DREAMFORGE_DOMAIN?: string } = process.env,
): string {
  const raw = (env.VITE_SITE_URL ?? '').trim() || (env.DREAMFORGE_DOMAIN ?? '').trim()
  if (!raw || raw.startsWith(':') || /[<>"'&\s]/.test(raw)) return ''

  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
  let parsed: URL
  try {
    parsed = new URL(withScheme)
  } catch {
    return ''
  }

  const host = parsed.hostname.toLowerCase()
  if (!host || host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0') return ''
  if (parsed.username || parsed.password) return ''

  return `https://${parsed.host}`
}

export function rewriteSeoHtml(html: string, siteUrl: string): string {
  if (!siteUrl) return html
  return html
    .replace('rel="canonical" href="/login"', `rel="canonical" href="${siteUrl}/login"`)
    .replace('property="og:url" content="/login"', `property="og:url" content="${siteUrl}/login"`)
    .replaceAll('content="/og-cover.png"', `content="${siteUrl}/og-cover.png"`)
    .replace('"@type": "WebApplication",', `"@type": "WebApplication",\n        "url": "${siteUrl}/",`)
}

export function rewriteRobotsTxt(content: string, siteUrl: string): string {
  if (!siteUrl) return content
  return content.replace(/^Sitemap:\s*\/sitemap\.xml$/m, `Sitemap: ${siteUrl}/sitemap.xml`)
}

export function rewriteSitemapXml(content: string, siteUrl: string): string {
  if (!siteUrl) return content
  return content.replaceAll('<loc>/', `<loc>${siteUrl}/`)
}

function seoOriginPlugin(siteUrl: string): Plugin {
  let outDir = ''
  return {
    name: 'dreamforge-seo-origin',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    transformIndexHtml(html) {
      return rewriteSeoHtml(html, siteUrl)
    },
    closeBundle() {
      if (!siteUrl || !outDir) return
      const robotsPath = resolve(outDir, 'robots.txt')
      if (existsSync(robotsPath)) {
        writeFileSync(robotsPath, rewriteRobotsTxt(readFileSync(robotsPath, 'utf8'), siteUrl), 'utf8')
      }
      const sitemapPath = resolve(outDir, 'sitemap.xml')
      if (existsSync(sitemapPath)) {
        writeFileSync(sitemapPath, rewriteSitemapXml(readFileSync(sitemapPath, 'utf8'), siteUrl), 'utf8')
      }
    },
  }
}

const siteUrl = resolveSiteUrl()

export default defineConfig({
  plugins: [seoOriginPlugin(siteUrl)],
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        timeout: 90_000,
        proxyTimeout: 90_000,
      },
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replaceAll('\\', '/')
          if (
            normalized.includes('node_modules/react/')
            || normalized.includes('node_modules/react-dom/')
            || normalized.includes('node_modules/scheduler/')
          ) {
            return 'react-vendor'
          }
        },
      },
    },
  },
})
