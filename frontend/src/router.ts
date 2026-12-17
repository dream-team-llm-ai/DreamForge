import { useEffect, useState } from 'react'
import {
  PENDING_INVITE_ROUTE_KEY,
  consumePendingInviteRoute,
  readPendingInviteRoute,
  savePendingInviteRoute,
} from './api/client'
import type { LegalDocument } from './Legal'

export {
  PENDING_INVITE_ROUTE_KEY,
  consumePendingInviteRoute,
  readPendingInviteRoute,
  savePendingInviteRoute,
}

export type Route =
  | { name: 'login' }
  | { name: 'register' }
  | { name: 'projects' }
  | { name: 'home' }
  | { name: 'help' }
  | { name: 'search' }
  | { name: 'notifications' }
  | { name: 'invite'; token: string }
  | { name: 'project-new' }
  | { name: 'admin' }
  | { name: 'legal'; document: LegalDocument }
  | { name: 'onboarding'; projectId: string }
  | { name: 'export'; projectId: string }
  | { name: 'workspace'; projectId: string }
  | { name: 'unknown'; path: string }

type Listener = () => void
type PopstateFlushHandler = () => Promise<void> | void
const listeners = new Set<Listener>()
const popstateFlushHandlers = new Set<PopstateFlushHandler>()
let navigationEpoch = 0

/** Регистрирует обработчик сброса отложенных правок при переходе по истории браузера (popstate). */
export function registerPopstateFlush(handler: PopstateFlushHandler): () => void {
  popstateFlushHandlers.add(handler)
  return () => {
    popstateFlushHandlers.delete(handler)
  }
}

/** Выполняет все зарегистрированные сбросы перед применением маршрута popstate. */
export async function flushBeforePopstate(): Promise<void> {
  if (popstateFlushHandlers.size === 0) return
  await Promise.allSettled([...popstateFlushHandlers].map(handler => Promise.resolve().then(handler)))
}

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
  if (path === '/') return { name: 'home' }
  if (path === '/faq') return { name: 'help' }
  if (path === '/search') return { name: 'search' }
  if (path === '/notifications') return { name: 'notifications' }
  if (path === '/invite') return { name: 'invite', token: hash.slice(1) }
  if (path === '/login') return { name: 'login' }
  if (path === '/register') return { name: 'register' }
  if (path === '/projects') return { name: 'projects' }
  if (path === '/projects/new') return { name: 'project-new' }
  if (path === '/admin') return { name: 'admin' }
  if (path === '/terms') return { name: 'legal', document: 'terms' }
  if (path === '/privacy') return { name: 'legal', document: 'privacy' }
  if (path === '/consent') return { name: 'legal', document: 'consent' }
  if (path === '/cookies') return { name: 'legal', document: 'cookies' }

  const onboarding = /^\/projects\/([^/]+)\/(onboarding|export)$/.exec(path)
  if (onboarding) {
    const projectId = decodeSegment(onboarding[1])
    if (projectId && projectId !== 'new') return { name: onboarding[2] === 'export' ? 'export' : 'onboarding', projectId }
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
    case 'home':
      return '/'
    case 'help':
      return '/faq'
    case 'search':
      return '/search'
    case 'notifications':
      return '/notifications'
    case 'invite':
      return `/invite#${route.token}`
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
    case 'export':
      return `/projects/${encodeURIComponent(route.projectId)}/export`
    case 'workspace':
      return `/projects/${encodeURIComponent(route.projectId)}`
  }
}

export function navigate(path: string, options?: { replace?: boolean }): void {
  navigationEpoch += 1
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
    const sync = () => {
      navigationEpoch += 1
      setRoute(parseRoute())
    }
    const onPopstate = () => {
      if (popstateFlushHandlers.size === 0) {
        sync()
        return
      }
      const epoch = ++navigationEpoch
      void flushBeforePopstate().finally(() => {
        if (navigationEpoch === epoch) setRoute(parseRoute())
      })
    }
    listeners.add(sync)
    window.addEventListener('popstate', onPopstate)
    window.addEventListener('hashchange', sync)
    return () => {
      listeners.delete(sync)
      window.removeEventListener('popstate', onPopstate)
      window.removeEventListener('hashchange', sync)
    }
  }, [])

  return [route, navigate]
}
