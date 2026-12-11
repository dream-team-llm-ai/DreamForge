import { useEffect, useRef, useState } from 'react'
import { MAX_STORY_MAP_NODES, canAddStoryMapNodes, countStoryMapNodes } from '../api/mockStoryMap'
import type { StoryMapData, UsmGoal, UsmRole, UsmTask } from '../api/types'
import { Icon, IconButton } from './Icon'
import './artifact.css'
import './storyMap.css'

function findTaskInRole(role: UsmRole | null, taskId: string | null): { goal: UsmGoal; task: UsmTask } | null {
  if (!role || !taskId) return null
  for (const goal of role.goals) {
    const task = goal.tasks.find((item) => item.id === taskId)
    if (task) return { goal, task }
  }
  return null
}

function firstTaskInRole(role: UsmRole | null): UsmTask | null {
  if (!role) return null
  for (const goal of role.goals) {
    if (goal.tasks.length > 0) return goal.tasks[0]
  }
  return null
}

export function StoryMap({ value, onChange, error }: {
  value: StoryMapData
  onChange: (next: StoryMapData) => void
  error?: boolean
}) {
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(value.roles[0]?.id ?? null)
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(
    firstTaskInRole(value.roles[0] ?? null)?.id ?? null,
  )
  const [focusTarget, setFocusTarget] = useState<'role' | 'task' | null>(null)
  const roleInputRef = useRef<HTMLInputElement | null>(null)
  const taskTitleRef = useRef<HTMLInputElement | null>(null)

  const totalNodes = countStoryMapNodes(value)
  const canAdd = canAddStoryMapNodes(value, 1)

  const activeRole = value.roles.find((role) => role.id === selectedRoleId) ?? value.roles[0] ?? null
  const activeTaskMatch = findTaskInRole(activeRole, selectedTaskId)
  const fallbackTask = activeTaskMatch ? null : firstTaskInRole(activeRole)
  const activeTask = activeTaskMatch?.task ?? fallbackTask

  useEffect(() => {
    if (focusTarget === 'role' && roleInputRef.current) {
      roleInputRef.current.focus()
      setFocusTarget(null)
    } else if (focusTarget === 'task' && taskTitleRef.current) {
      taskTitleRef.current.focus()
      setFocusTarget(null)
    }
  }, [focusTarget, activeRole?.id, activeTask?.id])

  function updateRole(roleId: string, updater: (role: UsmRole) => UsmRole) {
    onChange({
      roles: value.roles.map((role) => (role.id === roleId ? updater(role) : role)),
    })
  }

  function handleSelectRole(roleId: string) {
    setSelectedRoleId(roleId)
    const targetRole = value.roles.find((role) => role.id === roleId) ?? null
    setSelectedTaskId(firstTaskInRole(targetRole)?.id ?? null)
  }

  function handleAddRole() {
    if (!canAdd) return
    const newRole: UsmRole = {
      id: crypto.randomUUID(),
      name: '',
      goals: [
        {
          id: crypto.randomUUID(),
          title: 'Цель 1',
          tasks: [],
        },
      ],
    }
    // Если добавление роли с первой целью превышает лимит, создаём только роль без цели.
    const nextRole = canAddStoryMapNodes(value, 2)
      ? newRole
      : { ...newRole, goals: [] }

    onChange({ roles: [...value.roles, nextRole] })
    setSelectedRoleId(nextRole.id)
    setSelectedTaskId(null)
    setFocusTarget('role')
  }

  function handleDeleteRole(roleId: string) {
    const nextRoles = value.roles.filter((role) => role.id !== roleId)
    onChange({ roles: nextRoles })
    if (activeRole?.id === roleId) {
      const nextActive = nextRoles[0] ?? null
      setSelectedRoleId(nextActive?.id ?? null)
      setSelectedTaskId(firstTaskInRole(nextActive)?.id ?? null)
    }
  }

  function handleAddGoal() {
    if (!activeRole || !canAdd) return
    const newGoal: UsmGoal = {
      id: crypto.randomUUID(),
      title: `Цель ${activeRole.goals.length + 1}`,
      tasks: [],
    }
    updateRole(activeRole.id, (role) => ({
      ...role,
      goals: [...role.goals, newGoal],
    }))
  }

  function handleRenameGoal(goalId: string, title: string) {
    if (!activeRole) return
    updateRole(activeRole.id, (role) => ({
      ...role,
      goals: role.goals.map((goal) => (goal.id === goalId ? { ...goal, title } : goal)),
    }))
  }

  function handleDeleteGoal(goalId: string) {
    if (!activeRole) return
    const removedGoal = activeRole.goals.find((goal) => goal.id === goalId)
    updateRole(activeRole.id, (role) => ({
      ...role,
      goals: role.goals.filter((goal) => goal.id !== goalId),
    }))
    if (removedGoal?.tasks.some((task) => task.id === activeTask?.id)) {
      setSelectedTaskId(null)
    }
  }

  function handleAddTask(goalId: string) {
    if (!activeRole || !canAdd) return
    const newTask: UsmTask = {
      id: crypto.randomUUID(),
      title: '',
      short_description: '',
      description: '',
      expected_result: '',
    }
    updateRole(activeRole.id, (role) => ({
      ...role,
      goals: role.goals.map((goal) => (
        goal.id === goalId ? { ...goal, tasks: [...goal.tasks, newTask] } : goal
      )),
    }))
    setSelectedTaskId(newTask.id)
    setFocusTarget('task')
  }

  function handleUpdateSelectedTask(patch: Partial<Omit<UsmTask, 'id'>>) {
    if (!activeRole || !activeTask) return
    updateRole(activeRole.id, (role) => ({
      ...role,
      goals: role.goals.map((goal) => ({
        ...goal,
        tasks: goal.tasks.map((task) => (task.id === activeTask.id ? { ...task, ...patch } : task)),
      })),
    }))
  }

  function handleDeleteSelectedTask() {
    if (!activeRole || !activeTask) return
    const targetId = activeTask.id
    updateRole(activeRole.id, (role) => ({
      ...role,
      goals: role.goals.map((goal) => ({
        ...goal,
        tasks: goal.tasks.filter((task) => task.id !== targetId),
      })),
    }))
    setSelectedTaskId(null)
  }

  return (
    <div className="artifact story-map">
      <header className="story-map-header">
        <h1>User Story Map</h1>
        <div className="story-map-header-actions">
          {!canAdd && (
            <span className="story-map-limit" role="status">
              Лимит {totalNodes}/{MAX_STORY_MAP_NODES} узлов
            </span>
          )}
          <button type="button" className="story-map-btn-soft" onClick={handleAddRole} disabled={!canAdd}>
            + Добавить роль
          </button>
        </div>
      </header>

      {!activeRole ? (
        <div className="story-map-empty">
          <p>В карте пока нет ролей пользователей. Добавьте первую роль, чтобы построить цели и задачи.</p>
          <button type="button" className="story-map-btn-soft" onClick={handleAddRole} disabled={!canAdd}>
            + Добавить роль
          </button>
        </div>
      ) : (
        <div className="story-map-layout">
          <div className="story-map-left">
            <div className="story-map-role-section">
              {value.roles.length > 1 && (
                <div className="story-map-role-tabs" role="tablist" aria-label="Роли пользователей">
                  {value.roles.map((role, index) => {
                    const isCurrent = role.id === activeRole.id
                    return (
                      <button
                        key={role.id}
                        type="button"
                        role="tab"
                        aria-selected={isCurrent}
                        className={`story-map-role-tab${isCurrent ? ' story-map-role-tab--active' : ''}`}
                        onClick={() => handleSelectRole(role.id)}
                      >
                        {role.name.trim() || `Роль ${index + 1}`}
                      </button>
                    )
                  })}
                </div>
              )}

              <div className="story-map-role-box">
                <input
                  ref={roleInputRef}
                  className="story-map-role-input"
                  aria-label="Роль пользователя"
                  placeholder="Роль пользователя"
                  value={activeRole.name}
                  onChange={(event) => updateRole(activeRole.id, (role) => ({ ...role, name: event.target.value }))}
                />
                <IconButton
                  icon="ikr-delete"
                  label="Удалить роль"
                  onClick={() => handleDeleteRole(activeRole.id)}
                />
              </div>
            </div>

            <div className="story-map-goals">
              {activeRole.goals.map((goal, goalIndex) => (
                <section key={goal.id} className="story-map-goal" aria-label={goal.title || `Цель ${goalIndex + 1}`}>
                  <div className="story-map-goal-header">
                    <textarea
                      rows={1}
                      className="story-map-goal-input"
                      aria-label={`Название цели ${goalIndex + 1}`}
                      placeholder={`Цель ${goalIndex + 1}`}
                      value={goal.title}
                      onChange={(event) => handleRenameGoal(goal.id, event.target.value)}
                    />
                    <IconButton
                      icon="ikr-delete"
                      label={`Удалить цель ${goalIndex + 1}`}
                      onClick={() => handleDeleteGoal(goal.id)}
                    />
                  </div>

                  {goal.tasks.map((task) => {
                    const isSelected = activeTask?.id === task.id
                    return (
                      <button
                        key={task.id}
                        type="button"
                        className={`story-map-task${isSelected ? ' story-map-task--active' : ''}`}
                        aria-pressed={isSelected}
                        onClick={() => setSelectedTaskId(task.id)}
                      >
                        <span className={`story-map-task-title${task.title ? '' : ' story-map-task-title--placeholder'}`}>
                          {task.title || 'Название задачи'}
                        </span>
                        <span className="story-map-task-desc">
                          {task.short_description || 'Краткое описание реализации в продукте'}
                        </span>
                      </button>
                    )
                  })}

                  <button
                    type="button"
                    className="story-map-btn-soft"
                    onClick={() => handleAddTask(goal.id)}
                    disabled={!canAdd}
                  >
                    + Добавить задачу
                  </button>
                </section>
              ))}

              <button
                type="button"
                className="story-map-btn-soft story-map-add-goal"
                onClick={handleAddGoal}
                disabled={!canAdd}
              >
                + Добавить цель
              </button>
            </div>
          </div>

          <aside className="story-map-inspector" aria-label="Выбранная задача">
            <div className="story-map-inspector-header">
              <h2>Выбранная задача</h2>
              {activeTask && (
                <button
                  type="button"
                  className="story-map-delete-task"
                  onClick={handleDeleteSelectedTask}
                  aria-label="Удалить выбранную задачу"
                >
                  <Icon name="ikr-delete" />
                  <span>Удалить</span>
                </button>
              )}
            </div>

            {activeTask ? (
              <div className="story-map-inspector-fields">
                <label className="story-map-field">
                  <span>Название</span>
                  <input
                    ref={taskTitleRef}
                    className="story-map-field-input"
                    placeholder="Название задачи"
                    value={activeTask.title}
                    onChange={(event) => handleUpdateSelectedTask({ title: event.target.value })}
                  />
                </label>

                <label className="story-map-field">
                  <span>Краткое описание</span>
                  <textarea
                    rows={2}
                    className="artifact-textarea story-map-field-short"
                    placeholder="Краткое описание реализации в продукте"
                    value={activeTask.short_description}
                    onChange={(event) => handleUpdateSelectedTask({ short_description: event.target.value })}
                  />
                </label>

                <label className="story-map-field">
                  <span>Полное описание</span>
                  <textarea
                    className="artifact-textarea story-map-field-textarea"
                    placeholder="Как задача реализуется в продукте"
                    value={activeTask.description}
                    onChange={(event) => handleUpdateSelectedTask({ description: event.target.value })}
                  />
                </label>

                <label className="story-map-field">
                  <span>Ожидаемый результат</span>
                  <textarea
                    className="artifact-textarea story-map-field-textarea"
                    placeholder="Что получит пользователь"
                    value={activeTask.expected_result}
                    onChange={(event) => handleUpdateSelectedTask({ expected_result: event.target.value })}
                  />
                </label>
              </div>
            ) : (
              <p className="story-map-inspector-empty">
                Выберите задачу слева или нажмите «+ Добавить задачу», чтобы заполнить описание и ожидаемый результат.
              </p>
            )}
          </aside>
        </div>
      )}

      {error && <p className="field-error" role="alert">Не удалось сохранить User Story Map в этом браузере.</p>}
    </div>
  )
}
