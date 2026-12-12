import { useCallback, useEffect, useRef, useState } from 'react'
import { accountApi } from './api/mockAccount'
import { ProjectCreation } from './ProjectCreation'
import { Registration } from './Registration'
import { Login } from './Login'
import { Onboarding } from './Onboarding'
import { projectApi } from './api/mockProject'
import { errorMessage, MockApiError } from './api/mockStorage'
import type { AuthTokenResponse, ProjectOut, UserOut } from './api/types'
import { Workspace } from './workspace/Workspace'
import { routePath, useRoute, type Route } from './router'
import { AppHeader, SkipLink } from './ui'

const titles: Record<Route['name'], string> = {
  register: 'Регистрация',
  login: 'Вход',
  projects: 'Проекты',
  'project-new': 'Создание проекта',
  onboarding: 'Онбординг',
  workspace: 'ИИ-тренер',
  unknown: 'DreamForge',
}

type ProjectLoad = { key: string; projects: ProjectOut[]; error: string; notFound?: boolean }

function projectPath(project: ProjectOut): string {
  return routePath({ name: project.onboarding_completed ? 'workspace' : 'onboarding', projectId: project.id })
}

function avatarUrlOf(user: UserOut | { avatar_url?: string | null }): string | null {
  return 'avatar_url' in user ? user.avatar_url ?? null : null
}

export function App() {
  const [route, go] = useRoute()
  const [session, setSession] = useState<AuthTokenResponse | null>(accountApi.readSession)
  const clearSession = useCallback(() => {
    try {
      accountApi.clearSession()
    } finally {
      setSession(null)
      go('/login', { replace: true })
    }
  }, [go])
  const handleUnauthorized = useCallback((failedToken?: string) => {
    const current = accountApi.readSession()
    if (current && failedToken && current.access_token !== failedToken) {
      setSession(current)
      return
    }
    clearSession()
  }, [clearSession])
  const [loaded, setLoaded] = useState<ProjectLoad>()
  const projectId = 'projectId' in route ? route.projectId : undefined
  const accessToken = session?.access_token
  const accessTokenRef = useRef(accessToken)
  accessTokenRef.current = accessToken
  const userId = session?.user.id
  const routeName = route.name
  const authRoute = routeName === 'login' || routeName === 'register'
  const loadKey = JSON.stringify([userId, routeName, projectId])
  const result = loaded?.key === loadKey ? loaded : undefined
  const profile = session?.user
  const project = result?.projects[0]
  const redirect = !profile && !authRoute ? (accountApi.hasAccount() ? '/login' : '/register')
    : profile && (routeName === 'unknown' || routeName === 'login') ? '/projects'
    : routeName === 'workspace' && project && !project.onboarding_completed ? projectPath(project)
    : routeName === 'onboarding' && project && project.onboarding_completed ? projectPath(project)
    : null

  useEffect(() => {
    function refreshSession() {
      const current = accountApi.readSession()
      if (!current && accessToken) clearSession()
      else {
        setSession(prev =>
          prev && current && prev.access_token === current.access_token &&
          prev.user.id === current.user.id && prev.user.name === current.user.name &&
          prev.user.email === current.user.email &&
          avatarUrlOf(prev.user) === avatarUrlOf(current.user)
            ? prev
            : current,
        )
      }
    }
    const timer = window.setInterval(refreshSession, 30_000)
    window.addEventListener('storage', refreshSession)
    window.addEventListener('focus', refreshSession)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('storage', refreshSession)
      window.removeEventListener('focus', refreshSession)
    }
  }, [accessToken, clearSession])

  useEffect(() => {
    if (!userId || (routeName !== 'projects' && !projectId)) return
    let cancelled = false
    async function load(id: string) {
      const requestToken = accessTokenRef.current
      try {
        const projects = projectId
          ? [await projectApi.getProject(id, projectId)]
          : await projectApi.listProjects(id)
        if (!cancelled) setLoaded({ key: loadKey, projects, error: '' })
      } catch (error) {
        if (cancelled) return
        if (error instanceof MockApiError && error.status === 401) {
          handleUnauthorized(requestToken)
          return
        }
        setLoaded({
          key: loadKey,
          projects: [],
          error: errorMessage(error, 'Не удалось загрузить проекты.'),
          notFound: error instanceof MockApiError && error.status === 404,
        })
      }
    }
    void load(userId)
    return () => { cancelled = true }
  }, [handleUnauthorized, userId, routeName, projectId, loadKey])

  useEffect(() => {
    const timeouts = new Map<Element, number>()
    function showScrollbar(event: Event) {
      const scroller = event.target === document ? document.scrollingElement : event.target
      if (!(scroller instanceof Element)) return

      window.clearTimeout(timeouts.get(scroller))
      scroller.setAttribute('data-scrolling', '')
      timeouts.set(scroller, window.setTimeout(() => {
        scroller.removeAttribute('data-scrolling')
        timeouts.delete(scroller)
      }, 650))
    }

    document.addEventListener('scroll', showScrollbar, { capture: true, passive: true })
    return () => {
      document.removeEventListener('scroll', showScrollbar, true)
      for (const [scroller, timeout] of timeouts) {
        window.clearTimeout(timeout)
        scroller.removeAttribute('data-scrolling')
      }
    }
  }, [])

  useEffect(() => {
    if (window.location.hash === '#login' || window.location.hash === '#register') {
      go(window.location.hash === '#login' ? '/login' : '/register', { replace: true })
    }
  }, [go, route])

  useEffect(() => {
    if (redirect) go(redirect, { replace: true })
  }, [go, redirect])

  useEffect(() => {
    if (projectId && result && !project) {
      document.title = result.notFound ? 'Проект не найден · DreamForge' : 'Ошибка загрузки · DreamForge'
      return
    }
    document.title = `${titles[route.name]} · DreamForge`
  }, [route.name, projectId, result, project])

  function completeAuthentication(next: AuthTokenResponse) {
    setSession(next)
    go('/projects', { replace: true })
  }

  function handleProfileChange(next: AuthTokenResponse) {
    setSession(next)
  }

  function handleAccountDeleted() {
    try {
      accountApi.clearSession()
    } finally {
      setSession(null)
      go(accountApi.hasAccount() ? '/login' : '/register', { replace: true })
    }
  }

  function openProjects() {
    go('/projects')
  }

  function projectLink(path: string, label: string, className = 'text-button') {
    return <a className={className} href={path} onClick={event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      go(path)
    }}>{label}</a>
  }

  if (redirect) return null
  if (route.name === 'login') return <Login onComplete={completeAuthentication} />
  if (route.name === 'register') return <Registration profile={profile ?? null} onComplete={completeAuthentication} />
  if (!profile) return null

  if (route.name === 'projects' || (projectId && !project)) {
    return (
      <div className="project-page">
        <SkipLink />
        <AppHeader
          profile={profile}
          onLogout={clearSession}
          onProfileChange={handleProfileChange}
          onAccountDeleted={handleAccountDeleted}
        />
        <main className="project-main" id="main-content" tabIndex={-1}>
          <section className="project-card" aria-labelledby="projects-title">
            <h1 id="projects-title">Проекты</h1>
            {!result ? <p role="status">Загрузка…</p> : result.error ? (
              <p className="field-error" role="alert">{result.error}</p>
            ) : (
              <div className="projects-list">
                {result.projects.map(item => (
                  <a key={item.id} href={projectPath(item)} className="projects-item" onClick={event => {
                    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
                    event.preventDefault()
                    go(projectPath(item))
                  }}>
                    <span className="projects-item-copy">
                      <strong>{item.title}</strong>
                      {item.description.trim() && <small>{item.description}</small>}
                    </span>
                    <span className="projects-item-status">
                      {item.onboarding_completed ? 'Открыть' : 'Завершить онбординг'}
                    </span>
                  </a>
                ))}
                {!result.projects.length && <p className="project-intro">Проектов пока нет.</p>}
              </div>
            )}
            <div className="projects-actions">
              {route.name === 'projects' ? projectLink('/projects/new', 'Создать проект', 'primary-button')
                : projectLink('/projects', 'К списку проектов')}
            </div>
          </section>
        </main>
      </div>
    )
  }

  if (route.name === 'project-new') {
    return <ProjectCreation profile={profile} onProjects={openProjects} onLogout={clearSession}
      onProfileChange={handleProfileChange} onAccountDeleted={handleAccountDeleted}
      onUnauthorized={() => handleUnauthorized(accessToken)}
      onBack={openProjects} onComplete={item => go(projectPath(item))} />
  }

  if (route.name === 'onboarding' && project) {
    return <Onboarding key={project.id} profile={profile} project={project} onProjects={openProjects}
      onLogout={clearSession} onProfileChange={handleProfileChange} onAccountDeleted={handleAccountDeleted}
      onUnauthorized={() => handleUnauthorized(accessToken)} onBack={openProjects}
      onComplete={() => go(routePath({ name: 'workspace', projectId: project.id }))} />
  }

  if (route.name === 'workspace' && project) {
    return <Workspace key={profile.id + ':' + project.id} profile={profile} project={project}
      onProjects={openProjects} onLogout={clearSession}
      onProfileChange={handleProfileChange} onAccountDeleted={handleAccountDeleted}
      onSelectProject={item => go(projectPath(item))}
      onCreateProject={() => go('/projects/new')}
      onUnauthorized={() => handleUnauthorized(accessToken)} />
  }

  return null
}
