import { RussianDateInput } from './RussianDateInput'
import { useEffect, useRef, useState } from 'react'
import { BACKLOG_EXECUTOR_LABELS, BACKLOG_PRIORITY_LABELS } from '../api/backlog'
import {
  SPRINT_STATUS_LABELS,
  canStartSprint,
  computeSprintCapacity,
  formatSprintError,
} from '../api/sprints'
import type {
  BacklogExecutor,
  BacklogItemOut,
  CapacityUnit,
  ImplementationPlanItem,
  ProjectMemberOut,
  SprintDetailOut,
  TeamReviewOut,
} from '../api/types'
import { TeamReviews } from './TeamReviews'
import { formatArtifactSaveStatus, type SaveStatus } from './useSaveQueue'
import './artifact.css'
import './sprints.css'

export type SprintsSubtab = 'plan' | 'reviews'

export function getSprintStartBlockers(
  sprint: SprintDetailOut,
  sprints: readonly SprintDetailOut[],
): string[] {
  if (sprint.status !== 'draft') return []
  const reasons: string[] = []
  if (!sprint.start_date || !sprint.end_date) {
    reasons.push('укажите дату начала и окончания')
  } else if (sprint.end_date < sprint.start_date) {
    reasons.push('дата окончания раньше даты начала')
  }
  if (sprints.some(other => other.id !== sprint.id && other.status === 'active')) {
    reasons.push('завершите текущий активный спринт')
  }
  if (sprint.capacity_summary.over_capacity) {
    reasons.push('уменьшите объём или увеличьте лимит ёмкости')
  }
  return reasons
}

function checkActiveSprintOverload(
  sprint: SprintDetailOut,
  summary: SprintDetailOut['capacity_summary'],
): string {
  const worsenedOverload =
    sprint.status === 'active' &&
    summary.over_capacity &&
    (!sprint.capacity_summary.over_capacity ||
      summary.remaining_capacity < sprint.capacity_summary.remaining_capacity)
  return worsenedOverload
    ? 'Активный спринт нельзя перегрузить: уменьшите состав задач или увеличьте доступную ёмкость.'
    : ''
}

/** Выполняет асинхронную операцию над задачей спринта с блокировкой повторного клика и форматированием ошибки. */
export async function runSprintItemMutation(params: {
  itemId: string
  isPending: (id: string) => boolean
  markPending: (id: string, pending: boolean) => void
  setError: (message: string) => void
  mutate: () => Promise<void>
  fallbackError: string
}): Promise<boolean> {
  const { itemId, isPending, markPending, setError, mutate, fallbackError } = params
  if (isPending(itemId)) return false
  markPending(itemId, true)
  setError('')
  try {
    await mutate()
    return true
  } catch (err) {
    setError(formatSprintError(err, fallbackError))
    return false
  } finally {
    markPending(itemId, false)
  }
}

const MAX_SPRINT_TEXT = 2000
const MAX_PLAN_ACTION = 500
const MAX_PLAN_ITEMS = 50

function sanitizeHours(raw: string): number {
  const num = Number(raw)
  if (!Number.isFinite(num) || num < 0) return 0
  return Math.min(1000, num)
}

function emptyPlanDraft(): ImplementationPlanItem {
  return { action: '', executor: 'human', assignee_user_id: null, deadline: null }
}

export function Sprints({
  sprints,
  activeSprintId,
  backlogItems,
  members,
  onSelectSprint,
  onChangeSprints,
  saveStatus,
  onAddSprintItem,
  onRemoveSprintItem,
  onCreateSprint,
  onStartSprint,
  onCompleteSprint,
  error,
  activeTab = 'plan',
  onTabChange,
  reviews = [],
  onChangeReviews,
  reviewsError,
  trainerReviewTargetId,
  onTrainerReviewTarget,
  focusedReviewId,
  onClearFocusedReview,
}: {
  sprints: SprintDetailOut[]
  activeSprintId: string | null
  backlogItems: BacklogItemOut[]
  members: ProjectMemberOut[]
  onSelectSprint: (id: string) => void
  onChangeSprints: (next: SprintDetailOut[]) => void
  saveStatus?: SaveStatus
  onAddSprintItem?: (sprintId: string, item: BacklogItemOut) => Promise<void>
  onRemoveSprintItem?: (sprintId: string, itemId: string) => Promise<void>
  onCreateSprint: () => Promise<void>
  onStartSprint?: (sprintId: string) => Promise<void>
  onCompleteSprint?: (sprintId: string) => Promise<void>
  error?: string
  activeTab?: SprintsSubtab
  onTabChange?: (tab: SprintsSubtab) => void
  reviews?: TeamReviewOut[]
  onChangeReviews?: (next: TeamReviewOut, optimistic?: boolean) => Promise<TeamReviewOut>
  reviewsError?: string
  trainerReviewTargetId?: string | null
  onTrainerReviewTarget?: (id: string | null) => void
  focusedReviewId?: string | null
  onClearFocusedReview?: () => void
}) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [statusBusy, setStatusBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [confirmComplete, setConfirmComplete] = useState(false)
  const [draftPlanRow, setDraftPlanRow] = useState<ImplementationPlanItem | null>(null)
  const [planError, setPlanError] = useState('')
  const [draftValues, setDraftValues] = useState<Record<string, string>>({})
  const [pendingItemIds, setPendingItemIds] = useState<ReadonlySet<string>>(() => new Set())
  const pendingItemIdsRef = useRef(new Set<string>())
  const planActionInputRef = useRef<HTMLInputElement>(null)
  const statusInfo = formatArtifactSaveStatus(saveStatus, error)

  function setItemPending(itemId: string, pending: boolean) {
    if (pending) pendingItemIdsRef.current.add(itemId)
    else pendingItemIdsRef.current.delete(itemId)
    setPendingItemIds(new Set(pendingItemIdsRef.current))
  }

  useEffect(() => {
    if (draftPlanRow) {
      planActionInputRef.current?.focus()
    }
  }, [Boolean(draftPlanRow)])

  function clearDraftKey(key: string) {
    setDraftValues(prev => {
      if (!(key in prev)) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  function clearPlanDraftKeys() {
    setDraftValues(prev => {
      const hasPlanKey = Object.keys(prev).some(key => key.startsWith('plan:'))
      if (!hasPlanKey) return prev
      return Object.fromEntries(Object.entries(prev).filter(([key]) => !key.startsWith('plan:')))
    })
  }

  const currentSprint =
    sprints.find(sprint => sprint.id === activeSprintId) ?? sprints[0] ?? null

  const subtabsBar = onTabChange ? (
    <div className="sprints-top-bar">
      <div className="sprints-subtabs" role="tablist" aria-label="Разделы спринтов">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'plan'}
          className={activeTab === 'plan' ? 'sprints-subtab sprints-subtab--active' : 'sprints-subtab'}
          onClick={() => onTabChange('plan')}
        >
          План спринта
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'reviews'}
          className={activeTab === 'reviews' ? 'sprints-subtab sprints-subtab--active' : 'sprints-subtab'}
          onClick={() => onTabChange('reviews')}
        >
          Встречи команды ({reviews.length})
        </button>
      </div>
    </div>
  ) : null

  if (activeTab === 'reviews' && onChangeReviews) {
    return (
      <div className="artifact sprints">
        <header className="sprints-header">
          <h1>Встречи команды</h1>
          {subtabsBar}
        </header>
        <TeamReviews
          reviews={reviews}
          sprints={sprints}
          activeSprintId={currentSprint?.id ?? activeSprintId}
          members={members}
          onChange={onChangeReviews}
          error={reviewsError}
          trainerTargetId={trainerReviewTargetId}
          onTrainerTarget={onTrainerReviewTarget}
          focusedReviewId={focusedReviewId}
          onClearFocusedReview={onClearFocusedReview}
        />
      </div>
    )
  }

  async function handleCreateSprint() {
    if (creating) return
    setCreating(true)
    try {
      await onCreateSprint()
      setPickerOpen(false)
      setConfirmComplete(false)
      setActionError('')
      setDraftPlanRow(null)
      setPlanError('')
      setDraftValues({})
    } catch (err) {
      setActionError(formatSprintError(err, 'Не удалось создать спринт.'))
    } finally {
      setCreating(false)
    }
  }

  if (!currentSprint) {
    return (
      <div className="artifact sprints">
        <header className="sprints-header">
          <h1>Планирование спринта</h1>
          <div className="sprints-header-controls">
            <span
              className={`artifact-save-status artifact-save-status--${statusInfo.tone}`}
              role="status"
              aria-live="polite"
            >
              {statusInfo.label}
            </span>
            {subtabsBar}
          </div>
        </header>
        {actionError && (
          <div className="sprints-warning sprints-warning--danger" role="alert">
            {actionError}
          </div>
        )}
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="sprints-empty-state">
          <p>Спринтов пока нет. Создайте первый спринт, чтобы задать цель, оценить доступность команды и набрать задачи из бэклога.</p>
          <button type="button" className="sprints-primary-btn" disabled={creating} onClick={handleCreateSprint}>
            + Новый спринт
          </button>
        </div>
      </div>
    )
  }

  const isCompleted = currentSprint.status === 'completed'
  const startBlockers = getSprintStartBlockers(currentSprint, sprints)
  const startAllowed = canStartSprint(currentSprint, sprints) && startBlockers.length === 0
  const anotherActiveExists = sprints.some(
    other => other.id !== currentSprint.id && other.status === 'active',
  )
  const memberNameById = new Map(members.map(member => [member.user_id, member.name]))
  const memberHoursById = new Map(
    currentSprint.team_availability.members.map(entry => [entry.user_id, entry.hours]),
  )

  const dateRangeInvalid = Boolean(
    currentSprint.start_date &&
      currentSprint.end_date &&
      currentSprint.end_date < currentSprint.start_date,
  )

  function updateCurrentSprint(
    buildNext: (sprint: SprintDetailOut) => SprintDetailOut,
    options?: { deriveLimitFromAvailability?: boolean },
  ): boolean {
    let rejectedReason = ''
    const nextList = sprints.map(sprint => {
      if (sprint.id !== currentSprint.id) return sprint
      const updated = buildNext(sprint)
      const shouldDerive =
        updated.capacity_unit === 'hours' &&
        (options?.deriveLimitFromAvailability ?? false)
      const summary = computeSprintCapacity({
        capacity_unit: updated.capacity_unit,
        capacity_limit: shouldDerive ? null : updated.capacity_limit,
        team_availability: updated.team_availability,
        items: updated.items,
      })
      const invalidDates = Boolean(
        updated.start_date && updated.end_date && updated.end_date < updated.start_date,
      )
      const overloadError = checkActiveSprintOverload(updated, summary)
      if (overloadError) {
        rejectedReason = overloadError
        return sprint
      }
      if (updated.status === 'active' && invalidDates) {
        rejectedReason = 'Нельзя сохранить активный спринт с датой окончания раньше даты начала.'
        return sprint
      }
      return {
        ...updated,
        capacity_limit: summary.capacity_limit,
        capacity_summary: summary,
      }
    })
    if (rejectedReason) {
      setActionError(rejectedReason)
      return false
    }
    setActionError('')
    onChangeSprints(nextList)
    return true
  }

  function handleMemberHoursChange(userId: string, rawHours: string): boolean {
    const hours = sanitizeHours(rawHours)
    const autoSyncLimit =
      currentSprint.capacity_unit === 'hours' &&
      currentSprint.capacity_limit === currentSprint.capacity_summary.available_hours

    return updateCurrentSprint(
      sprint => {
        const exists = sprint.team_availability.members.some(entry => entry.user_id === userId)
        const nextMembers = exists
          ? sprint.team_availability.members.map(entry =>
              entry.user_id === userId ? { ...entry, hours } : entry,
            )
          : [...sprint.team_availability.members, { user_id: userId, hours }]
        return {
          ...sprint,
          team_availability: { ...sprint.team_availability, members: nextMembers },
        }
      },
      { deriveLimitFromAvailability: autoSyncLimit },
    )
  }

  function handleReserveChange(rawReserve: string): boolean {
    const reserve_hours = sanitizeHours(rawReserve)
    const autoSyncLimit =
      currentSprint.capacity_unit === 'hours' &&
      currentSprint.capacity_limit === currentSprint.capacity_summary.available_hours

    return updateCurrentSprint(
      sprint => ({
        ...sprint,
        team_availability: { ...sprint.team_availability, reserve_hours },
      }),
      { deriveLimitFromAvailability: autoSyncLimit },
    )
  }

  function handleCapacityUnitChange(unit: CapacityUnit) {
    clearDraftKey('limit')
    updateCurrentSprint(
      sprint => ({
        ...sprint,
        capacity_unit: unit,
        capacity_limit:
          unit === 'sp'
            ? sprint.capacity_unit === 'sp'
              ? sprint.capacity_limit
              : 20
            : sprint.capacity_summary.available_hours,
      }),
      { deriveLimitFromAvailability: unit === 'hours' },
    )
  }

  function handleCapacityLimitChange(rawLimit: string): boolean {
    const parsed = Number(rawLimit)
    const safeLimit = Number.isFinite(parsed) && parsed >= 0 ? Math.min(10000, parsed) : 0
    return updateCurrentSprint(sprint => ({ ...sprint, capacity_limit: safeLimit }))
  }

  function handleNumericInputChange(
    key: string,
    raw: string,
    badInput: boolean,
    apply: (validRaw: string) => boolean,
  ) {
    const trimmed = raw.trim()
    const parsed = Number(trimmed)
    const isValidNonNegative =
      Boolean(trimmed) && !badInput && Number.isFinite(parsed) && parsed >= 0
    if (currentSprint.status === 'active' || !isValidNonNegative) {
      setDraftValues(prev => ({ ...prev, [key]: raw }))
      return
    }
    clearDraftKey(key)
    apply(trimmed)
  }

  function commitNumericDraft(key: string, apply: (raw: string) => boolean) {
    if (!(key in draftValues)) return
    const raw = draftValues[key]
    clearDraftKey(key)
    const trimmed = raw.trim()
    const parsed = Number(trimmed)
    if (!trimmed || !Number.isFinite(parsed) || parsed < 0) {
      setActionError(
        'Введите корректное неотрицательное число (пустое, отрицательное или нечисловое значение не сохранено).',
      )
      return
    }
    apply(trimmed)
  }

  function commitPlanActionDraft(index: number, fallbackAction: string) {
    const planKey = `plan:${index}`
    if (!(planKey in draftValues)) return
    const raw = draftValues[planKey]
    clearDraftKey(planKey)
    const trimmed = raw.trim()
    if (!trimmed) {
      setPlanError('Описание шага плана не должно быть пустым (удалите строку или введите текст).')
      return
    }
    if (trimmed !== fallbackAction) {
      handleUpdatePlanRow(index, { action: trimmed.slice(0, MAX_PLAN_ACTION) })
    } else {
      setPlanError('')
    }
  }

  async function handleAddBacklogItem(item: BacklogItemOut) {
    if (isCompleted || pendingItemIdsRef.current.has(item.id)) return
    if (currentSprint.items.some(existing => existing.id === item.id)) return
    if (!onAddSprintItem) {
      updateCurrentSprint(sprint => ({
        ...sprint,
        items: [...sprint.items, item],
      }))
      return
    }
    const nextItems = [...currentSprint.items, item]
    const nextSummary = computeSprintCapacity({
      capacity_unit: currentSprint.capacity_unit,
      capacity_limit: currentSprint.capacity_limit,
      team_availability: currentSprint.team_availability,
      items: nextItems,
    })
    const overloadError = checkActiveSprintOverload(currentSprint, nextSummary)
    if (overloadError) {
      setActionError(overloadError)
      return
    }
    const sprintId = currentSprint.id
    await runSprintItemMutation({
      itemId: item.id,
      isPending: id => pendingItemIdsRef.current.has(id),
      markPending: setItemPending,
      setError: setActionError,
      mutate: () => onAddSprintItem(sprintId, item),
      fallbackError: 'Не удалось добавить задачу в спринт.',
    })
  }

  async function handleRemoveSprintItem(itemId: string) {
    if (isCompleted || pendingItemIdsRef.current.has(itemId)) return
    if (!onRemoveSprintItem) {
      updateCurrentSprint(sprint => ({
        ...sprint,
        items: sprint.items.filter(item => item.id !== itemId),
      }))
      return
    }
    const sprintId = currentSprint.id
    await runSprintItemMutation({
      itemId,
      isPending: id => pendingItemIdsRef.current.has(id),
      markPending: setItemPending,
      setError: setActionError,
      mutate: () => onRemoveSprintItem(sprintId, itemId),
      fallbackError: 'Не удалось убрать задачу из спринта.',
    })
  }

  function handleUpdatePlanRow(index: number, patch: Partial<ImplementationPlanItem>) {
    if (isCompleted) return
    if (patch.action !== undefined && !patch.action.trim()) {
      setPlanError('Описание шага плана не должно быть пустым (удалите строку или введите текст).')
      return
    }
    setPlanError('')
    updateCurrentSprint(sprint => ({
      ...sprint,
      implementation_plan: sprint.implementation_plan.map((row, idx) =>
        idx === index ? { ...row, ...patch } : row,
      ),
    }))
  }

  function handleCommitDraftPlanRow() {
    if (!draftPlanRow || isCompleted) return
    const action = draftPlanRow.action.trim()
    if (!action) {
      setPlanError('Опишите действие для плана реализации.')
      return
    }
    if (currentSprint.implementation_plan.length >= MAX_PLAN_ITEMS) {
      setPlanError(`В плане реализации может быть не более ${MAX_PLAN_ITEMS} шагов.`)
      return
    }
    setPlanError('')
    updateCurrentSprint(sprint => ({
      ...sprint,
      implementation_plan: [
        ...sprint.implementation_plan,
        { ...draftPlanRow, action: action.slice(0, MAX_PLAN_ACTION) },
      ],
    }))
    setDraftPlanRow(null)
  }

  const sprintItemIds = new Set(currentSprint.items.map(item => item.id))
  const availableBacklogItems = backlogItems.filter(item => !sprintItemIds.has(item.id))
  const summary = currentSprint.capacity_summary
  const unitLabel = summary.capacity_unit === 'hours' ? 'ч' : 'SP'
  const hasUnallocatedMemberHours = summary.raw_member_hours === 0 && summary.capacity_limit > 0
  const fillPercent =
    summary.capacity_limit > 0
      ? Math.min(100, Math.round((summary.planned_total / summary.capacity_limit) * 100))
      : summary.planned_total > 0
        ? 100
        : 0

  return (
    <div className="artifact sprints">
      <header className="sprints-header">
        <h1>Планирование спринта</h1>
        <div className="sprints-header-controls">
          <span
            className={`artifact-save-status artifact-save-status--${statusInfo.tone}`}
            role="status"
            aria-live="polite"
          >
            {statusInfo.label}
          </span>
          {subtabsBar}
          <select
            className="sprints-selector"
            aria-label="Выбор спринта"
            value={currentSprint.id}
            onChange={event => {
              setPickerOpen(false)
              setConfirmComplete(false)
              setActionError('')
              setDraftPlanRow(null)
              setPlanError('')
              setDraftValues({})
              onSelectSprint(event.target.value)
            }}
          >
            {sprints.map(sprint => (
              <option key={sprint.id} value={sprint.id}>
                {sprint.title}
              </option>
            ))}
          </select>

          <span className={`sprints-status-badge sprints-status-badge--${currentSprint.status}`}>
            {SPRINT_STATUS_LABELS[currentSprint.status]}
          </span>

          <button type="button" className="sprints-secondary-btn" disabled={creating} onClick={handleCreateSprint}>
            + Новый спринт
          </button>

          {currentSprint.status === 'draft' && (
            <div className="sprints-launch-group">
              <button
                type="button"
                className="sprints-primary-btn"
                disabled={!startAllowed || statusBusy}
                aria-describedby={startBlockers.length > 0 ? 'sprint-launch-hint' : undefined}
                title={
                  startBlockers.length > 0
                    ? `Нельзя запустить: ${startBlockers.join('; ')}`
                    : 'Перевести спринт в статус «Активный»'
                }
                onClick={async () => {
                  if (statusBusy) return
                  setConfirmComplete(false)
                  if (!onStartSprint) {
                    updateCurrentSprint(sprint => ({ ...sprint, status: 'active' }))
                    return
                  }
                  setStatusBusy(true)
                  setActionError('')
                  try {
                    await onStartSprint(currentSprint.id)
                  } catch (err) {
                    setActionError(formatSprintError(err, 'Не удалось запустить спринт.'))
                  } finally {
                    setStatusBusy(false)
                  }
                }}
              >
                {statusBusy ? 'Запускаем…' : 'Запустить'}
              </button>
              {startBlockers.length > 0 && (
                <small id="sprint-launch-hint" className="sprints-launch-hint">
                  Для запуска: {startBlockers.join(' · ')}.
                </small>
              )}
            </div>
          )}
          {currentSprint.status === 'active' && (
            confirmComplete ? (
              <>
                <button
                  type="button"
                  className="sprints-primary-btn"
                  disabled={statusBusy}
                  onClick={async () => {
                    if (statusBusy) return
                    setPickerOpen(false)
                    if (!onCompleteSprint) {
                      setConfirmComplete(false)
                      updateCurrentSprint(sprint => ({ ...sprint, status: 'completed' }))
                      return
                    }
                    setStatusBusy(true)
                    setActionError('')
                    try {
                      await onCompleteSprint(currentSprint.id)
                      setConfirmComplete(false)
                    } catch (err) {
                      setActionError(formatSprintError(err, 'Не удалось завершить спринт.'))
                    } finally {
                      setStatusBusy(false)
                    }
                  }}
                >
                  {statusBusy ? 'Завершаем…' : 'Подтвердить завершение'}
                </button>
                <button
                  type="button"
                  className="sprints-ghost-btn"
                  disabled={statusBusy}
                  onClick={() => setConfirmComplete(false)}
                >
                  Отмена
                </button>
              </>
            ) : (
              <button
                type="button"
                className="sprints-primary-btn"
                disabled={statusBusy}
                onClick={() => setConfirmComplete(true)}
              >
                Завершить
              </button>
            )
          )}
        </div>
      </header>

      {isCompleted && (
        <div className="sprints-readonly-banner" role="status">
          Спринт завершён и открыт в режиме только для чтения.
        </div>
      )}

      {(actionError || error || (currentSprint.status === 'draft' && (anotherActiveExists || currentSprint.capacity_summary.over_capacity))) && (
        <div className="sprints-alerts">
          {actionError && (
            <div className="sprints-warning sprints-warning--danger" role="alert">
              {actionError}
            </div>
          )}
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          {currentSprint.status === 'draft' && anotherActiveExists && (
            <div className="sprints-warning sprints-warning--amber" role="status">
              В проекте уже есть активный спринт. Завершите его перед запуском этого спринта.
            </div>
          )}
          {currentSprint.status === 'draft' && !anotherActiveExists && currentSprint.capacity_summary.over_capacity && (
            <div className="sprints-warning sprints-warning--danger" role="status">
              Запуск заблокирован: запланированный объём превышает лимит ёмкости спринта.
            </div>
          )}
        </div>
      )}

      <section id={`search-item-${currentSprint.id}`} tabIndex={-1} className="sprints-summary" aria-label="Сводка спринта">
        <div className="sprints-summary-grid">
          <div className="sprints-summary-cell">
            <span className="sprints-summary-label">Цель</span>
            <span className="sprints-summary-value">{currentSprint.goal || 'Пока не задана'}</span>
          </div>
          <div className="sprints-summary-cell">
            <span className="sprints-summary-label">Срок</span>
            <span className="sprints-summary-value sprints-summary-value--num">
              {currentSprint.start_date ? currentSprint.start_date.split('-').reverse().join('.') : 'не указан'} — {currentSprint.end_date ? currentSprint.end_date.split('-').reverse().join('.') : 'не указан'}
            </span>
          </div>
          <div className="sprints-summary-cell">
            <span className="sprints-summary-label">Задач</span>
            <span className="sprints-summary-value sprints-summary-value--num">{currentSprint.items.length}</span>
          </div>
          <div className={`sprints-summary-cell${summary.over_capacity ? ' sprints-summary-cell--danger' : ''}`}>
            <span className="sprints-summary-label">Ёмкость</span>
            <span className="sprints-summary-value sprints-summary-value--num">
              {summary.planned_total} / {summary.capacity_limit} {unitLabel}
            </span>
          </div>
        </div>
      </section>

      <section className="sprints-section" aria-labelledby="sprint-goal-heading">
        <h2 id="sprint-goal-heading">1. Цель спринта</h2>
        <textarea
          maxLength={MAX_SPRINT_TEXT}
          className="sprints-textarea"
          aria-label="Цель спринта"
          placeholder="Какого результата должна достичь команда за этот спринт?"
          disabled={isCompleted}
          value={currentSprint.goal}
          onChange={event =>
            updateCurrentSprint(sprint => ({ ...sprint, goal: event.target.value }))
          }
        />
      </section>

      <section className="sprints-section" aria-labelledby="sprint-dates-heading">
        <h2 id="sprint-dates-heading">2. Сроки</h2>
        <div className="sprints-dates-grid">
          <div className="sprints-field">
            <label htmlFor={`sprint-start-${currentSprint.id}`}>Начало</label>
            <RussianDateInput
              id={`sprint-start-${currentSprint.id}`}
              aria-label="Начало спринта"
              className="sprints-input"
              disabled={isCompleted}
              value={currentSprint.start_date ?? ''}
              onChange={value =>
                updateCurrentSprint(sprint => ({
                  ...sprint,
                  start_date: value || null,
                }))
              }
            />
          </div>
          <div className="sprints-field">
            <label htmlFor={`sprint-end-${currentSprint.id}`}>Окончание</label>
            <RussianDateInput
              id={`sprint-end-${currentSprint.id}`}
              aria-label="Окончание спринта"
              className="sprints-input"
              disabled={isCompleted}
              value={currentSprint.end_date ?? ''}
              onChange={value =>
                updateCurrentSprint(sprint => ({
                  ...sprint,
                  end_date: value || null,
                }))
              }
            />
          </div>
        </div>
        {dateRangeInvalid && (
          <p className="field-error" role="alert">
            Дата окончания не может быть раньше даты начала.
          </p>
        )}
      </section>

      <section className="sprints-section" aria-labelledby="sprint-availability-heading">
        <h2 id="sprint-availability-heading">3. Доступность команды</h2>
        <div className="sprints-availability-card">
          <div className="sprints-members-grid">
            {members.map(member => {
              const memberKey = `member:${member.user_id}`
              const committedHours = memberHoursById.get(member.user_id) ?? 0
              return (
                <label key={member.user_id} className="sprints-member-row">
                  <span className="sprints-member-name">{member.name}</span>
                  <span className="sprints-hours-wrap">
                    <input
                      type="number"
                      min="0"
                      max="1000"
                      step="any"
                      className="sprints-hours-input"
                      aria-label={`Доступные часы: ${member.name}`}
                      disabled={isCompleted}
                      value={draftValues[memberKey] ?? String(committedHours)}
                      onChange={event => {
                        handleNumericInputChange(
                          memberKey,
                          event.target.value,
                          event.target.validity.badInput,
                          validRaw => handleMemberHoursChange(member.user_id, validRaw),
                        )
                      }}
                      onBlur={() => {
                        commitNumericDraft(memberKey, raw =>
                          handleMemberHoursChange(member.user_id, raw),
                        )
                      }}
                      onKeyDown={event => {
                        if (event.key === 'Enter' && memberKey in draftValues) {
                          event.preventDefault()
                          commitNumericDraft(memberKey, raw =>
                            handleMemberHoursChange(member.user_id, raw),
                          )
                        } else if (event.key === 'Escape') {
                          clearDraftKey(memberKey)
                          setActionError('')
                        }
                      }}
                    />
                    <span>ч</span>
                  </span>
                </label>
              )
            })}
          </div>

          <div className="sprints-capacity-box">
            <div className="sprints-capacity-controls">
              <label className="sprints-field">
                Резерв (ч)
                <input
                  type="number"
                  min="0"
                  max="1000"
                  step="any"
                  className="sprints-input"
                  disabled={isCompleted}
                  value={
                    draftValues.reserve ?? String(currentSprint.team_availability.reserve_hours)
                  }
                  onChange={event => {
                    handleNumericInputChange(
                      'reserve',
                      event.target.value,
                      event.target.validity.badInput,
                      handleReserveChange,
                    )
                  }}
                  onBlur={() => {
                    commitNumericDraft('reserve', handleReserveChange)
                  }}
                  onKeyDown={event => {
                    if (event.key === 'Enter' && 'reserve' in draftValues) {
                      event.preventDefault()
                      commitNumericDraft('reserve', handleReserveChange)
                    } else if (event.key === 'Escape') {
                      clearDraftKey('reserve')
                      setActionError('')
                    }
                  }}
                />
              </label>

              <label className="sprints-field">
                Единица ёмкости
                <select
                  className="sprints-select"
                  disabled={isCompleted}
                  value={currentSprint.capacity_unit}
                  onChange={event =>
                    handleCapacityUnitChange(event.target.value as CapacityUnit)
                  }
                >
                  <option value="hours">Часы (ч)</option>
                  <option value="sp">Story Points (SP)</option>
                </select>
              </label>

              <label className="sprints-field">
                Лимит ({unitLabel})
                <input
                  type="number"
                  min="0"
                  max="10000"
                  step={currentSprint.capacity_unit === 'hours' ? 'any' : '1'}
                  className="sprints-input"
                  disabled={isCompleted}
                  value={draftValues.limit ?? String(currentSprint.capacity_limit)}
                  onChange={event => {
                    handleNumericInputChange(
                      'limit',
                      event.target.value,
                      event.target.validity.badInput,
                      handleCapacityLimitChange,
                    )
                  }}
                  onBlur={() => {
                    commitNumericDraft('limit', handleCapacityLimitChange)
                  }}
                  onKeyDown={event => {
                    if (event.key === 'Enter' && 'limit' in draftValues) {
                      event.preventDefault()
                      commitNumericDraft('limit', handleCapacityLimitChange)
                    } else if (event.key === 'Escape') {
                      clearDraftKey('limit')
                      setActionError('')
                    }
                  }}
                />
              </label>

              {currentSprint.capacity_unit === 'hours' &&
                currentSprint.capacity_limit !== summary.available_hours &&
                !isCompleted && (
                  <button
                    type="button"
                    className="sprints-ghost-btn"
                    onClick={() =>
                      updateCurrentSprint(sprint => sprint, {
                        deriveLimitFromAvailability: true,
                      })
                    }
                  >
                    По доступности ({summary.available_hours} ч)
                  </button>
                )}
            </div>

            <div className="sprints-capacity-metrics">
              {hasUnallocatedMemberHours ? (
                <span>
                  Часы по участникам: <strong>не распределены</strong> (действует заданный лимит{' '}
                  {summary.capacity_limit} {unitLabel})
                </span>
              ) : (
                <span>
                  Часы команды: <strong>{summary.raw_member_hours} ч</strong>
                </span>
              )}
              <span>
                Доступно (минус резерв): <strong>{summary.available_hours} ч</strong>
              </span>
              <span>
                Запланировано:{' '}
                <strong>
                  {summary.planned_total} / {summary.capacity_limit} {unitLabel}
                </strong>
              </span>
              <span>
                Остаток:{' '}
                <strong>
                  {summary.remaining_capacity} {unitLabel}
                </strong>
              </span>
            </div>

            <div className="sprints-capacity-bar" aria-hidden="true">
              <div
                className={[
                  'sprints-capacity-fill',
                  summary.over_capacity ? 'sprints-capacity-fill--over' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={{ transform: `scaleX(${Math.max(0, Math.min(100, fillPercent)) / 100})` }}
              />
            </div>

            {summary.over_capacity && (
              <div className="sprints-warning sprints-warning--danger" role="alert">
                Перегруз спринта: запланировано {summary.planned_total} {unitLabel} при лимите{' '}
                {summary.capacity_limit} {unitLabel}.
              </div>
            )}

            {summary.unestimated_count > 0 && (
              <div className="sprints-warning sprints-warning--amber" role="status">
                Задач без оценки ({currentSprint.capacity_unit === 'hours' ? 'часы' : 'SP'}):{' '}
                {summary.unestimated_count}.
              </div>
            )}
          </div>

          <textarea
            maxLength={MAX_SPRINT_TEXT}
            className="sprints-textarea"
            aria-label="Заметки по доступности команды"
            placeholder="Доступное время участников, ограничения и предполагаемый объём работы"
            disabled={isCompleted}
            value={currentSprint.team_availability.notes}
            onChange={event =>
              updateCurrentSprint(sprint => ({
                ...sprint,
                team_availability: {
                  ...sprint.team_availability,
                  notes: event.target.value,
                },
              }))
            }
          />
        </div>
      </section>

      <section className="sprints-section" aria-labelledby="sprint-items-heading">
        <h2 id="sprint-items-heading">4. Задачи спринта</h2>
        <div className="sprints-table-wrap" tabIndex={0} role="region" aria-label="Задачи спринта">
          <table className="sprints-table">
            <thead>
              <tr>
                <th scope="col">Название</th>
                <th scope="col">Приоритет</th>
                <th scope="col">Оценка</th>
                <th scope="col">Ответственный</th>
                <th scope="col" aria-label="Удаление" />
              </tr>
            </thead>
            {currentSprint.items.length > 0 && (
              <tbody>
                {currentSprint.items.map(item => {
                  const assigneeName = item.assignee_user_id
                    ? memberNameById.get(item.assignee_user_id) ?? 'Участник'
                    : 'Не назначен'
                  const estimateValue =
                    currentSprint.capacity_unit === 'hours'
                      ? item.estimate_hours !== null
                        ? `${item.estimate_hours} ч`
                        : 'Нет оценки'
                      : item.story_points !== null
                        ? `${item.story_points} SP`
                        : 'Нет оценки'

                  const itemPending = pendingItemIds.has(item.id)
                  return (
                    <tr key={item.id}>
                      <td>{item.title}</td>
                      <td>{BACKLOG_PRIORITY_LABELS[item.priority]}</td>
                      <td>{estimateValue}</td>
                      <td>
                        {assigneeName} · {BACKLOG_EXECUTOR_LABELS[item.executor]}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="sprints-remove-btn"
                          aria-label={`Убрать «${item.title}» из спринта`}
                          aria-busy={itemPending || undefined}
                          disabled={isCompleted || itemPending}
                          onClick={() => void handleRemoveSprintItem(item.id)}
                        >
                          {itemPending ? '…' : '✕'}
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            )}
          </table>

          {currentSprint.items.length === 0 && (
            <div className="sprints-empty-tasks">
              В спринт пока не добавлено ни одной задачи
            </div>
          )}
        </div>

        <div className="sprints-section-actions">
          <button
            type="button"
            className="sprints-secondary-btn"
            disabled={isCompleted}
            aria-expanded={pickerOpen}
            onClick={() => setPickerOpen(open => !open)}
          >
            + Добавить из бэклога
          </button>
        </div>

        {pickerOpen && !isCompleted && (
          <div className="sprints-picker" role="region" aria-label="Выбор задач из бэклога">
            <div className="sprints-picker-header">
              <span>Задачи бэклога ({availableBacklogItems.length})</span>
              <button
                type="button"
                className="sprints-ghost-btn"
                onClick={() => setPickerOpen(false)}
              >
                Скрыть
              </button>
            </div>
            {availableBacklogItems.length === 0 ? (
              <p className="sprints-empty-tasks">
                {backlogItems.length ? 'Все задачи бэклога уже добавлены в этот спринт.' : 'В бэклоге пока нет задач.'}
              </p>
            ) : (
              <div className="sprints-picker-list">
                {availableBacklogItems.map(item => {
                  const itemPending = pendingItemIds.has(item.id)
                  return (
                    <div key={item.id} className="sprints-picker-item">
                      <div>
                        <div>{item.title}</div>
                        <div className="sprints-picker-meta">
                          <span>{BACKLOG_PRIORITY_LABELS[item.priority]}</span>
                          <span>{BACKLOG_EXECUTOR_LABELS[item.executor]}</span>
                          <span>
                            {item.estimate_hours !== null ? `${item.estimate_hours} ч` : '— ч'} /{' '}
                            {item.story_points !== null ? `${item.story_points} SP` : '— SP'}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="sprints-secondary-btn"
                        disabled={itemPending}
                        aria-busy={itemPending || undefined}
                        onClick={() => void handleAddBacklogItem(item)}
                      >
                        {itemPending ? 'Добавляем…' : 'Добавить'}
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </section>

      <section className="sprints-section" aria-labelledby="sprint-plan-heading">
        <h2 id="sprint-plan-heading">5. План реализации</h2>
        {currentSprint.implementation_plan.length > 0 && (
          <>
            <div className="sprints-plan-header" aria-hidden="true">
              <span>Действие</span>
              <span>Исполнитель</span>
              <span>Ответственный</span>
              <span>Срок</span>
              <span />
            </div>
            {currentSprint.implementation_plan.map((row, index) => {
              const planKey = `plan:${index}`
              return (
                <div key={index} className="sprints-plan-row">
                  <input
                    maxLength={MAX_PLAN_ACTION}
                    className="sprints-input"
                    aria-label={`Действие ${index + 1}`}
                    placeholder="Действие"
                    disabled={isCompleted}
                    value={draftValues[planKey] ?? row.action}
                    onChange={event => {
                      setPlanError('')
                      setDraftValues(prev => ({ ...prev, [planKey]: event.target.value }))
                    }}
                    onBlur={() => commitPlanActionDraft(index, row.action)}
                    onKeyDown={event => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        commitPlanActionDraft(index, row.action)
                      } else if (event.key === 'Escape') {
                        clearDraftKey(planKey)
                        setPlanError('')
                      }
                    }}
                  />
                  <select
                    className="sprints-select"
                    aria-label={`Исполнитель ${index + 1}`}
                    disabled={isCompleted}
                    value={row.executor}
                    onChange={event =>
                      handleUpdatePlanRow(index, {
                        executor: event.target.value as BacklogExecutor,
                      })
                    }
                  >
                    <option value="human">Человек</option>
                    <option value="agent">ИИ-агент</option>
                  </select>
                  <select
                    className="sprints-select"
                    aria-label={`Ответственный ${index + 1}`}
                    disabled={isCompleted}
                    value={row.assignee_user_id ?? ''}
                    onChange={event =>
                      handleUpdatePlanRow(index, {
                        assignee_user_id: event.target.value || null,
                      })
                    }
                  >
                    <option value="">Не назначен</option>
                    {members.map(member => (
                      <option key={member.user_id} value={member.user_id}>
                        {member.name}
                      </option>
                    ))}
                  </select>
                  <RussianDateInput
                    className="sprints-input"
                    aria-label={`Срок ${index + 1}`}
                    disabled={isCompleted}
                    value={row.deadline ?? ''}
                    onChange={value =>
                      handleUpdatePlanRow(index, { deadline: value || null })
                    }
                  />
                  <button
                    type="button"
                    className="sprints-remove-btn"
                    aria-label={`Удалить действие ${index + 1}`}
                    disabled={isCompleted}
                    onClick={() => {
                      clearPlanDraftKeys()
                      setPlanError('')
                      updateCurrentSprint(sprint => ({
                        ...sprint,
                        implementation_plan: sprint.implementation_plan.filter(
                          (_, idx) => idx !== index,
                        ),
                      }))
                    }}
                  >
                    ✕
                  </button>
                </div>
              )
            })}
          </>
        )}

        {draftPlanRow && !isCompleted && (
          <div className="sprints-plan-row">
            <input
              ref={planActionInputRef}
              maxLength={MAX_PLAN_ACTION}
              className="sprints-input"
              aria-label="Новое действие"
              placeholder="Опишите действие"
              value={draftPlanRow.action}
              onChange={event => {
                setPlanError('')
                setDraftPlanRow(prev => (prev ? { ...prev, action: event.target.value } : null))
              }}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  handleCommitDraftPlanRow()
                } else if (event.key === 'Escape') {
                  setDraftPlanRow(null)
                  setPlanError('')
                }
              }}
            />
            <select
              className="sprints-select"
              aria-label="Исполнитель нового действия"
              value={draftPlanRow.executor}
              onChange={event =>
                setDraftPlanRow(prev =>
                  prev ? { ...prev, executor: event.target.value as BacklogExecutor } : null,
                )
              }
            >
              <option value="human">Человек</option>
              <option value="agent">ИИ-агент</option>
            </select>
            <select
              className="sprints-select"
              aria-label="Ответственный нового действия"
              value={draftPlanRow.assignee_user_id ?? ''}
              onChange={event =>
                setDraftPlanRow(prev =>
                  prev ? { ...prev, assignee_user_id: event.target.value || null } : null,
                )
              }
            >
              <option value="">Не назначен</option>
              {members.map(member => (
                <option key={member.user_id} value={member.user_id}>
                  {member.name}
                </option>
              ))}
            </select>
            <RussianDateInput
              className="sprints-input"
              aria-label="Срок нового действия"
              value={draftPlanRow.deadline ?? ''}
              onChange={value =>
                setDraftPlanRow(prev =>
                  prev ? { ...prev, deadline: value || null } : null,
                )
              }
            />
            <button
              type="button"
              className="sprints-remove-btn"
              aria-label="Отменить добавление действия"
              onClick={() => {
                setDraftPlanRow(null)
                setPlanError('')
              }}
            >
              ✕
            </button>
          </div>
        )}

        {planError && (
          <p className="field-error" role="alert">
            {planError}
          </p>
        )}

        <div className="sprints-section-actions">
          {draftPlanRow && !isCompleted ? (
            <button
              type="button"
              className="sprints-primary-btn"
              onClick={handleCommitDraftPlanRow}
            >
              Сохранить шаг
            </button>
          ) : (
            <button
              type="button"
              className="sprints-secondary-btn"
              disabled={isCompleted || currentSprint.implementation_plan.length >= MAX_PLAN_ITEMS}
              onClick={() => {
                setPlanError('')
                setDraftPlanRow(emptyPlanDraft())
              }}
            >
              + Добавить действие
            </button>
          )}
        </div>
      </section>

      <section className="sprints-section" aria-labelledby="sprint-dod-heading">
        <h2 id="sprint-dod-heading">6. Критерии готовности</h2>
        <textarea
          maxLength={MAX_SPRINT_TEXT}
          className="sprints-textarea"
          aria-label="Критерии готовности"
          placeholder="Что необходимо выполнить и проверить в соответствии с критериями готовности команды?"
          disabled={isCompleted}
          value={currentSprint.definition_of_done}
          onChange={event =>
            updateCurrentSprint(sprint => ({
              ...sprint,
              definition_of_done: event.target.value,
            }))
          }
        />
      </section>
    </div>
  )
}
