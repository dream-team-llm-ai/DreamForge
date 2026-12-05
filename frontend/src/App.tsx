import { useEffect, useState } from 'react'
import { accountApi, type Profile } from './api/mockAccount'
import { ProjectCreation } from './ProjectCreation'
import { Registration } from './Registration'
import { Onboarding } from './Onboarding'
import { projectApi } from './api/mockProject'
import { onboardingApi } from './api/mockOnboarding'
import { Workspace } from './workspace/Workspace'

type Screen = 'registration' | 'project' | 'onboarding' | 'workspace'

const titles: Record<Screen, string> = {
  registration: 'Регистрация',
  project: 'Создание проекта',
  onboarding: 'Онбординг',
  workspace: 'ИИ-тренер',
}

function projectScreen(profile: Profile): Screen {
  if (!projectApi.readProject(profile.email)) return 'project'
  return onboardingApi.readDraft(profile.email).completed ? 'workspace' : 'onboarding'
}

export function App() {
  const [profile, setProfile] = useState(accountApi.readProfile)
  const [screen, setScreen] = useState<Screen>(() => profile ? projectScreen(profile) : 'registration')

  useEffect(() => {
    document.title = `${titles[screen]} · DreamForge`
  }, [screen])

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

  return <Registration profile={profile} onComplete={nextProfile => {
    setProfile(nextProfile)
    setScreen(projectScreen(nextProfile))
  }} />
}
