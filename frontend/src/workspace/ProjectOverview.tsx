import { useState, type FormEvent } from 'react'
import { MAX_PROJECT_MEMBERS, RECOMMENDED_TEAM_MIN } from '../api/members'
import {
  OVERVIEW_STATUS_LABELS,
  getRecommendedStepCopy,
  moduleKeyToToolId,
  projectDescriptionLimit,
  type Project,
} from '../api/projects'
import { errorMessage } from '../api/client'
import type { ArtifactModule, ProjectMemberOut, ProjectOverviewOut, ProjectUpdate } from '../api/types'
import { Field, PrimaryButton } from '../ui'
import { Icon } from './Icon'
import { ArtifactHistory } from './ArtifactHistory'
import type { ToolId } from './panels'
import './projectOverview.css'

type Props = {
  project: Project
  members: ProjectMemberOut[]
  overview: ProjectOverviewOut
  onOpenTeam: () => void
  onOpen: (tool: ToolId) => void
  onOpenTrainer?: () => void
  onSave: (project: ProjectUpdate) => Promise<void>
  onRestore?: (module: ArtifactModule, version: number, expected: number) => Promise<void>
}

export function ProjectOverview({ project, members, overview, onOpenTeam, onOpen, onOpenTrainer, onSave, onRestore }: Props) {
  const [draft, setDraft] = useState<Project | null>(null)
  const [saving, setSaving] = useState(false)
  const [nameError, setNameError] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)

  const stepCopy = getRecommendedStepCopy(overview)
  const modules = overview.phases.flatMap(phase => phase.modules)
  const completed = overview.phases.reduce((count, phase) => count + phase.done, 0)
  const review = modules.filter(module => module.needs_review)

  function handleRecommendedAction() {
    if (stepCopy.isTrainer && onOpenTrainer) {
      onOpenTrainer()
      return
    }
    onOpen(stepCopy.toolId)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft || saving) return
    if (!draft.title.trim()) {
      setNameError(true)
      document.getElementById('overview-project-name')?.focus()
      return
    }

    setSaving(true)
    setSaveError('')
    try {
      await onSave({ title: draft.title, description: draft.description })
      setDraft(null)
    } catch (error) {
      setSaveError(errorMessage(error, 'Не удалось сохранить проект.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="project-overview">
      <header className="overview-header">
        <span className="overview-project-icon" aria-hidden="true"><Icon name="overview-folder" /></span>
        <div className="overview-project-copy">
          <h1>{project.title}</h1>
          <p>{project.description.trim() || 'Добавьте краткое описание проекта'}</p>
        </div>
        <button type="button" className="overview-secondary" aria-expanded={Boolean(draft)}
          onClick={() => {
            setNameError(false)
            setSaveError('')
            setDraft({ ...project })
          }} disabled={Boolean(draft)}>Редактировать</button>
      </header>
      <div className="projects-actions">
        {onRestore && <button className="overview-secondary" type="button" onClick={() => setHistoryOpen(true)}>История изменений</button>}
        <a className="text-button" target="_blank" rel="noopener" href={`/projects/${encodeURIComponent(project.id)}/export`}>Экспорт проекта</a>
      </div>
      {historyOpen && onRestore && <ArtifactHistory projectId={project.id} onRestore={onRestore} onClose={() => setHistoryOpen(false)} />}
      <section className="overview-team-strip" aria-label="Готовность проекта">
        <div className="overview-team-info">
          <strong>Готовность проекта</strong>
          <span>Заполнено {completed} из {modules.length} разделов.</span>
          {review.length
            ? <span>Требуют проверки: {review.map(module => module.title).join(', ')}.</span>
            : <span>Качество заполненных разделов проверяет команда.</span>}
        </div>
      </section>
      {draft && (
        <form className="overview-edit" onSubmit={save} noValidate aria-label="Редактирование проекта">
          <fieldset className="form-fieldset form-fieldset--stack" disabled={saving}>
            <Field id="overview-project-name" label="Название проекта" value={draft.title} required maxLength={200}
              error={nameError ? 'Введите название проекта.' : undefined}
              onChange={event => {
                setNameError(false)
                setDraft({ ...draft, title: event.target.value })
              }} />
            <div className="project-description">
              <label htmlFor="overview-project-description">Описание</label>
              <textarea id="overview-project-description" maxLength={projectDescriptionLimit}
                value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} />
            </div>
          </fieldset>
          <div className="overview-edit-actions">
            <button type="button" className="overview-secondary" disabled={saving} onClick={() => setDraft(null)}>Отмена</button>
            <PrimaryButton type="submit" disabled={saving} aria-busy={saving}>{saving ? 'Сохраняем…' : 'Сохранить'}</PrimaryButton>
          </div>
          {saveError && <p className="field-error" role="alert">{saveError}</p>}
        </form>
      )}
      <section className="overview-team-strip" aria-label="Команда проекта">
        <div className="overview-team-info">
          <strong>Команда проекта</strong>
          <span className="overview-team-count">
            {members.length} / {MAX_PROJECT_MEMBERS} чел.
          </span>
          <span className="overview-team-names">
            {members.map(member => member.name).join(', ')}
          </span>
          {members.length < RECOMMENDED_TEAM_MIN && (
            <small>Для командной работы рекомендуется {RECOMMENDED_TEAM_MIN}–{MAX_PROJECT_MEMBERS} участников. Сейчас в проекте {members.length}.</small>
          )}
        </div>
        <button type="button" className="overview-secondary" onClick={onOpenTeam}>
          Участники
        </button>
      </section>
      <section className="overview-recommendation" aria-labelledby="overview-next-step">
        <span className="overview-step-icon" aria-hidden="true"><Icon name="overview-recommendation" /></span>
        <div className="overview-step-copy">
          <p>Рекомендованный шаг</p>
          <h2 id="overview-next-step">{stepCopy.title}</h2>
          <p>{stepCopy.hint}</p>
        </div>
        <PrimaryButton type="button" onClick={handleRecommendedAction}>
          {stepCopy.ctaLabel} <Icon name="overview-arrow" />
        </PrimaryButton>
      </section>
      <section className="overview-route" aria-labelledby="overview-route-title">
        <h2 id="overview-route-title">Маршрут проекта</h2>
        {overview.phases.map(phase => {
          const ratio = phase.total > 0 ? Math.max(0, Math.min(1, phase.done / phase.total)) : 0
          return (
            <section className="overview-phase" key={phase.key}>
              <header>
                <h3>{phase.title}</h3>
                <span className="overview-progress">
                  {phase.done} из {phase.total}
                  <span className="overview-progress-track" aria-hidden="true">
                    <span
                      className="overview-progress-fill"
                      style={{ transform: `scaleX(${ratio})` }}
                    />
                  </span>
                </span>
              </header>
              {phase.modules.map(mod => {
                const toolId = moduleKeyToToolId(mod.key)
                return (
                  <button
                    type="button"
                    className="overview-route-item"
                    key={mod.key}
                    onClick={() => toolId && onOpen(toolId)}
                  >
                    <span className="overview-tool-name">
                      <Icon name={`route-${toolId ?? mod.key}`} />
                      <span>{mod.title}</span>
                    </span>
                    <span className="overview-tool-meta">
                      {mod.needs_review ? (
                        <span className="overview-review-badge">Нужно пересмотреть</span>
                      ) : null}
                      <span className={`overview-status-badge overview-status-badge--${mod.status}`}>
                        {OVERVIEW_STATUS_LABELS[mod.status]}
                      </span>
                      <span className="overview-tool-chevron" aria-hidden="true">›</span>
                    </span>
                  </button>
                )
              })}
            </section>
          )
        })}
      </section>
    </div>
  )
}
