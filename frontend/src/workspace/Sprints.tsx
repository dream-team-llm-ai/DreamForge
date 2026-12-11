import { useState } from 'react'
import { BACKLOG_EXECUTOR_LABELS, BACKLOG_PRIORITY_LABELS } from '../api/mockBacklog'
import {
  SPRINT_STATUS_LABELS,
  canStartSprint,
  computeSprintCapacity,
  createSprintDraft,
} from '../api/mockSprints'
import type {
  BacklogExecutor,
  BacklogItemOut,
  CapacityUnit,
  ImplementationPlanItem,
  ProjectMemberOut,
  SprintDetailOut,
} from '../api/types'
import './artifact.css'
import './sprints.css'

function sanitizeHours(raw: string): number {
  const num = Number(raw)
  if (!Number.isFinite(num) || num < 0) return 0
  return Math.min(1000, num)
}

export function Sprints({
  sprints,
  activeSprintId,
  backlogItems,
  members,
  onSelectSprint,
  onChangeSprints,
  error,
}: {
  sprints: SprintDetailOut[]
  activeSprintId: string | null
  backlogItems: BacklogItemOut[]
  members: ProjectMemberOut[]
  onSelectSprint: (id: string) => void
  onChangeSprints: (next: SprintDetailOut[]) => void
  error?: boolean
}) {
  const [pickerOpen, setPickerOpen] = useState(false)

  const currentSprint =
    sprints.find(sprint => sprint.id === activeSprintId) ?? sprints[0] ?? null

  function handleCreateSprint() {
    const maxNumber = sprints.reduce((max, sprint) => Math.max(max, sprint.number), 0)
    const created = createSprintDraft(maxNumber + 1, members)
    onChangeSprints([...sprints, created])
    onSelectSprint(created.id)
    setPickerOpen(false)
  }

  if (!currentSprint) {
    return (
      <div className="artifact sprints">
        <header className="sprints-header">
          <h1>Планирование спринта</h1>
          <button type="button" className="sprints-primary-btn" onClick={handleCreateSprint}>
            + Новый спринт
          </button>
        </header>
        <p className="sprints-empty-tasks">Спринтов пока нет. Создайте первый спринт для планирования.</p>
      </div>
    )
  }

  const isCompleted = currentSprint.status === 'completed'
  const startAllowed = canStartSprint(currentSprint, sprints)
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
  ) {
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
      return {
        ...updated,
        capacity_limit: summary.capacity_limit,
        capacity_summary: summary,
        version: sprint.version + 1,
        updated_at: new Date().toISOString(),
      }
    })
    onChangeSprints(nextList)
  }

  function handleMemberHoursChange(userId: string, rawHours: string) {
    const hours = sanitizeHours(rawHours)
    const autoSyncLimit =
      currentSprint.capacity_unit === 'hours' &&
      currentSprint.capacity_limit === currentSprint.capacity_summary.available_hours

    updateCurrentSprint(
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

  function handleReserveChange(rawReserve: string) {
    const reserve_hours = sanitizeHours(rawReserve)
    const autoSyncLimit =
      currentSprint.capacity_unit === 'hours' &&
      currentSprint.capacity_limit === currentSprint.capacity_summary.available_hours

    updateCurrentSprint(
      sprint => ({
        ...sprint,
        team_availability: { ...sprint.team_availability, reserve_hours },
      }),
      { deriveLimitFromAvailability: autoSyncLimit },
    )
  }

  function handleCapacityUnitChange(unit: CapacityUnit) {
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

  function handleCapacityLimitChange(rawLimit: string) {
    const parsed = Number(rawLimit)
    const safeLimit = Number.isFinite(parsed) && parsed >= 0 ? Math.min(10000, parsed) : 0
    updateCurrentSprint(sprint => ({ ...sprint, capacity_limit: safeLimit }))
  }

  function handleAddBacklogItem(item: BacklogItemOut) {
    if (isCompleted) return
    if (currentSprint.items.some(existing => existing.id === item.id)) return
    updateCurrentSprint(sprint => ({
      ...sprint,
      items: [...sprint.items, item],
    }))
  }

  function handleRemoveSprintItem(itemId: string) {
    if (isCompleted) return
    updateCurrentSprint(sprint => ({
      ...sprint,
      items: sprint.items.filter(item => item.id !== itemId),
    }))
  }

  function handleUpdatePlanRow(index: number, patch: Partial<ImplementationPlanItem>) {
    if (isCompleted) return
    updateCurrentSprint(sprint => ({
      ...sprint,
      implementation_plan: sprint.implementation_plan.map((row, idx) =>
        idx === index ? { ...row, ...patch } : row,
      ),
    }))
  }

  const sprintItemIds = new Set(currentSprint.items.map(item => item.id))
  const availableBacklogItems = backlogItems.filter(item => !sprintItemIds.has(item.id))
  const summary = currentSprint.capacity_summary
  const unitLabel = summary.capacity_unit === 'hours' ? 'ч' : 'SP'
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
          <select
            className="sprints-selector"
            aria-label="Выбор спринта"
            value={currentSprint.id}
            onChange={event => {
              setPickerOpen(false)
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

          <button type="button" className="sprints-secondary-btn" onClick={handleCreateSprint}>
            + Новый спринт
          </button>

          {currentSprint.status === 'draft' && (
            <button
              type="button"
              className="sprints-primary-btn"
              disabled={!startAllowed}
              title={
                startAllowed
                  ? 'Перевести спринт в статус «Активный»'
                  : 'Нельзя запустить: в проекте уже есть активный спринт'
              }
              onClick={() =>
                updateCurrentSprint(sprint => ({ ...sprint, status: 'active' }))
              }
            >
              Запустить
            </button>
          )}

          {currentSprint.status === 'active' && (
            <button
              type="button"
              className="sprints-primary-btn"
              onClick={() => {
                setPickerOpen(false)
                updateCurrentSprint(sprint => ({ ...sprint, status: 'completed' }))
              }}
            >
              Завершить
            </button>
          )}
        </div>
      </header>

      {isCompleted && (
        <div className="sprints-readonly-banner" role="status">
          Спринт завершён и открыт в режиме только для чтения.
        </div>
      )}

      {currentSprint.status === 'draft' && !startAllowed && (
        <div className="sprints-warning sprints-warning--amber" role="status">
          В проекте уже есть активный спринт. Завершите его перед запуском этого спринта.
        </div>
      )}

      <section className="sprints-section" aria-labelledby="sprint-goal-heading">
        <h2 id="sprint-goal-heading">1. Цель спринта</h2>
        <textarea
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
          <label className="sprints-field">
            Начало
            <input
              type="date"
              className="sprints-input"
              disabled={isCompleted}
              value={currentSprint.start_date ?? ''}
              onChange={event =>
                updateCurrentSprint(sprint => ({
                  ...sprint,
                  start_date: event.target.value || null,
                }))
              }
            />
          </label>
          <label className="sprints-field">
            Окончание
            <input
              type="date"
              className="sprints-input"
              disabled={isCompleted}
              value={currentSprint.end_date ?? ''}
              onChange={event =>
                updateCurrentSprint(sprint => ({
                  ...sprint,
                  end_date: event.target.value || null,
                }))
              }
            />
          </label>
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
            {members.map(member => (
              <label key={member.user_id} className="sprints-member-row">
                <span className="sprints-member-name">{member.name}</span>
                <span className="sprints-hours-wrap">
                  <input
                    type="number"
                    min="0"
                    max="1000"
                    step="0.5"
                    className="sprints-hours-input"
                    aria-label={`Доступные часы: ${member.name}`}
                    disabled={isCompleted}
                    value={memberHoursById.get(member.user_id) ?? 0}
                    onChange={event =>
                      handleMemberHoursChange(member.user_id, event.target.value)
                    }
                  />
                  <span>ч</span>
                </span>
              </label>
            ))}
          </div>

          <div className="sprints-capacity-box">
            <div className="sprints-capacity-controls">
              <label className="sprints-field">
                Резерв (ч)
                <input
                  type="number"
                  min="0"
                  max="1000"
                  step="0.5"
                  className="sprints-input"
                  disabled={isCompleted}
                  value={currentSprint.team_availability.reserve_hours}
                  onChange={event => handleReserveChange(event.target.value)}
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
                  step={currentSprint.capacity_unit === 'hours' ? '0.5' : '1'}
                  className="sprints-input"
                  disabled={isCompleted}
                  value={currentSprint.capacity_limit}
                  onChange={event => handleCapacityLimitChange(event.target.value)}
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
              <span>
                Часы команды: <strong>{summary.raw_member_hours} ч</strong>
              </span>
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
                style={{ width: `${fillPercent}%` }}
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
        <div className="sprints-table-wrap">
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
                          disabled={isCompleted}
                          onClick={() => handleRemoveSprintItem(item.id)}
                        >
                          ✕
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
                Все задачи бэклога уже добавлены в спринт или бэклог пуст.
              </p>
            ) : (
              <div className="sprints-picker-list">
                {availableBacklogItems.map(item => (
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
                      onClick={() => handleAddBacklogItem(item)}
                    >
                      Добавить
                    </button>
                  </div>
                ))}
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
            {currentSprint.implementation_plan.map((row, index) => (
              <div key={index} className="sprints-plan-row">
                <input
                  className="sprints-input"
                  aria-label={`Действие ${index + 1}`}
                  placeholder="Действие"
                  disabled={isCompleted}
                  value={row.action}
                  onChange={event =>
                    handleUpdatePlanRow(index, { action: event.target.value })
                  }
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
                <input
                  type="date"
                  className="sprints-input"
                  aria-label={`Срок ${index + 1}`}
                  disabled={isCompleted}
                  value={row.deadline ?? ''}
                  onChange={event =>
                    handleUpdatePlanRow(index, { deadline: event.target.value || null })
                  }
                />
                <button
                  type="button"
                  className="sprints-remove-btn"
                  aria-label={`Удалить действие ${index + 1}`}
                  disabled={isCompleted}
                  onClick={() =>
                    updateCurrentSprint(sprint => ({
                      ...sprint,
                      implementation_plan: sprint.implementation_plan.filter(
                        (_, idx) => idx !== index,
                      ),
                    }))
                  }
                >
                  ✕
                </button>
              </div>
            ))}
          </>
        )}

        <div className="sprints-section-actions">
          <button
            type="button"
            className="sprints-secondary-btn"
            disabled={isCompleted}
            onClick={() =>
              updateCurrentSprint(sprint => ({
                ...sprint,
                implementation_plan: [
                  ...sprint.implementation_plan,
                  { action: '', executor: 'human', assignee_user_id: null, deadline: null },
                ],
              }))
            }
          >
            + Добавить действие
          </button>
        </div>
      </section>

      <section className="sprints-section" aria-labelledby="sprint-dod-heading">
        <h2 id="sprint-dod-heading">6. Критерии готовности</h2>
        <textarea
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

      {error && (
        <p className="field-error" role="alert">
          Не удалось сохранить спринты в этом браузере.
        </p>
      )}
    </div>
  )
}
