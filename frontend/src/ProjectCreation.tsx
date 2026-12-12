import { useState, type FormEvent } from 'react'
import routeIcon from '../project-route.svg'
import workspaceIcon from '../project-workspace.svg'
import trainerIcon from '../project-trainer.svg'
import type { Profile } from './api/mockAccount'
import { projectApi, projectDescriptionLimit } from './api/mockProject'
import { errorMessage, MockApiError } from './api/mockStorage'
import type { AuthTokenResponse, ProjectOut } from './api/types'
import { AppHeader, BackButton, Field, PrimaryButton, SkipLink } from './ui'

const benefits = [
  ['Персональный маршрут', 'План работы над проектом с учётом вашего опыта.', routeIcon],
  ['Рабочее пространство', 'Все инструменты продуктовой разработки в одном месте.', workspaceIcon],
  ['ИИ-тренер', 'Помощь на каждом этапе создания продукта.', trainerIcon],
]

type ProjectCreationProps = {
  profile: Profile
  onBack: () => void
  onComplete: (project: ProjectOut) => void
  onProjects?: () => void
  onLogout?: () => void
  onProfileChange?: (next: AuthTokenResponse) => void
  onAccountDeleted?: () => void
  onUnauthorized?: () => void
}

export function ProjectCreation({
  profile,
  onBack,
  onComplete,
  onProjects,
  onLogout,
  onProfileChange,
  onAccountDeleted,
  onUnauthorized,
}: ProjectCreationProps) {
  const [project, setProject] = useState({
    name: '',
    description: '',
  })
  const [submitted, setSubmitted] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const nameError = submitted && !project.name.trim() ? 'Введите название проекта.' : undefined

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return

    setSubmitted(true)
    setNotice('')
    if (!project.name.trim()) {
      document.getElementById('project-name')?.focus()
      return
    }

    setSaving(true)
    try {
      onComplete(await projectApi.createProject(profile.id, { title: project.name, description: project.description }))
    } catch (error) {
      if (error instanceof MockApiError && error.status === 401) (onUnauthorized ?? onLogout)?.()
      else setNotice(errorMessage(error, 'Не удалось сохранить проект в этом браузере.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="project-page">
      <SkipLink />
      <AppHeader
        profile={profile}
        onProjects={onProjects}
        onLogout={onLogout}
        onProfileChange={onProfileChange}
        onAccountDeleted={onAccountDeleted}
      />
      <main className="project-main" id="main-content" tabIndex={-1}>
        <div className="project-layout">
          <section className="project-card" aria-labelledby="project-title">
            <h1 id="project-title">Создайте проект</h1>
            <p className="project-intro">Укажите название и при желании добавьте краткое описание проекта.</p>
            <form className="project-form" noValidate onSubmit={submit}>
              <Field id="project-name" name="projectName" label="Название проекта" required maxLength={200}
                placeholder="Введите название проекта" value={project.name} error={nameError}
                onChange={event => {
                  setProject({ ...project, name: event.target.value })
                  setNotice('')
                }} />
              <div className="project-description">
                <div className="project-description-label">
                  <label htmlFor="project-description">Описание</label>
                  <span id="project-description-optional">необязательно</span>
                </div>
                <textarea id="project-description" name="projectDescription" maxLength={projectDescriptionLimit}
                  aria-describedby="project-description-optional project-description-count"
                  placeholder="Кратко опишите идею вашего проекта" value={project.description}
                  onChange={event => {
                    setProject({ ...project, description: event.target.value })
                    setNotice('')
                  }} />
                <span className="project-counter" id="project-description-count">
                  {project.description.length} / {projectDescriptionLimit}
                </span>
              </div>
              <div className="project-actions">
                <BackButton onClick={onBack} />
                <PrimaryButton type="submit" disabled={saving} aria-busy={saving}>{saving ? 'Создаём…' : 'Создать проект'}</PrimaryButton>
              </div>
              {notice && <p className="project-notice field-error" role="alert">{notice}</p>}
            </form>
          </section>
          <aside className="project-benefits" aria-labelledby="project-benefits-title">
            <h2 id="project-benefits-title">Что вас ждёт</h2>
            <ul>
              {benefits.map(([title, detail, icon]) => (
                <li key={title}>
                  <div className="project-benefit-icon"><img src={icon} alt="" aria-hidden="true" /></div>
                  <div>
                    <p>{title}</p>
                    <p className="project-benefit-detail">{detail}</p>
                  </div>
                </li>
              ))}
            </ul>
          </aside>
        </div>
      </main>
    </div>
  )
}
