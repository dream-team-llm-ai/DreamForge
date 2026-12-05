import { useEffect, useState } from 'react'
import { accountApi, type Profile } from './api/mockAccount'
import { ProjectCreation } from './ProjectCreation'
import { Registration } from './Registration'
import { Onboarding } from './Onboarding'
import { projectApi } from './api/mockProject'

type Screen = 'registration' | 'project' | 'onboarding'

const titles: Record<Screen, string> = {
  registration: 'Регистрация',
  project: 'Создание проекта',
  onboarding: 'Онбординг',
}

function projectScreen(profile: Profile): Screen {
  return projectApi.readProject(profile.email) ? 'onboarding' : 'project'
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
    return <Onboarding profile={profile} onBack={() => setScreen('project')} />
  }

  return <Registration profile={profile} onComplete={nextProfile => {
    setProfile(nextProfile)
    setScreen(projectScreen(nextProfile))
  }} />
}
