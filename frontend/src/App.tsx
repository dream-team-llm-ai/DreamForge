import { useEffect, useState } from 'react'
import { accountApi, type Profile } from './api/mockAccount'
import { ProjectCreation } from './ProjectCreation'
import { Registration } from './Registration'
import { Login } from './Login'
import { Onboarding } from './Onboarding'
import { projectApi } from './api/mockProject'
import { onboardingApi } from './api/mockOnboarding'
import { Workspace } from './workspace/Workspace'
import { routePath, useRoute, type Route } from './router'
import { AppHeader, PrimaryButton, SkipLink } from './ui'

const defaultProjectId = 'default'
const signedOutKey = 'dreamforge.signedOut.v1'

const titles: Record<Route['name'], string> = {
  register: 'Регистрация',
  login: 'Вход',
  projects: 'Проекты',
  'project-new': 'Создание проекта',
  onboarding: 'Онбординг',
  workspace: 'ИИ-тренер',
  unknown: 'DreamForge',
}

function readSignedOut(): boolean {
  try {
    return localStorage.getItem(signedOutKey) === '1'
  } catch {
    return false
  }
}

function writeSignedOut(value: boolean) {
  try {
    if (value) localStorage.setItem(signedOutKey, '1')
    else localStorage.removeItem(signedOutKey)
  } catch {
    // Ignore storage restriction errors in localStorage.
  }
}

function defaultProjectPath(email: string): string {
  if (!projectApi.readProject(email)) return '/projects/new'
  return onboardingApi.readDraft(email).completed
    ? routePath({ name: 'workspace', projectId: defaultProjectId })
    : routePath({ name: 'onboarding', projectId: defaultProjectId })
}

function resolveRedirect(route: Route, profile: Profile | null): string | null {
  if (!profile) {
    if (route.name === 'login' || route.name === 'register') return null
    return accountApi.readProfile() ? '/login' : '/register'
  }

  const project = projectApi.readProject(profile.email)
  const onboardingDone = project ? onboardingApi.readDraft(profile.email).completed : false

  if (route.name === 'unknown') return defaultProjectPath(profile.email)
  if (route.name === 'project-new' && project) return '/projects'
  if (route.name === 'onboarding') {
    if (!project) return '/projects/new'
    if (route.projectId !== defaultProjectId) return routePath({ name: 'onboarding', projectId: defaultProjectId })
  }
  if (route.name === 'workspace') {
    if (!project) return '/projects/new'
    if (!onboardingDone) return routePath({ name: 'onboarding', projectId: defaultProjectId })
    if (route.projectId !== defaultProjectId) return routePath({ name: 'workspace', projectId: defaultProjectId })
  }
  return null
}

export function App() {
  const [route, go] = useRoute()
  const [profile, setProfile] = useState<Profile | null>(() => (readSignedOut() ? null : accountApi.readProfile()))
  const redirect = resolveRedirect(route, profile)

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
    document.title = `${titles[route.name]} · DreamForge`
  }, [route.name])

  function completeAuthentication(nextProfile: Profile) {
    writeSignedOut(false)
    setProfile(nextProfile)
    go(defaultProjectPath(nextProfile.email), { replace: true })
  }

  function logout() {
    writeSignedOut(true)
    setProfile(null)
    go('/login')
  }

  function openProjects() {
    go('/projects')
  }

  if (redirect) return null
  if (route.name === 'login') return <Login onComplete={completeAuthentication} />
  if (route.name === 'register') return <Registration profile={profile} onComplete={completeAuthentication} />
  if (!profile) return <Registration profile={null} onComplete={completeAuthentication} />

  const project = projectApi.readProject(profile.email)

  if (route.name === 'projects') {
    const onboardingDone = project ? onboardingApi.readDraft(profile.email).completed : false
    const target = onboardingDone
      ? routePath({ name: 'workspace', projectId: defaultProjectId })
      : routePath({ name: 'onboarding', projectId: defaultProjectId })

    return (
      <div className="project-page">
        <SkipLink />
        <AppHeader profile={profile} onLogout={logout} />
        <main className="project-main" id="main-content" tabIndex={-1}>
          <section className="project-card" aria-labelledby="projects-title">
            <h1 id="projects-title">Проекты</h1>
            <p className="project-intro">Выберите проект для работы или создайте новый.</p>
            <div className="projects-list">
              {project ? (
                <button type="button" className="projects-item" onClick={() => go(target)}>
                  <span className="projects-item-copy">
                    <strong>{project.name}</strong>
                    {project.description.trim() && <small>{project.description}</small>}
                  </span>
                  <span className="projects-item-status">
                    {onboardingDone ? 'Открыть' : 'Завершить онбординг'}
                  </span>
                </button>
              ) : (
                <p className="project-intro">Проектов пока нет.</p>
              )}
            </div>
            {!project && (
              <div className="projects-actions">
                <PrimaryButton type="button" onClick={() => go('/projects/new')}>Создать проект</PrimaryButton>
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
        profile={profile}
        onProjects={openProjects}
        onLogout={logout}
        onBack={() => go('/projects')}
        onComplete={() => go(routePath({ name: 'onboarding', projectId: defaultProjectId }))}
      />
    )
  }

  if (route.name === 'onboarding') {
    return (
      <Onboarding
        profile={profile}
        onProjects={openProjects}
        onLogout={logout}
        onBack={() => go('/projects')}
        onComplete={() => go(routePath({ name: 'workspace', projectId: defaultProjectId }))}
      />
    )
  }

  if (route.name === 'workspace' && project) {
    return <Workspace profile={profile} project={project} onProjects={openProjects} onLogout={logout} />
  }

  return null
}
