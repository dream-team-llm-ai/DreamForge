import { useEffect, useState } from 'react'
import { accountApi, type Profile } from './api/mockAccount'
import { ProjectCreation } from './ProjectCreation'
import { Registration } from './Registration'

export function App() {
  const [profile, setProfile] = useState(accountApi.readProfile)
  const [showRegistration, setShowRegistration] = useState(!profile)
  const projectScreen = profile && !showRegistration

  useEffect(() => {
    document.title = projectScreen ? 'Создание проекта · DreamForge' : 'Регистрация · DreamForge'
  }, [projectScreen])

  if (projectScreen) {
    return <ProjectCreation profile={profile} onBack={() => setShowRegistration(true)} />
  }

  function continueToProject(nextProfile: Profile) {
    setProfile(nextProfile)
    setShowRegistration(false)
  }

  return <Registration profile={profile} onComplete={continueToProject} />
}
