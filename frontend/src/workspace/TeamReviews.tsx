import { RussianDateInput } from './RussianDateInput'
import { errorMessage } from '../api/client'
import { useRef, useState, type FormEvent } from 'react'
import {
  MAX_REVIEW_LINE_LENGTH,
  MAX_REVIEW_LIST_ITEMS,
  MAX_REVIEW_SUMMARY_LENGTH,
  REVIEW_SECTION_LABELS,
  TEAM_REVIEW_KIND_LABELS,
  createTeamReviewDraft,
  type ReviewStringSectionKey,
} from '../api/teamReviews'
import type {
  ProjectMemberOut,
  ReviewImprovementItem,
  SprintDetailOut,
  TeamReviewKind,
  TeamReviewOut,
} from '../api/types'
import './teamReviews.css'

const REVIEW_KINDS: TeamReviewKind[] = ['daily', 'demo', 'retro']
const ALL_STRING_SECTIONS: ReviewStringSectionKey[] = [
  'completed',
  'planned',
  'blockers',
  'demonstrated',
  'feedback',
]

const PRIMARY_SECTIONS_BY_KIND: Record<TeamReviewKind, ReviewStringSectionKey[]> = {
  daily: ['completed', 'planned', 'blockers'],
  demo: ['demonstrated', 'feedback', 'completed'],
  retro: ['completed', 'blockers', 'feedback'],
}

function formatDateRu(isoDate: string): string {
  const [year, month, day] = isoDate.split('-')
  return year && month && day ? `${day}.${month}.${year}` : isoDate
}

export function TeamReviews({
  reviews,
  sprints,
  activeSprintId,
  members,
  onChange,
  error,
  trainerTargetId,
  onTrainerTarget,
}: {
  reviews: TeamReviewOut[]
  sprints: SprintDetailOut[]
  activeSprintId: string | null
  members: ProjectMemberOut[]
  onChange: (next: TeamReviewOut, optimistic?: boolean) => Promise<TeamReviewOut>
  error?: string
  trainerTargetId?: string | null
  onTrainerTarget?: (id: string | null) => void
}) {
  const [kindFilter, setKindFilter] = useState<TeamReviewKind | 'all'>('all')
  const [sprintScope, setSprintScope] = useState<'active' | 'all'>('all')
  const [selectedId, setSelectedId] = useState<string | null>(() => reviews[0]?.id ?? null)
  const [showAllSections, setShowAllSections] = useState(false)
  const [sectionByReview, setSectionByReview] = useState<Record<string, Partial<Record<ReviewStringSectionKey, string>>>>({})
  const [itemEditDrafts, setItemEditDrafts] = useState<Record<string, string>>({})
  const [improvementByReview, setImprovementByReview] = useState<Record<string, ReviewImprovementItem>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const inFlight = useRef(new Set<string>())
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())

  const visibleReviews = reviews.filter(review => {
    if (kindFilter !== 'all' && review.kind !== kindFilter) return false
    if (sprintScope === 'active' && activeSprintId && review.sprint_id !== activeSprintId) return false
    return true
  })

  const currentReview =
    visibleReviews.find(item => item.id === selectedId) ?? visibleReviews[0] ?? null

  const reviewId = currentReview?.id ?? ''
  const sectionDrafts = sectionByReview[reviewId] ?? {}
  const emptyImprovement = { action: '', owner_user_id: null, due_date: null }
  const improvementDraft = improvementByReview[reviewId] ?? emptyImprovement
  const formError = errors[reviewId]
  const createError = errors.create
  const busy = pending.has(reviewId)
  function setSectionDrafts(update: (prev: typeof sectionDrafts) => typeof sectionDrafts) {
    setSectionByReview(current => ({ ...current, [reviewId]: update(current[reviewId] ?? {}) }))
  }

  function setImprovementDraft(update: (prev: ReviewImprovementItem) => ReviewImprovementItem) {
    setImprovementByReview(current => ({ ...current, [reviewId]: update(current[reviewId] ?? emptyImprovement) }))
  }

  function shiftIndexedDrafts(prefix: string, deletedIndex: number) {
    setItemEditDrafts(prev => {
      const next: Record<string, string> = {}
      for (const [key, value] of Object.entries(prev)) {
        if (!key.startsWith(prefix)) {
          next[key] = value
          continue
        }
        const index = Number(key.slice(prefix.length))
        if (!Number.isInteger(index) || index === deletedIndex) continue
        next[index > deletedIndex ? prefix + (index - 1) : key] = value
      }
      return next
    })
  }

  function setFormError(message: string) {
    setErrors(current => ({ ...current, [reviewId]: message }))
  }

  async function submitReview(key: string, next: TeamReviewOut): Promise<TeamReviewOut | undefined> {
    if (inFlight.current.has(key)) return
    inFlight.current.add(key)
    setPending(new Set(inFlight.current))
    try {
      return await onChange(next)
    } catch (error) {
      setErrors(current => ({ ...current, [key]: errorMessage(error, 'Не удалось сохранить встречу.') }))
    } finally {
      inFlight.current.delete(key)
      setPending(new Set(inFlight.current))
    }
  }

  async function updateCurrent(updater: (review: TeamReviewOut) => TeamReviewOut, optimistic = true) {
    if (!currentReview || inFlight.current.has(reviewId)) return false
    const next = updater(currentReview)
    if (!optimistic) return Boolean(await submitReview(reviewId, next))
    try {
      await onChange(next, true)
      return true
    } catch (error) {
      setFormError(errorMessage(error, 'Не удалось сохранить встречу.'))
      return false
    }
  }

  async function handleCreate(kind: TeamReviewKind = kindFilter === 'all' ? 'daily' : kindFilter) {
    setErrors(current => ({ ...current, create: '' }))
    const saved = await submitReview('create', createTeamReviewDraft(kind, activeSprintId ?? null))
    if (!saved) return
    setSelectedId(saved.id)
    onTrainerTarget?.(null)
    setKindFilter('all')
  }

  async function handleAddLine(section: ReviewStringSectionKey) {
    if (!currentReview) return
    const raw = (sectionDrafts[section] ?? '').trim()
    if (!raw) {
      setFormError(`Введите текст пункта для секции «${REVIEW_SECTION_LABELS[section]}».`)
      return
    }
    if (currentReview.items[section].length >= MAX_REVIEW_LIST_ITEMS) {
      setFormError(`В одной секции может быть не более ${MAX_REVIEW_LIST_ITEMS} пунктов.`)
      return
    }
    setFormError('')
    const saved = await updateCurrent(review => ({
      ...review,
      items: {
        ...review.items,
        [section]: [...review.items[section], raw.slice(0, MAX_REVIEW_LINE_LENGTH)],
      },
    }), false)
    if (saved) setSectionDrafts(prev => (prev[section] ?? '').trim() === raw ? { ...prev, [section]: '' } : prev)
  }

  async function handleCommitLineEdit(section: ReviewStringSectionKey, index: number, fallback: string) {
    const key = `${currentReview?.id ?? ''}:${section}:${index}`
    if (!(key in itemEditDrafts)) return
    const raw = itemEditDrafts[key].trim()
    if (!raw) {
      setFormError('Пункт встречи не должен быть пустым (удалите строку или введите текст).')
      return
    }
    if (raw === fallback) {
      clearEdit(key, itemEditDrafts[key])
      return
    }
    setFormError('')
    const saved = await updateCurrent(review => ({
      ...review,
      items: {
        ...review.items,
        [section]: review.items[section].map((line, idx) =>
          idx === index ? raw.slice(0, MAX_REVIEW_LINE_LENGTH) : line,
        ),
      },
    }), false)
    if (saved) clearEdit(key, itemEditDrafts[key])
  }

  async function handleAddImprovement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!currentReview) return
    const action = improvementDraft.action.trim()
    if (!action) {
      setFormError('Укажите действие для договорённости об улучшении.')
      return
    }
    if (currentReview.items.improvements.length >= MAX_REVIEW_LIST_ITEMS) {
      setFormError(`Максимум ${MAX_REVIEW_LIST_ITEMS} улучшений на одну встречу.`)
      return
    }
    setFormError('')
    const saved = await updateCurrent(review => ({
      ...review,
      items: {
        ...review.items,
        improvements: [
          ...review.items.improvements,
          {
            action: action.slice(0, MAX_REVIEW_LINE_LENGTH),
            owner_user_id: improvementDraft.owner_user_id || null,
            due_date: improvementDraft.due_date || null,
          },
        ],
      },
    }), false)
    if (saved) setImprovementDraft(prev => prev === improvementDraft ? emptyImprovement : prev)
  }

  async function handleCommitImprovementAction(index: number, fallback: string) {
    const key = `${currentReview?.id ?? ''}:imp:${index}`
    if (!(key in itemEditDrafts)) return
    const raw = itemEditDrafts[key].trim()
    if (!raw) {
      setFormError('Описание улучшения не должно быть пустым.')
      return
    }
    if (raw === fallback) {
      clearEdit(key, itemEditDrafts[key])
      return
    }
    setFormError('')
    const saved = await updateCurrent(review => ({
      ...review,
      items: {
        ...review.items,
        improvements: review.items.improvements.map((row, idx) =>
          idx === index ? { ...row, action: raw.slice(0, MAX_REVIEW_LINE_LENGTH) } : row,
        ),
      },
    }), false)
    if (saved) clearEdit(key, itemEditDrafts[key])
  }

  function clearEdit(key: string, value: string) {
    setItemEditDrafts(current => {
      if (current[key] !== value) return current
      const next = { ...current }
      delete next[key]
      return next
    })
  }

  const visibleSections = currentReview
    ? ALL_STRING_SECTIONS.filter(
        section =>
          showAllSections ||
          PRIMARY_SECTIONS_BY_KIND[currentReview.kind].includes(section) ||
          currentReview.items[section].length > 0,
      )
    : []

  const sprintTitleById = new Map(sprints.map(sprint => [sprint.id, sprint.title]))

  return (
    <div className="team-reviews">
      <div className="team-reviews-toolbar">
        <div className="team-reviews-filters">
          <span className="team-reviews-filter-label">Фильтр:</span>
          <div className="team-reviews-kind-pills" role="group" aria-label="Тип встречи">
            <button
              type="button"
              aria-pressed={kindFilter === 'all'}
              className={
                kindFilter === 'all' ? 'team-reviews-pill team-reviews-pill--active' : 'team-reviews-pill'
              }
              onClick={() => {
                if (kindFilter !== 'all') onTrainerTarget?.(null)
                setKindFilter('all')
              }}
            >
              Все
            </button>
            {REVIEW_KINDS.map(kind => (
              <button
                key={kind}
                type="button"
                aria-pressed={kindFilter === kind}
                className={
                  kindFilter === kind
                    ? 'team-reviews-pill team-reviews-pill--active'
                    : 'team-reviews-pill'
                }
                onClick={() => {
                  if (kindFilter !== kind) onTrainerTarget?.(null)
                  setKindFilter(kind)
                }}
              >
                {TEAM_REVIEW_KIND_LABELS[kind]}
              </button>
            ))}
          </div>

          {activeSprintId && (
            <button
              type="button"
              aria-pressed={sprintScope === 'active'}
              className="sprints-ghost-btn"
              onClick={() => {
                onTrainerTarget?.(null)
                setSprintScope(scope => (scope === 'active' ? 'all' : 'active'))
              }}
            >
              {sprintScope === 'active' ? 'Только выбранный спринт' : 'Все спринты'}
            </button>
          )}
        </div>

        {visibleReviews.length > 0 && currentReview && (
          <div className="team-reviews-create-group">
            {REVIEW_KINDS.map(kind => (
              <button
                key={kind}
                type="button"
                className="sprints-secondary-btn team-reviews-create-btn"
                disabled={pending.has('create')}
                onClick={() => handleCreate(kind)}
              >
                + {TEAM_REVIEW_KIND_LABELS[kind]}
              </button>
            ))}
            <button type="button" className="sprints-primary-btn" disabled={pending.has('create')} onClick={() => handleCreate()}>
              + Новая встреча
            </button>
          </div>
        )}
      </div>

      {createError && <p className="field-error" role="alert">{createError}</p>}
      {visibleReviews.length === 0 || !currentReview ? (
        <div className="team-reviews-empty">
          <p>
            {reviews.length === 0
              ? 'Записей встреч команды пока нет. Создайте заметку Daily, Demo или Retro.'
              : 'По выбранному фильтру встреч нет.'}
          </p>
          <div className="team-reviews-quick-create">
            {REVIEW_KINDS.map(kind => (
              <button
                key={kind}
                type="button"
                className="sprints-secondary-btn"
                disabled={pending.has('create')}
                onClick={() => handleCreate(kind)}
              >
                + {TEAM_REVIEW_KIND_LABELS[kind]}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="team-reviews-layout">
          <aside className="team-reviews-list" aria-label="Журнал встреч">
            {visibleReviews.map(review => (
              <button
                key={review.id}
                type="button"
                aria-current={review.id === currentReview.id ? 'true' : undefined}
                className={
                  review.id === currentReview.id
                    ? 'team-reviews-item team-reviews-item--active'
                    : 'team-reviews-item'
                }
                onClick={() => {
                  if (currentReview.id !== review.id) onTrainerTarget?.(null)
                  setSelectedId(review.id)
                }}
              >
                <div className="team-reviews-item-top">
                  <span className={`team-reviews-badge team-reviews-badge--${review.kind}`}>
                    {TEAM_REVIEW_KIND_LABELS[review.kind]}
                  </span>
                  <span className="team-reviews-item-date">{formatDateRu(review.review_date)}</span>
                </div>
                <strong className="team-reviews-item-summary">
                  {review.summary.trim() || 'Без итогового резюме'}
                </strong>
                {review.sprint_id && (
                  <small>{sprintTitleById.get(review.sprint_id) ?? 'Спринт'}</small>
                )}
              </button>
            ))}
          </aside>

          <div className="team-reviews-editor">
            <div className="team-reviews-meta-grid">
              <label className="sprints-field">
                Формат встречи
                <select
                  className="sprints-select"
                  disabled={busy}
                  value={currentReview.kind}
                  onChange={event =>
                    updateCurrent(review => ({
                      ...review,
                      kind: event.target.value as TeamReviewKind,
                    }))
                  }
                >
                  {REVIEW_KINDS.map(kind => (
                    <option key={kind} value={kind}>
                      {TEAM_REVIEW_KIND_LABELS[kind]}
                    </option>
                  ))}
                </select>
              </label>

              <label className="sprints-field">
                Спринт
                <select
                  className="sprints-select"
                  disabled={busy}
                  value={currentReview.sprint_id ?? ''}
                  onChange={event =>
                    updateCurrent(review => ({
                      ...review,
                      sprint_id: event.target.value || null,
                    }))
                  }
                >
                  <option value="">Без привязки</option>
                  {sprints.map(sprint => (
                    <option key={sprint.id} value={sprint.id}>
                      {sprint.title}
                    </option>
                  ))}
                </select>
              </label>

              <div className="sprints-field">
                <label htmlFor={`review-date-${currentReview.id}`}>Дата встречи</label>
                <RussianDateInput
                  id={`review-date-${currentReview.id}`}
                  aria-label="Дата встречи"
                  className="sprints-input"
                  disabled={busy}
                  required
                  value={currentReview.review_date}
                  onChange={value => {
                    const nextDate = value
                    if (!nextDate) return
                    updateCurrent(review => ({ ...review, review_date: nextDate }))
                  }}
                />
              </div>

            </div>

            <label className="sprints-field">
              Краткий итог встречи
              <textarea
                rows={2}
                maxLength={MAX_REVIEW_SUMMARY_LENGTH}
                className="sprints-textarea"
                placeholder="Главный результат синка, демо или ретроспективы…"
                disabled={busy}
                  value={currentReview.summary}
                onChange={event =>
                  updateCurrent(review => ({ ...review, summary: event.target.value }))
                }
              />
            </label>

            {formError && (
              <p className="field-error" role="alert">
                {formError}
              </p>
            )}

            <div className="team-reviews-sections">
              {visibleSections.map(section => {
                const lines = currentReview.items[section]
                return (
                  <section key={section} className="team-reviews-section-box">
                    <header className="team-reviews-section-head">
                      <h3>
                        {REVIEW_SECTION_LABELS[section]} ({lines.length})
                      </h3>
                    </header>

                    {lines.length > 0 && (
                      <ul className="team-reviews-lines">
                        {lines.map((line, index) => {
                          const editKey = `${currentReview.id}:${section}:${index}`
                          return (
                            <li key={index} className="team-reviews-line-row">
                              <input
                                maxLength={MAX_REVIEW_LINE_LENGTH}
                                className="sprints-input"
                                aria-label={`${REVIEW_SECTION_LABELS[section]} ${index + 1}`}
                                value={itemEditDrafts[editKey] ?? line}
                                onChange={event => {
                                  setFormError('')
                                  setItemEditDrafts(prev => ({
                                    ...prev,
                                    [editKey]: event.target.value,
                                  }))
                                }}
                                onBlur={() => handleCommitLineEdit(section, index, line)}
                                onKeyDown={event => {
                                  if (event.key === 'Enter') {
                                    event.preventDefault()
                                    handleCommitLineEdit(section, index, line)
                                  } else if (event.key === 'Escape') {
                                    setItemEditDrafts(prev => {
                                      const next = { ...prev }
                                      delete next[editKey]
                                      return next
                                    })
                                    setFormError('')
                                  }
                                }}
                              />
                              <button
                                type="button"
                                className="sprints-remove-btn"
                                disabled={busy}
                                aria-label={`Удалить пункт из «${REVIEW_SECTION_LABELS[section]}»`}
                                onClick={() => {
                                  if (busy || inFlight.current.has(reviewId)) return
                                  shiftIndexedDrafts(`${reviewId}:${section}:`, index)
                                  void updateCurrent(review => ({
                                    ...review,
                                    items: {
                                      ...review.items,
                                      [section]: review.items[section].filter(
                                        (_, idx) => idx !== index,
                                      ),
                                    },
                                  }))
                                }}
                              >
                                ✕
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                    )}

                    <div className="team-reviews-add-line">
                      <input
                        maxLength={MAX_REVIEW_LINE_LENGTH}
                        className="sprints-input"
                        aria-label={`Добавить в «${REVIEW_SECTION_LABELS[section]}»`}
                        placeholder={`Добавить пункт: ${REVIEW_SECTION_LABELS[section].toLowerCase()}…`}
                        value={sectionDrafts[section] ?? ''}
                        onChange={event => {
                          setFormError('')
                          setSectionDrafts(prev => ({ ...prev, [section]: event.target.value }))
                        }}
                        onKeyDown={event => {
                          if (event.key === 'Enter') {
                            event.preventDefault()
                            handleAddLine(section)
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="sprints-secondary-btn"
                        disabled={busy || lines.length >= MAX_REVIEW_LIST_ITEMS}
                        onClick={() => handleAddLine(section)}
                      >
                        Добавить
                      </button>
                    </div>
                  </section>
                )
              })}
            </div>

            <div className="team-reviews-toggle-wrap">
              <button
                type="button"
                aria-expanded={showAllSections}
                className="sprints-ghost-btn"
                onClick={() => setShowAllSections(current => !current)}
              >
                {showAllSections
                  ? 'Скрыть неиспользуемые секции'
                  : 'Показать все секции встречи'}
              </button>
            </div>

            {(showAllSections ||
              currentReview.kind === 'demo' ||
              currentReview.kind === 'retro' ||
              currentReview.items.improvements.length > 0) && (
              <section className="team-reviews-section-box" aria-labelledby="improvements-heading">
                <header className="team-reviews-section-head">
                  <h3 id="improvements-heading">
                    Улучшения и договорённости ({currentReview.items.improvements.length})
                  </h3>
                </header>

                {currentReview.items.improvements.length > 0 && (
                  <div className="team-reviews-improvements">
                    {currentReview.items.improvements.map((row, index) => {
                      const impKey = `${currentReview.id}:imp:${index}`
                      return (
                        <div key={index} className="team-reviews-improvement-row">
                          <input
                            maxLength={MAX_REVIEW_LINE_LENGTH}
                            className="sprints-input"
                            aria-label={`Улучшение ${index + 1}`}
                            value={itemEditDrafts[impKey] ?? row.action}
                            onChange={event => {
                              setFormError('')
                              setItemEditDrafts(prev => ({ ...prev, [impKey]: event.target.value }))
                            }}
                            onBlur={() => handleCommitImprovementAction(index, row.action)}
                            onKeyDown={event => {
                              if (event.key === 'Enter') {
                                event.preventDefault()
                                handleCommitImprovementAction(index, row.action)
                              } else if (event.key === 'Escape') {
                                setItemEditDrafts(prev => {
                                  const next = { ...prev }
                                  delete next[impKey]
                                  return next
                                })
                                setFormError('')
                              }
                            }}
                          />
                          <select
                            className="sprints-select"
                            aria-label={`Ответственный за улучшение ${index + 1}`}
                            disabled={busy}
                  value={row.owner_user_id ?? ''}
                            onChange={event =>
                              updateCurrent(review => ({
                                ...review,
                                items: {
                                  ...review.items,
                                  improvements: review.items.improvements.map((entry, idx) =>
                                    idx === index
                                      ? { ...entry, owner_user_id: event.target.value || null }
                                      : entry,
                                  ),
                                },
                              }))
                            }
                          >
                            <option value="">Без ответственного</option>
                            {members.map(member => (
                              <option key={member.user_id} value={member.user_id}>
                                {member.name}
                              </option>
                            ))}
                          </select>
                          <RussianDateInput
                            className="sprints-input"
                            aria-label={`Срок улучшения ${index + 1}`}
                            disabled={busy}
                  value={row.due_date ?? ''}
                            onChange={value =>
                              updateCurrent(review => ({
                                ...review,
                                items: {
                                  ...review.items,
                                  improvements: review.items.improvements.map((entry, idx) =>
                                    idx === index
                                      ? { ...entry, due_date: value || null }
                                      : entry,
                                  ),
                                },
                              }))
                            }
                          />
                          <button
                            type="button"
                            className="sprints-remove-btn"
                            disabled={busy}
                            aria-label={`Удалить улучшение ${index + 1}`}
                            onClick={() => {
                              if (busy || inFlight.current.has(reviewId)) return
                              shiftIndexedDrafts(`${reviewId}:imp:`, index)
                              void updateCurrent(review => ({
                                ...review,
                                items: {
                                  ...review.items,
                                  improvements: review.items.improvements.filter(
                                    (_, idx) => idx !== index,
                                  ),
                                },
                              }))
                            }}
                          >
                            ✕
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}

                <form className="team-reviews-improvement-row" onSubmit={handleAddImprovement}>
                  <input
                    maxLength={MAX_REVIEW_LINE_LENGTH}
                    className="sprints-input"
                    aria-label="Новое улучшение"
                    placeholder="Новое действие по улучшению процесса…"
                    value={improvementDraft.action}
                    onChange={event => {
                      setFormError('')
                      setImprovementDraft(prev => ({ ...prev, action: event.target.value }))
                    }}
                  />
                  <select
                    className="sprints-select"
                    aria-label="Ответственный за новое улучшение"
                    value={improvementDraft.owner_user_id ?? ''}
                    onChange={event =>
                      setImprovementDraft(prev => ({
                        ...prev,
                        owner_user_id: event.target.value || null,
                      }))
                    }
                  >
                    <option value="">Без ответственного</option>
                    {members.map(member => (
                      <option key={member.user_id} value={member.user_id}>
                        {member.name}
                      </option>
                    ))}
                  </select>
                  <RussianDateInput
                    className="sprints-input"
                    aria-label="Срок нового улучшения"
                    value={improvementDraft.due_date ?? ''}
                    onChange={value =>
                      setImprovementDraft(prev => ({
                        ...prev,
                        due_date: value || null,
                      }))
                    }
                  />
                  <button
                    type="submit"
                    className="sprints-secondary-btn"
                    aria-label="Добавить улучшение"
                    title="Добавить улучшение"
                    disabled={busy || currentReview.items.improvements.length >= MAX_REVIEW_LIST_ITEMS}
                  >
                    Добавить
                  </button>
                </form>
              </section>
            )}
            {onTrainerTarget && (
              <div className="team-reviews-ai-box">
                <label className="sprints-field">
                  ИИ предложит
                  <select className="sprints-select"
                    value={trainerTargetId === currentReview.id ? 'current' : 'new'}
                    onChange={event => onTrainerTarget(event.target.value === 'current' ? currentReview.id : null)}>
                    <option value="new">Новую запись</option>
                    <option value="current">Изменения текущей записи</option>
                  </select>
                </label>
              </div>
            )}
          </div>
        </div>
      )}

      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
