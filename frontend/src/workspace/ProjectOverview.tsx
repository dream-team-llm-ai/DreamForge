import { cloneElement, isValidElement, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { formatBacklogCycleTime } from '../api/backlog'
import { MAX_PROJECT_MEMBERS, RECOMMENDED_TEAM_MIN } from '../api/members'
import {
  getOverviewModuleDisplay,
  getOverviewReviewAlert,
  getRecapModuleTitle,
  getRecommendedStepCopy,
  moduleKeyToToolId,
  projectApi,
  projectDescriptionLimit,
  type Project,
} from '../api/projects'
import { errorMessage } from '../api/client'
import type {
  ArtifactModule,
  ProjectMemberOut,
  ProjectOverviewOut,
  ProjectRecapOut,
  ProjectUpdate,
  RecapTargetTool,
} from '../api/types'
import { Field, PrimaryButton } from '../ui'
import { ExternalLinkIcon } from '../ExternalLinkIcon'
import { Icon } from './Icon'
import { ArtifactHistory } from './ArtifactHistory'
import type { ToolId } from './panels'
import './projectOverview.css'

type Props = {
  project: Project
  members: ProjectMemberOut[]
  overview: ProjectOverviewOut
  recap?: ProjectRecapOut | null
  currentUserId?: string | null
  impactMap?: ReactNode
  onOpenTeam: () => void
  onOpen: (tool: ToolId) => void
  onOpenModule?: (module: string) => void
  onOpenRecapTarget?: (target: RecapTargetTool) => void
  onOpenTrainer?: () => void
  onOpenHistory?: () => void
  onSave: (project: ProjectUpdate) => Promise<void>
  onRestore?: (module: ArtifactModule, version: number, expected: number) => Promise<void>
}

export function truncateRecapNote(text: string | null | undefined, maxLength = 180): string | null {
  const cleaned = typeof text === 'string' ? text.trim() : ''
  if (!cleaned) return null
  if (cleaned.length <= maxLength) return cleaned
  return `${cleaned.slice(0, maxLength - 1).trimEnd()}…`
}

export function ProjectOverview({
  project,
  members,
  overview,
  recap,
  currentUserId,
  impactMap,
  onOpenTeam,
  onOpen,
  onOpenModule,
  onOpenRecapTarget,
  onOpenTrainer,
  onOpenHistory,
  onSave,
  onRestore,
}: Props) {
  const [draft, setDraft] = useState<Project | null>(null)
  const [saving, setSaving] = useState(false)
  const [nameError, setNameError] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [fetchedRecap, setFetchedRecap] = useState<ProjectRecapOut | null>(null)

  useEffect(() => {
    if (recap !== undefined) return
    const controller = new AbortController()
    projectApi.getRecap(project.id, controller.signal)
      .then(data => {
        if (!controller.signal.aborted) {
          setFetchedRecap(data)
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFetchedRecap(null)
        }
      })
    return () => controller.abort()
  }, [project.id, overview, recap])

  const resolvedRecap = recap !== undefined ? recap : fetchedRecap
  const matchingRecap = resolvedRecap?.project_id === project.id ? resolvedRecap : null
  const latestDecision = matchingRecap?.recent_team_decisions[0] ?? null
  const firstActionItem = matchingRecap?.my_action_items[0] ?? null
  const firstStep = matchingRecap?.first_step ?? null
  const decisionNote = latestDecision ? truncateRecapNote(latestDecision.rationale || latestDecision.summary) : null
  const showRecap = Boolean(matchingRecap?.has_personal_updates && (latestDecision || firstActionItem))

  const stepCopy = getRecommendedStepCopy(overview)
  const modules = overview.phases.flatMap(phase => phase.modules)
  const completed = overview.phases.reduce((count, phase) => count + phase.done, 0)
  const needsReviewCount = modules.filter(mod => mod.needs_review).length
  const cycleTimeText = formatBacklogCycleTime(overview.cycle_time)
  const reviewAlert = getOverviewReviewAlert(overview)
  const reviewToolId = reviewAlert?.toolId ?? null
  const resolvedImpactMap =
    reviewAlert && impactMap
      ? isValidElement<{ onOpenAnalysis?: () => void }>(impactMap) && onOpenModule
        ? cloneElement(impactMap, { onOpenAnalysis: () => onOpenModule('research_analysis') })
        : impactMap
      : null

  function handleOpenRecapModule(moduleKey: string) {
    if (onOpenModule) {
      onOpenModule(moduleKey)
      return
    }
    const toolId = moduleKeyToToolId(moduleKey)
    if (toolId) onOpen(toolId)
  }

  function handleOpenRecapTarget(target: RecapTargetTool) {
    if (onOpenRecapTarget) {
      onOpenRecapTarget(target)
      return
    }
    onOpen(target === 'team_reviews' ? 'sprints' : 'backlog')
  }

  function handleRecommendedAction() {
    if (stepCopy.isTrainer && onOpenTrainer) {
      onOpenTrainer()
      return
    }
    if (stepCopy.moduleKey && onOpenModule) {
      onOpenModule(stepCopy.moduleKey)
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
      <section className="overview-recommendation" aria-labelledby="overview-next-step">
        <span className="overview-step-icon" aria-hidden="true"><Icon name="overview-recommendation" /></span>
        <div className="overview-step-copy">
          <p>{stepCopy.isReviewWarning ? 'Требуется пересмотр' : 'Рекомендованный шаг'}</p>
          <h2 id="overview-next-step">{stepCopy.title}</h2>
          <p>{stepCopy.hint}</p>
        </div>
        <PrimaryButton type="button" onClick={handleRecommendedAction}>
          {stepCopy.ctaLabel} <Icon name="overview-arrow" />
        </PrimaryButton>
      </section>
      <div className="overview-secondary-actions">
        {(onRestore || onOpenHistory) && (
          <button
            className="overview-secondary"
            type="button"
            onClick={() => (onOpenHistory ? onOpenHistory() : setHistoryOpen(true))}
          >
            История изменений
          </button>
        )}
        <a
          className="overview-secondary overview-secondary--link"
          target="_blank"
          rel="noopener"
          href={`/projects/${encodeURIComponent(project.id)}/export`}
        >
          Экспорт проекта <ExternalLinkIcon />
        </a>
      </div>
      {historyOpen && onRestore && (
        <ArtifactHistory
          projectId={project.id}
          projectTitle={project.title}
          overview={overview}
          currentUserId={currentUserId}
          onRestore={onRestore}
          onClose={() => setHistoryOpen(false)}
        />
      )}
      {showRecap && matchingRecap && (
        <section className="overview-recap" aria-labelledby="overview-recap-title">
          <div className="overview-recap-copy">
            <h2 id="overview-recap-title" className="overview-recap-title">Что изменилось для меня</h2>
            {latestDecision && (
              <p className="overview-recap-line">
                Коллега <strong>{latestDecision.author_name || 'команды'}</strong> подтвердил(а){' '}
                <button
                  type="button"
                  className="overview-recap-link"
                  onClick={() => handleOpenRecapModule(latestDecision.module)}
                >
                  {getRecapModuleTitle(latestDecision.module)} v{latestDecision.version}
                </button>
                {latestDecision.cited_source_ids.length > 0 ? (
                  <>
                    {' '}· источники: <span className="overview-recap-sources">{latestDecision.cited_source_ids.join(', ')}</span>
                  </>
                ) : null}
                {decisionNote ? <> — {decisionNote}</> : null}
              </p>
            )}
            {firstActionItem && (
              <p className="overview-recap-task">
                <span>{firstActionItem.kind === 'retro_improvement' ? 'Ваше обещание ретро' : 'Ваша задача'}:</span>{' '}
                <strong>{firstActionItem.title}</strong>
                {matchingRecap.my_action_items.length > 1 ? (
                  <small className="overview-recap-more"> (+ ещё {matchingRecap.my_action_items.length - 1})</small>
                ) : null}
              </p>
            )}
          </div>
          {firstStep && (
            <button
              type="button"
              className="overview-secondary overview-recap-cta"
              onClick={() => handleOpenRecapTarget(firstStep.target_tool)}
            >
              {firstStep.label}
            </button>
          )}
        </section>
      )}
      <section
        className={reviewAlert ? 'overview-team-strip overview-team-strip--review' : 'overview-team-strip'}
        aria-label="Готовность проекта"
      >
        <div className="overview-review-top">
          <div className="overview-team-info overview-readiness-info">
            <div className="overview-readiness-meta">
              <strong>Готовность проекта</strong>
            </div>
            <div className="overview-readiness-metrics">
              <span className="overview-readiness-metric">
                <span className="overview-readiness-label">Заполненность:</span>
                <span>Заполнено {completed} из {modules.length} разделов.</span>
              </span>
              <span className="overview-readiness-metric">
                <span className="overview-readiness-label">Актуальность:</span>
                <span className={needsReviewCount > 0 ? 'overview-readiness-stale' : 'overview-readiness-fresh'}>
                  {needsReviewCount > 0 ? `Требуют пересмотра: ${needsReviewCount}` : 'Все разделы актуальны'}
                </span>
              </span>
              <span className="overview-readiness-cycle">{cycleTimeText}</span>
            </div>
            {reviewAlert ? (
              <p className="overview-review-reason">{reviewAlert.reason}</p>
            ) : (
              <span className="overview-readiness-note">Качество заполненных разделов проверяет команда.</span>
            )}
          </div>
          {reviewAlert && reviewToolId ? (
            <button
              type="button"
              className="overview-secondary overview-review-action"
              onClick={() => onOpen(reviewToolId)}
            >
              {reviewAlert.actionLabel}
            </button>
          ) : null}
        </div>
        {resolvedImpactMap}
      </section>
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
                const display = getOverviewModuleDisplay(mod)
                return (
                  <button
                    type="button"
                    className="overview-route-item"
                    key={mod.key}
                    onClick={() => toolId && onOpen(toolId)}
                  >
                    <span className="overview-tool-name">
                      <Icon name={`route-${toolId ?? mod.key}`} />
                      <span className="overview-tool-copy">
                        <span>{mod.title}</span>
                        {display.note ? <small className="overview-tool-note">{display.note}</small> : null}
                      </span>
                    </span>
                    <span className="overview-tool-meta">
                      {display.badgeKind === 'review' ? (
                        <span className="overview-review-badge" title={display.note ?? undefined}>
                          {display.badgeLabel}
                        </span>
                      ) : (
                        <span className={`overview-status-badge overview-status-badge--${display.statusClass}`}>
                          {display.badgeLabel}
                        </span>
                      )}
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
