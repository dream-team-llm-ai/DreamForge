import { useEffect, useState } from 'react'
import { accountApi, type Profile } from './api/mockAccount'
import { ProjectCreation } from './ProjectCreation'
import { Registration } from './Registration'
import { Login } from './Login'
import { Onboarding } from './Onboarding'
import { projectApi } from './api/mockProject'
import { onboardingApi } from './api/mockOnboarding'
import { Workspace } from './workspace/Workspace'

type Screen = 'registration' | 'login' | 'project' | 'onboarding' | 'workspace'

const titles: Record<Screen, string> = {
  registration: 'Регистрация',
  login: 'Вход',
  project: 'Создание проекта',
  onboarding: 'Онбординг',
  workspace: 'ИИ-тренер',
}

function authScreen() {
  if (location.hash === '#login') return 'login'
  if (location.hash === '#register') return 'registration'
  return undefined
}

function projectScreen(profile: Profile): Screen {
  if (!projectApi.readProject(profile.email)) return 'project'
  return onboardingApi.readDraft(profile.email).completed ? 'workspace' : 'onboarding'
}

export function App() {
  const [profile, setProfile] = useState(accountApi.readProfile)
  const [screen, setScreen] = useState<Screen>(() => authScreen() ?? (profile ? projectScreen(profile) : 'registration'))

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
    function syncAuthScreen() {
      setScreen(authScreen() ?? (profile ? projectScreen(profile) : 'registration'))
    }

    window.addEventListener('hashchange', syncAuthScreen)
    return () => window.removeEventListener('hashchange', syncAuthScreen)
  }, [profile])

  useEffect(() => {
    document.title = `${titles[screen]} · DreamForge`
  }, [screen])

  function completeAuthentication(nextProfile: Profile) {
    if (authScreen()) history.replaceState(history.state, '', location.pathname + location.search)
    setProfile(nextProfile)
    setScreen(projectScreen(nextProfile))
  }

  if (screen === 'login') return <Login onComplete={completeAuthentication} />

  if (profile && screen === 'project') {
    return <ProjectCreation profile={profile} onBack={() => setScreen('registration')}
      onComplete={() => setScreen('onboarding')} />
  }

  if (profile && screen === 'onboarding') {
    return <Onboarding profile={profile} onBack={() => setScreen('project')}
      onComplete={() => setScreen('workspace')} />
  }

  if (profile && screen === 'workspace') {
    const project = projectApi.readProject(profile.email)
    if (project) return <Workspace profile={profile} project={project} />
  }

  return <Registration profile={profile} onComplete={completeAuthentication} />
}
