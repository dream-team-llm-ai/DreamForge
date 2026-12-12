import { useEffect, useState } from 'react'
import type { LegalDocument } from './Legal'

export type Route =
  | { name: 'login' }
  | { name: 'register' }
  | { name: 'projects' }
  | { name: 'project-new' }
  | { name: 'admin' }
  | { name: 'legal'; document: LegalDocument }
  | { name: 'onboarding'; projectId: string }
  | { name: 'workspace'; projectId: string }
  | { name: 'unknown'; path: string }

type Listener = () => void
const listeners = new Set<Listener>()

function normalizePath(pathname: string): string {
  if (!pathname || pathname === '/') return '/'
  return pathname.replace(/\/+$/, '') || '/'
}

function decodeSegment(raw: string): string | null {
  try {
    const decoded = decodeURIComponent(raw)
    return decoded || null
  } catch {
    return null
  }
}

export function parseRoute(pathname = window.location.pathname, hash = window.location.hash): Route {
  if (hash === '#login') return { name: 'login' }
  if (hash === '#register') return { name: 'register' }

  const path = normalizePath(pathname)
  if (path === '/login') return { name: 'login' }
  if (path === '/register') return { name: 'register' }
  if (path === '/projects') return { name: 'projects' }
  if (path === '/projects/new') return { name: 'project-new' }
  if (path === '/admin') return { name: 'admin' }
  if (path === '/terms') return { name: 'legal', document: 'terms' }
  if (path === '/privacy') return { name: 'legal', document: 'privacy' }
  if (path === '/consent') return { name: 'legal', document: 'consent' }
  if (path === '/cookies') return { name: 'legal', document: 'cookies' }

  const onboarding = /^\/projects\/([^/]+)\/onboarding$/.exec(path)
  if (onboarding) {
    const projectId = decodeSegment(onboarding[1])
    if (projectId && projectId !== 'new') return { name: 'onboarding', projectId }
  }

  const workspace = /^\/projects\/([^/]+)$/.exec(path)
  if (workspace) {
    const projectId = decodeSegment(workspace[1])
    if (projectId && projectId !== 'new') return { name: 'workspace', projectId }
  }

  return { name: 'unknown', path }
}

export function routePath(route: Exclude<Route, { name: 'unknown' }>): string {
  switch (route.name) {
    case 'login':
      return '/login'
    case 'register':
      return '/register'
    case 'projects':
      return '/projects'
    case 'project-new':
      return '/projects/new'
    case 'admin':
      return '/admin'
    case 'legal':
      return `/${route.document}`
    case 'onboarding':
      return `/projects/${encodeURIComponent(route.projectId)}/onboarding`
    case 'workspace':
      return `/projects/${encodeURIComponent(route.projectId)}`
  }
}

export function navigate(path: string, options?: { replace?: boolean }): void {
  const current = window.location.pathname + window.location.search + window.location.hash
  if (current !== path) {
    if (options?.replace) window.history.replaceState(null, '', path)
    else window.history.pushState(null, '', path)
  }
  for (const listener of listeners) listener()
}

export function useRoute(): [Route, typeof navigate] {
  const [route, setRoute] = useState<Route>(() => parseRoute())

  useEffect(() => {
    const sync = () => setRoute(parseRoute())
    listeners.add(sync)
    window.addEventListener('popstate', sync)
    window.addEventListener('hashchange', sync)
    return () => {
      listeners.delete(sync)
      window.removeEventListener('popstate', sync)
      window.removeEventListener('hashchange', sync)
    }
  }, [])

  return [route, navigate]
}
