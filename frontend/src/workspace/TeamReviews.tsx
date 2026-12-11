import { useState, type FormEvent } from 'react'
import {
  MAX_REVIEW_LINE_LENGTH,
  MAX_REVIEW_LIST_ITEMS,
  MAX_REVIEW_SUMMARY_LENGTH,
  REVIEW_SECTION_LABELS,
  TEAM_REVIEW_KIND_LABELS,
  createTeamReviewDraft,
  type ReviewStringSectionKey,
} from '../api/mockTeamReviews'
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
}: {
  reviews: TeamReviewOut[]
  sprints: SprintDetailOut[]
  activeSprintId: string | null
  members: ProjectMemberOut[]
  onChange: (next: TeamReviewOut[]) => void
  error?: boolean
}) {
  const [kindFilter, setKindFilter] = useState<TeamReviewKind | 'all'>('all')
  const [sprintScope, setSprintScope] = useState<'active' | 'all'>('all')
  const [selectedId, setSelectedId] = useState<string | null>(() => reviews[0]?.id ?? null)
  const [showAllSections, setShowAllSections] = useState(false)
  const [sectionDrafts, setSectionDrafts] = useState<Partial<Record<ReviewStringSectionKey, string>>>({})
  const [itemEditDrafts, setItemEditDrafts] = useState<Record<string, string>>({})
  const [improvementDraft, setImprovementDraft] = useState<ReviewImprovementItem>({
    action: '',
    owner_user_id: null,
    due_date: null,
  })
  const [formError, setFormError] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  const visibleReviews = reviews.filter(review => {
    if (kindFilter !== 'all' && review.kind !== kindFilter) return false
    if (sprintScope === 'active' && activeSprintId && review.sprint_id !== activeSprintId) return false
    return true
  })

  const currentReview =
    visibleReviews.find(item => item.id === selectedId) ?? visibleReviews[0] ?? null

  function resetDraftBuffers() {
    setSectionDrafts({})
    setItemEditDrafts({})
    setImprovementDraft({ action: '', owner_user_id: null, due_date: null })
    setFormError('')
    setConfirmDeleteId(null)
  }

  function updateCurrent(updater: (review: TeamReviewOut) => TeamReviewOut) {
    if (!currentReview) return
    const now = new Date().toISOString()
    onChange(
      reviews.map(review =>
        review.id === currentReview.id ? { ...updater(review), updated_at: now } : review,
      ),
    )
  }

  function handleCreate(kind: TeamReviewKind = kindFilter === 'all' ? 'daily' : kindFilter) {
    const created = createTeamReviewDraft(
      kind,
      activeSprintId ?? sprints[0]?.id ?? null,
    )
    onChange([created, ...reviews])
    setSelectedId(created.id)
    setKindFilter('all')
    resetDraftBuffers()
  }

  function handleAddLine(section: ReviewStringSectionKey) {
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
    updateCurrent(review => ({
      ...review,
      items: {
        ...review.items,
        [section]: [...review.items[section], raw.slice(0, MAX_REVIEW_LINE_LENGTH)],
      },
    }))
    setSectionDrafts(prev => ({ ...prev, [section]: '' }))
  }

  function handleCommitLineEdit(section: ReviewStringSectionKey, index: number, fallback: string) {
    const key = `${currentReview?.id ?? ''}:${section}:${index}`
    if (!(key in itemEditDrafts)) return
    const raw = itemEditDrafts[key].trim()
    setItemEditDrafts(prev => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    if (!raw) {
      setFormError('Пункт встречи не должен быть пустым (удалите строку или введите текст).')
      return
    }
    if (raw === fallback) {
      setFormError('')
      return
    }
    setFormError('')
    updateCurrent(review => ({
      ...review,
      items: {
        ...review.items,
        [section]: review.items[section].map((line, idx) =>
          idx === index ? raw.slice(0, MAX_REVIEW_LINE_LENGTH) : line,
        ),
      },
    }))
  }

  function handleAddImprovement(event: FormEvent<HTMLFormElement>) {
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
    updateCurrent(review => ({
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
    }))
    setImprovementDraft({ action: '', owner_user_id: null, due_date: null })
  }

  function handleCommitImprovementAction(index: number, fallback: string) {
    const key = `${currentReview?.id ?? ''}:imp:${index}`
    if (!(key in itemEditDrafts)) return
    const raw = itemEditDrafts[key].trim()
    setItemEditDrafts(prev => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    if (!raw) {
      setFormError('Описание улучшения не должно быть пустым.')
      return
    }
    if (raw === fallback) return
    setFormError('')
    updateCurrent(review => ({
      ...review,
      items: {
        ...review.items,
        improvements: review.items.improvements.map((row, idx) =>
          idx === index ? { ...row, action: raw.slice(0, MAX_REVIEW_LINE_LENGTH) } : row,
        ),
      },
    }))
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
          <div className="team-reviews-kind-pills" role="group" aria-label="Тип встречи">
            <button
              type="button"
              aria-pressed={kindFilter === 'all'}
              className={
                kindFilter === 'all' ? 'team-reviews-pill team-reviews-pill--active' : 'team-reviews-pill'
              }
              onClick={() => setKindFilter('all')}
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
                onClick={() => setKindFilter(kind)}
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
              onClick={() => setSprintScope(scope => (scope === 'active' ? 'all' : 'active'))}
            >
              {sprintScope === 'active' ? 'Только выбранный спринт' : 'Все спринты'}
            </button>
          )}
        </div>

        <button type="button" className="sprints-primary-btn" onClick={() => handleCreate()}>
          + Новая встреча
        </button>
      </div>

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
                  setSelectedId(review.id)
                  resetDraftBuffers()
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

              <label className="sprints-field">
                Дата встречи
                <input
                  type="date"
                  className="sprints-input"
                  value={currentReview.review_date}
                  onChange={event => {
                    const nextDate = event.target.value
                    if (!nextDate) return
                    updateCurrent(review => ({ ...review, review_date: nextDate }))
                  }}
                />
              </label>

              <div className="team-reviews-delete-cell">
                {confirmDeleteId === currentReview.id ? (
                  <div className="story-map-confirm-inline" role="alert">
                    <span>Удалить?</span>
                    <button
                      type="button"
                      className="sprints-ghost-btn"
                      onClick={() => {
                        const remaining = reviews.filter(item => item.id !== currentReview.id)
                        onChange(remaining)
                        setSelectedId(remaining[0]?.id ?? null)
                        resetDraftBuffers()
                      }}
                    >
                      Да
                    </button>
                    <button
                      type="button"
                      className="sprints-ghost-btn"
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      Нет
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="sprints-ghost-btn"
                    onClick={() => setConfirmDeleteId(currentReview.id)}
                  >
                    Удалить встречу
                  </button>
                )}
              </div>
            </div>

            <label className="sprints-field">
              Краткий итог встречи
              <textarea
                rows={2}
                maxLength={MAX_REVIEW_SUMMARY_LENGTH}
                className="sprints-textarea"
                placeholder="Главный результат синка, демо или ретроспективы…"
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
                                aria-label={`Удалить пункт из «${REVIEW_SECTION_LABELS[section]}»`}
                                onClick={() =>
                                  updateCurrent(review => ({
                                    ...review,
                                    items: {
                                      ...review.items,
                                      [section]: review.items[section].filter(
                                        (_, idx) => idx !== index,
                                      ),
                                    },
                                  }))
                                }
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
                        disabled={lines.length >= MAX_REVIEW_LIST_ITEMS}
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
                          <input
                            type="date"
                            className="sprints-input"
                            aria-label={`Срок улучшения ${index + 1}`}
                            value={row.due_date ?? ''}
                            onChange={event =>
                              updateCurrent(review => ({
                                ...review,
                                items: {
                                  ...review.items,
                                  improvements: review.items.improvements.map((entry, idx) =>
                                    idx === index
                                      ? { ...entry, due_date: event.target.value || null }
                                      : entry,
                                  ),
                                },
                              }))
                            }
                          />
                          <button
                            type="button"
                            className="sprints-remove-btn"
                            aria-label={`Удалить улучшение ${index + 1}`}
                            onClick={() =>
                              updateCurrent(review => ({
                                ...review,
                                items: {
                                  ...review.items,
                                  improvements: review.items.improvements.filter(
                                    (_, idx) => idx !== index,
                                  ),
                                },
                              }))
                            }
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
                  <input
                    type="date"
                    className="sprints-input"
                    aria-label="Срок нового улучшения"
                    value={improvementDraft.due_date ?? ''}
                    onChange={event =>
                      setImprovementDraft(prev => ({
                        ...prev,
                        due_date: event.target.value || null,
                      }))
                    }
                  />
                  <button
                    type="submit"
                    className="sprints-secondary-btn"
                    aria-label="Добавить улучшение"
                    title="Добавить улучшение"
                    disabled={currentReview.items.improvements.length >= MAX_REVIEW_LIST_ITEMS}
                  >
                    +
                  </button>
                </form>
              </section>
            )}
          </div>
        </div>
      )}

      {error && (
        <p className="field-error" role="alert">
          Не удалось сохранить встречи команды в этом браузере.
        </p>
      )}
    </div>
  )
}
