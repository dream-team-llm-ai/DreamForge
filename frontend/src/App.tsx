import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { accountApi, type Profile } from './api/account'
import {
  ApiError,
  TOKEN_STORAGE_KEY,
  apiRequest,
  errorMessage,
  getAccessToken,
  setUnauthorizedHandler,
} from './api/client'
import { projectApi } from './api/projects'
import type { AuthTokenResponse, ProjectOut } from './api/types'
import { Login } from './Login'
import { ErrorPage } from './ErrorPage'
import { Help } from './Help'
import { LegalPage } from './Legal'
import { Onboarding } from './Onboarding'
import { ProjectCreation } from './ProjectCreation'
import { ProjectInvite } from './ProjectInvite'
import { Registration } from './Registration'
import { routePath, useRoute } from './router'
import { applyDocumentSeo, resolveRouteSeo } from './seo'
import { AppHeader, BackLink, SkipLink, SupportPageLayout } from './ui'
import './projectActions.css'

const Admin = lazy(() => import('./Admin'))
const ProjectExport = lazy(() => import('./ProjectExport'))
const Search = lazy(() => import('./Search'))
const Notifications = lazy(() => import('./Notifications'))
const Workspace = lazy(() => import('./workspace/Workspace').then(m => ({ default: m.Workspace })))

type ProjectLoad = { key: string; projects: ProjectOut[]; error: string; notFound?: boolean; status?: number }

function projectPath(project: ProjectOut): string {
  return routePath({ name: project.onboarding_completed ? 'workspace' : 'onboarding', projectId: project.id })
}

export function App() {
  const [route, go] = useRoute()
  const [sessionUser, setSessionUser] = useState<Profile | null>(null)
  const [authLoading, setAuthLoading] = useState(() => accountApi.hasToken())
  const [authError, setAuthError] = useState('')
  const [authEpoch, setAuthEpoch] = useState(0)
  const [loaded, setLoaded] = useState<ProjectLoad>()
  const [demoBusy, setDemoBusy] = useState(false)
  const [demoError, setDemoError] = useState('')

  const sessionUserRef = useRef(sessionUser)
  sessionUserRef.current = sessionUser

  const clearSession = useCallback(() => {
    try {
      accountApi.clearSession()
    } finally {
      setSessionUser(null)
      setAuthLoading(false)
      setAuthError('')
      setLoaded(undefined)
      go('/login', { replace: true })
    }
  }, [go])

  const handleUnauthorized = useCallback(
    (failedToken: string | null) => {
      const currentToken = getAccessToken()
      if (currentToken && failedToken && currentToken !== failedToken) {
        setSessionUser(null)
        setAuthLoading(true)
        setAuthError('')
        setLoaded(undefined)
        setAuthEpoch(epoch => epoch + 1)
        return
      }
      clearSession()
    },
    [clearSession],
  )

  useEffect(() => {
    setUnauthorizedHandler(handleUnauthorized)
    return () => setUnauthorizedHandler(null)
  }, [handleUnauthorized])

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== null && event.key !== TOKEN_STORAGE_KEY) return
      const nextToken = event.key === null ? null : event.newValue?.trim() || null
      if (!nextToken) {
        accountApi.clearSession()
        setSessionUser(null)
        setAuthLoading(false)
        setAuthError('')
        setLoaded(undefined)
        go('/login', { replace: true })
        return
      }
      setSessionUser(null)
      setAuthLoading(true)
      setAuthError('')
      setLoaded(undefined)
      setAuthEpoch(epoch => epoch + 1)
    }

    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [go])

  useEffect(() => {
    if (!accountApi.hasToken()) {
      setSessionUser(null)
      setAuthLoading(false)
      setAuthError('')
      return
    }
    if (sessionUserRef.current) {
      setAuthLoading(false)
      return
    }

    const controller = new AbortController()
    setAuthLoading(true)
    setAuthError('')

    void accountApi
      .me(controller.signal)
      .then(user => {
        if (controller.signal.aborted) return
        setSessionUser(user)
        setAuthLoading(false)
        setAuthError('')
      })
      .catch(error => {
        if (controller.signal.aborted) return
        if (error instanceof ApiError && error.status === 401) return
        setAuthError(errorMessage(error, 'Не удалось проверить авторизацию.'))
        setAuthLoading(false)
      })

    return () => controller.abort()
  }, [authEpoch])

  const projectId = 'projectId' in route ? route.projectId : undefined
  const userId = sessionUser?.id
  const routeName = route.name
  const authRoute = routeName === 'login' || routeName === 'register'
  const loadKey = JSON.stringify([userId, routeName, projectId])
  const result = loaded?.key === loadKey ? loaded : undefined
  const project = result?.projects[0]

  const redirect =
    authLoading || authError
      ? null
      : !sessionUser && !authRoute && routeName !== 'legal' && routeName !== 'help' && routeName !== 'unknown' && routeName !== 'invite'
        ? '/login'
        : sessionUser && (routeName === 'home' || routeName === 'login')
          ? '/projects'
          : routeName === 'workspace' && project && !project.onboarding_completed
            ? projectPath(project)
            : routeName === 'onboarding' && project && project.onboarding_completed
              ? projectPath(project)
              : null

  useEffect(() => {
    if (!userId || (routeName !== 'projects' && !projectId)) return
    const controller = new AbortController()

    async function load() {
      try {
        const projects = projectId
          ? [await projectApi.getProject(projectId, controller.signal)]
          : await projectApi.listProjects(controller.signal)
        if (!controller.signal.aborted) {
          setLoaded({ key: loadKey, projects, error: '' })
        }
      } catch (error) {
        if (controller.signal.aborted) return
        if (error instanceof ApiError && error.status === 401) return
        setLoaded({
          key: loadKey,
          projects: [],
          error: errorMessage(error, 'Не удалось загрузить проекты.'),
          notFound: error instanceof ApiError && error.status === 404,
          status: error instanceof ApiError ? error.status : undefined,
        })
      }
    }

    void load()
    return () => controller.abort()
  }, [userId, routeName, projectId, loadKey])

  useEffect(() => {
    const timeouts = new Map<Element, number>()
    function showScrollbar(event: Event) {
      const scroller = event.target === document ? document.scrollingElement : event.target
      if (!(scroller instanceof Element)) return

      window.clearTimeout(timeouts.get(scroller))
      scroller.setAttribute('data-scrolling', '')
      timeouts.set(
        scroller,
        window.setTimeout(() => {
          scroller.removeAttribute('data-scrolling')
          timeouts.delete(scroller)
        }, 650),
      )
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
    const projectError =
      projectId && result && !project ? (result.notFound ? 'not-found' : 'error') : undefined
    applyDocumentSeo(resolveRouteSeo(route, { projectError }))
  }, [route, projectId, result, project])

  function completeAuthentication(next: AuthTokenResponse) {
    setSessionUser(next.user)
    setAuthLoading(false)
    setAuthError('')
    setLoaded(undefined)
    if (route.name !== 'invite') go('/projects', { replace: true })
  }

  function handleProfileChange(next: AuthTokenResponse) {
    setSessionUser(next.user)
  }

  function handleAccountDeleted() {
    clearSession()
  }

  function openProjects() {
    go('/projects')
  }

  async function openDemo() {
    if (demoBusy) return
    setDemoBusy(true)
    setDemoError('')
    try {
      const demo = await apiRequest<ProjectOut>('/projects/demo', { method: 'POST' })
      go(projectPath(demo))
    } catch (reason) {
      setDemoError(errorMessage(reason, 'Не удалось открыть демонстрационный проект.'))
    } finally { setDemoBusy(false) }
  }

  function projectLink(path: string, label: string, className = 'text-button') {
    return (
      <a
        className={className}
        href={path}
        onClick={event => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          go(path)
        }}
      >
        {label}
      </a>
    )
  }

  const headerProps = sessionUser ? {
    profile: sessionUser,
    onProjects: openProjects,
    onLogout: clearSession,
    onProfileChange: handleProfileChange,
    onAccountDeleted: handleAccountDeleted,
  } : {}

  const supportFallback = (
    <SupportPageLayout {...headerProps}>
      <section className="project-card support-card">
        <p className="support-status" role="status">Загрузка…</p>
      </section>
    </SupportPageLayout>
  )

  if (redirect) return null
  if (route.name === 'legal') return <LegalPage {...headerProps} document={route.document} />
  if (route.name === 'help') return <Help {...headerProps} />
  if (route.name === 'unknown') return <ErrorPage code={404} />
  if (route.name === 'login') return <Login onComplete={completeAuthentication} />
  if (route.name === 'register') return <Registration profile={sessionUser} onComplete={completeAuthentication} />
  if (route.name === 'invite' && !authLoading && !authError) {
    if (!sessionUser && /^[A-Za-z0-9_-]{43}$/.test(route.token)) return <Login onComplete={completeAuthentication} />
    return <ProjectInvite key={route.token} token={route.token} onJoin={item => go(projectPath(item), { replace: true })} />
  }

  if (authLoading) {
    return (
      <div className="project-page">
        <SkipLink />
        <AppHeader />
        <main className="project-main" id="main-content" tabIndex={-1}>
          <section className="project-card" aria-label="Загрузка">
            <p role="status">Проверка сессии…</p>
          </section>
        </main>
      </div>
    )
  }

  if (authError && !sessionUser) {
    return (
      <div className="project-page">
        <SkipLink />
        <AppHeader />
        <main className="project-main" id="main-content" tabIndex={-1}>
          <section className="project-card" aria-labelledby="auth-error-title">
            <h1 id="auth-error-title">Не удалось загрузить профиль</h1>
            <p className="field-error" role="alert">{authError}</p>
            <div className="projects-actions">
              <button
                type="button"
                className="primary-button"
                onClick={() => {
                  setAuthLoading(true)
                  setAuthError('')
                  setAuthEpoch(epoch => epoch + 1)
                }}
              >
                Повторить
              </button>
              <button type="button" className="text-button" onClick={clearSession}>
                Выйти
              </button>
            </div>
          </section>
        </main>
      </div>
    )
  }

  if (!sessionUser) return null
  if (route.name === 'search') return <Suspense fallback={supportFallback}><Search {...headerProps} /></Suspense>
  if (route.name === 'notifications') return <Suspense fallback={supportFallback}><Notifications {...headerProps} /></Suspense>
  if (result?.notFound) return <ErrorPage code={404} />
  if (result?.status && result.status >= 500) {
    return <ErrorPage code={result.status === 500 ? 500 : 503} retry={() => window.location.reload()} />
  }
  if (route.name === 'admin') {
    return sessionUser.is_admin
      ? <Suspense fallback={supportFallback}><Admin {...headerProps} /></Suspense>
      : (
        <SupportPageLayout {...headerProps}>
          <section className="project-card support-card" aria-labelledby="admin-forbidden-title">
            <BackLink href="/projects" label="К проектам" />
            <h1 id="admin-forbidden-title">Доступ ограничен</h1>
            <p className="support-alert" role="alert">Требуются права администратора.</p>
          </section>
        </SupportPageLayout>
      )
  }

  if (route.name === 'projects' || (projectId && !project)) {
    return (
      <div className="project-page">
        <SkipLink />
        <AppHeader
          profile={sessionUser}
          onLogout={clearSession}
          onProfileChange={handleProfileChange}
          onAccountDeleted={handleAccountDeleted}
        />
        <main className="project-main" id="main-content" tabIndex={-1}>
          <section className="project-card projects-card" aria-labelledby="projects-title">
            <header className="projects-header-row">
              <h1 id="projects-title">Проекты</h1>
              <div className="projects-actions project-action-row">
                {route.name === 'projects'
                  ? projectLink('/projects/new', 'Создать проект', 'primary-button')
                  : projectLink('/projects', 'К списку проектов')}
                {route.name === 'projects' && (
                  <button
                    className="projects-demo-btn"
                    type="button"
                    disabled={demoBusy}
                    onClick={() => void openDemo()}
                  >
                    {demoBusy ? 'Открываем…' : 'Открыть демопроект'}
                  </button>
                )}
              </div>
            </header>
            {route.name === 'projects' && (
              <p className="projects-demo-hint">
                Демопроект создаёт готовый пример для знакомства с сервисом.
              </p>
            )}
            {demoError && <p className="field-error" role="alert">{demoError}</p>}
            {!result ? (
              <p role="status">Загрузка…</p>
            ) : result.error ? (
              <p className="field-error" role="alert">{result.error}</p>
            ) : (
              <div className="projects-list">
                {result.projects.map(item => (
                  <a
                    key={item.id}
                    href={projectPath(item)}
                    className="projects-item"
                    onClick={event => {
                      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
                      event.preventDefault()
                      go(projectPath(item))
                    }}
                  >
                    <span className="projects-item-copy">
                      <strong>{item.title}</strong>
                      {item.description.trim() && <small>{item.description}</small>}
                    </span>
                    <span className="projects-item-status">
                      <span
                        className={
                          item.onboarding_completed
                            ? 'projects-status-badge projects-status-badge--active'
                            : 'projects-status-badge projects-status-badge--onboarding'
                        }
                      >
                        {item.onboarding_completed ? 'Рабочая область' : 'Онбординг'}
                      </span>
                      <time dateTime={item.updated_at}>{new Date(item.updated_at).toLocaleString('ru-RU', {
                        dateStyle: 'short', timeStyle: 'short',
                      })}</time>
                    </span>
                  </a>
                ))}
                {!result.projects.length && (
                  <div className="projects-empty">
                    <p className="projects-empty-title">Проектов пока нет</p>
                    <p className="projects-empty-copy">
                      Создайте новый проект с нуля или откройте готовый демопроект, чтобы познакомиться с интерфейсом.
                    </p>
                  </div>
                )}
              </div>
            )}
          </section>
        </main>
      </div>
    )
  }

  if (route.name === 'project-new') {
    return (
      <ProjectCreation
        profile={sessionUser}
        onProjects={openProjects}
        onLogout={clearSession}
        onProfileChange={handleProfileChange}
        onAccountDeleted={handleAccountDeleted}
        onBack={openProjects}
        onComplete={item => go(projectPath(item))}
      />
    )
  }

  if (route.name === 'onboarding' && project) {
    return (
      <Onboarding
        key={project.id}
        profile={sessionUser}
        project={project}
        onProjects={openProjects}
        onLogout={clearSession}
        onProfileChange={handleProfileChange}
        onAccountDeleted={handleAccountDeleted}
        onBack={openProjects}
        onComplete={updatedProject => {
          setLoaded({
            key: JSON.stringify([userId, 'workspace', updatedProject.id]),
            projects: [updatedProject],
            error: '',
          })
          go(routePath({ name: 'workspace', projectId: updatedProject.id }))
        }}
      />
    )
  }

  if (route.name === 'export' && project) {
    return <Suspense fallback={supportFallback}><ProjectExport {...headerProps} key={project.id} project={project} /></Suspense>
  }

  if (route.name === 'workspace' && project) {
    return (
      <Suspense
        fallback={
          <div className="project-page">
            <SkipLink />
            <AppHeader
              profile={sessionUser}
              onProjects={openProjects}
              onLogout={clearSession}
              onProfileChange={handleProfileChange}
              onAccountDeleted={handleAccountDeleted}
            />
            <main className="project-main" id="main-content" tabIndex={-1}>
              <section className="project-card" aria-label="Загрузка рабочего пространства">
                <p role="status">Загрузка рабочего пространства…</p>
              </section>
            </main>
          </div>
        }
      >
        <Workspace
          key={`${sessionUser.id}:${project.id}`}
          profile={sessionUser}
          project={project}
          onProjects={openProjects}
          onLogout={clearSession}
          onProfileChange={handleProfileChange}
          onAccountDeleted={handleAccountDeleted}
          onSelectProject={item => go(projectPath(item))}
          onCreateProject={() => go('/projects/new')}
          onProjectUpdated={updated => {
            setLoaded(current =>
              current?.key === loadKey
                ? { ...current, projects: current.projects.map(p => (p.id === updated.id ? updated : p)) }
                : current,
            )
          }}
        />
      </Suspense>
    )
  }

  return null
}
