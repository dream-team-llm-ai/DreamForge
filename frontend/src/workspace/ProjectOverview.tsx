import { useState, type FormEvent } from 'react'
import { MAX_PROJECT_MEMBERS } from '../api/mockMembers'
import { projectDescriptionLimit, type Project } from '../api/mockProject'
import type { ProjectMemberOut } from '../api/types'
import { Field, PrimaryButton } from '../ui'
import { Icon } from './Icon'
import type { ToolId } from './panels'
import { groups, tools } from './tools'
import './projectOverview.css'

type Props = {
  project: Project
  members: ProjectMemberOut[]
  onOpenTeam: () => void
  onOpen: (tool: ToolId) => void
  onSave: (project: Project) => Promise<void>
}

export function ProjectOverview({ project, members, onOpenTeam, onOpen, onSave }: Props) {
  const [draft, setDraft] = useState<Project | null>(null)
  const [saving, setSaving] = useState(false)
  const [nameError, setNameError] = useState(false)
  const [saveError, setSaveError] = useState(false)

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft || saving) return
    if (!draft.name.trim()) {
      setNameError(true)
      document.getElementById('overview-project-name')?.focus()
      return
    }

    setSaving(true)
    setSaveError(false)
    try {
      await onSave(draft)
      setDraft(null)
    } catch {
      setSaveError(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="project-overview">
      <header className="overview-header">
        <span className="overview-project-icon" aria-hidden="true"><Icon name="overview-folder" /></span>
        <div className="overview-project-copy">
          <h1>{project.name}</h1>
          <p>{project.description.trim() || 'Добавьте краткое описание проекта'}</p>
        </div>
        <button type="button" className="overview-secondary" aria-expanded={Boolean(draft)}
          onClick={() => {
            setNameError(false)
            setSaveError(false)
            setDraft({ ...project })
          }} disabled={Boolean(draft)}>Редактировать</button>
      </header>
      {draft && (
        <form className="overview-edit" onSubmit={save} noValidate aria-label="Редактирование проекта">
          <Field id="overview-project-name" label="Название проекта" value={draft.name} required
            error={nameError ? 'Введите название проекта.' : undefined}
            onChange={event => {
              setNameError(false)
              setDraft({ ...draft, name: event.target.value })
            }} />
          <div className="project-description">
            <label htmlFor="overview-project-description">Описание</label>
            <textarea id="overview-project-description" maxLength={projectDescriptionLimit}
              value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} />
          </div>
          <div className="overview-edit-actions">
            <button type="button" className="overview-secondary" disabled={saving} onClick={() => setDraft(null)}>Отмена</button>
            <PrimaryButton type="submit" disabled={saving} aria-busy={saving}>{saving ? 'Сохраняем…' : 'Сохранить'}</PrimaryButton>
          </div>
          {saveError && <p className="field-error" role="alert">Не удалось сохранить проект в этом браузере.</p>}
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
        </div>
        <button type="button" className="overview-secondary" onClick={onOpenTeam}>
          Участники
        </button>
      </section>
      <section className="overview-recommendation" aria-labelledby="overview-next-step">
        <span className="overview-step-icon" aria-hidden="true"><Icon name="overview-recommendation" /></span>
        <div className="overview-step-copy">
          <p>Рекомендованный шаг</p>
          <h2 id="overview-next-step">Сформулировать ИКР</h2>
          <p>Определите, какую ценность должен получать пользователь вашего продукта.</p>
        </div>
        <PrimaryButton type="button" onClick={() => onOpen('ikr')}>
          Открыть ИКР <Icon name="overview-arrow" />
        </PrimaryButton>
      </section>
      <section className="overview-route" aria-labelledby="overview-route-title">
        <h2 id="overview-route-title">Маршрут проекта</h2>
        {groups.map(group => (
          <section className="overview-phase" key={group.label}>
            <header>
              <h3>{group.label}</h3>
              <span className="overview-progress">
                0 из {group.items.length}
                <span className="overview-progress-track" aria-hidden="true" />
              </span>
            </header>
            {group.items.map(tool => (
              <button type="button" className="overview-route-item" key={tool} onClick={() => onOpen(tool)}>
                <span className="overview-tool-name"><Icon name={`route-${tool}`} />{tools[tool].label}</span>
                <span className="overview-tool-status">Не начато <span aria-hidden="true">›</span></span>
              </button>
            ))}
          </section>
        ))}
      </section>
    </div>
  )
}
