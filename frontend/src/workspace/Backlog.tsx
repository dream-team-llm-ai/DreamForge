import { ApiError, errorMessage } from '../api/client'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  BACKLOG_EXECUTOR_LABELS,
  BACKLOG_PRIORITY_LABELS,
  BACKLOG_STATUS_LABELS,
  BACKLOG_TYPE_LABELS,
  DEFAULT_BACKLOG_FILTERS,
  MAX_BACKLOG_QUERY_LENGTH,
  buildAgentBrief,
  filterBacklogItems,
  reorderBacklogItems,
  type BacklogFilters,
} from '../api/backlog'
import type {
  AgentBriefOut,
  BacklogExecutor,
  BacklogItemOut,
  BacklogItemCreate,
  BacklogItemUpdate,
  BacklogReorderRequest,
  BacklogItemType,
  BacklogPriority,
  BacklogStatus,
  ProjectMemberOut,
} from '../api/types'
import { Icon, IconButton } from './Icon'
import { captureOpener, focusInsideDialog, restoreOpenerFocus } from '../dialogFocus'
import './artifact.css'
import './backlog.css'

const BACKLOG_TRANSFER = 'application/x-dreamforge-backlog'

const ITEM_TYPES: BacklogItemType[] = ['story', 'task', 'bug', 'improvement']
const PRIORITIES: BacklogPriority[] = ['low', 'medium', 'high', 'critical']
const STATUSES: BacklogStatus[] = ['todo', 'in_progress', 'done']
const EXECUTORS: BacklogExecutor[] = ['human', 'agent']

interface BacklogFormState {
  title: string
  item_type: BacklogItemType
  priority: BacklogPriority
  status: BacklogStatus
  epic: string
  assignee_user_id: string
  executor: BacklogExecutor
  executor_reason: string
  estimate_hours: string
  story_points: string
  acceptance_criteria: string[]
}

function toFormState(item?: BacklogItemOut | null): BacklogFormState {
  if (!item) {
    return {
      title: '',
      item_type: 'story',
      priority: 'medium',
      status: 'todo',
      epic: '',
      assignee_user_id: '',
      executor: 'human',
      executor_reason: '',
      estimate_hours: '',
      story_points: '',
      acceptance_criteria: [''],
    }
  }
  return {
    title: item.title,
    item_type: item.item_type,
    priority: item.priority,
    status: item.status,
    epic: item.epic,
    assignee_user_id: item.assignee_user_id ?? '',
    executor: item.executor,
    executor_reason: item.executor_reason,
    estimate_hours: item.estimate_hours !== null ? String(item.estimate_hours) : '',
    story_points: item.story_points !== null ? String(item.story_points) : '',
    acceptance_criteria: item.acceptance_criteria.length > 0 ? [...item.acceptance_criteria] : [''],
  }
}

const MAX_BACKLOG_TITLE = 255
const MAX_BACKLOG_EPIC = 200
const MAX_BACKLOG_REASON = 1000
const MAX_BACKLOG_CRITERIA = 20
const MAX_BACKLOG_CRITERION_LEN = 500
const MAX_ESTIMATE_HOURS = 10_000
const MAX_STORY_POINTS = 1000

function parseEstimateHours(raw: string): { ok: true; value: number | null } | { ok: false; error: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: true, value: null }
  const num = Number(trimmed)
  if (!Number.isFinite(num) || num < 0 || num > MAX_ESTIMATE_HOURS) {
    return { ok: false, error: `Оценка в часах должна быть от 0 до ${MAX_ESTIMATE_HOURS}.` }
  }
  return { ok: true, value: num }
}

function parseStoryPoints(raw: string): { ok: true; value: number | null } | { ok: false; error: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: true, value: null }
  const num = Number(trimmed)
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0 || num > MAX_STORY_POINTS) {
    return { ok: false, error: `Story Points должны быть целым числом от 0 до ${MAX_STORY_POINTS}.` }
  }
  return { ok: true, value: num }
}

export function Backlog({
  items,
  visibleItems,
  members,
  onCreate,
  onUpdate,
  onDelete,
  onReorder,
  backlogVersion,
  filters: controlledFilters,
  onFiltersChange,
  filterStatus = 'idle',
  onSelectItem,
  onLoadAgentBrief,
  error,
}: {
  items: BacklogItemOut[]
  visibleItems?: BacklogItemOut[]
  members: ProjectMemberOut[]
  onCreate: (data: BacklogItemCreate) => Promise<BacklogItemOut>
  onUpdate: (id: string, data: BacklogItemUpdate) => Promise<BacklogItemOut>
  onDelete: (id: string) => Promise<void>
  onReorder: (request: BacklogReorderRequest) => Promise<void>
  backlogVersion: number
  filters?: BacklogFilters
  onFiltersChange?: (next: BacklogFilters) => void
  filterStatus?: 'idle' | 'loading'
  onSelectItem?: (id: string | null) => void
  onLoadAgentBrief?: (itemId: string) => Promise<AgentBriefOut>
  error?: string
}) {
  const [internalFilters, setInternalFilters] = useState<BacklogFilters>(DEFAULT_BACKLOG_FILTERS)
  const filters = controlledFilters ?? internalFilters
  function updateFilters(updater: (prev: BacklogFilters) => BacklogFilters) {
    const next = updater(filters)
    if (onFiltersChange) onFiltersChange(next)
    else setInternalFilters(next)
  }
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [editingItem, setEditingItem] = useState<BacklogItemOut | 'new' | null>(null)
  const [form, setForm] = useState<BacklogFormState>(() => toFormState())
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const copyTimerRef = useRef<number | null>(null)
  const mountedRef = useRef(true)
  const saveLock = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
  }, [])
  const [briefItem, setBriefItem] = useState<BacklogItemOut | null>(null)
  const [loadedBrief, setLoadedBrief] = useState<AgentBriefOut | null>(null)
  const [briefLoading, setBriefLoading] = useState(false)
  const [briefError, setBriefError] = useState('')
  const briefRequestIdRef = useRef(0)
  const [copiedBrief, setCopiedBrief] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const deleteLock = useRef(false)
  const editDialogRef = useRef<HTMLDialogElement | null>(null)
  const briefDialogRef = useRef<HTMLDialogElement | null>(null)
  const titleInputRef = useRef<HTMLInputElement | null>(null)
  const briefCloseRef = useRef<HTMLButtonElement | null>(null)
  const editOpenerRef = useRef<HTMLElement | null>(null)
  const briefOpenerRef = useRef<HTMLElement | null>(null)
  const createBtnRef = useRef<HTMLButtonElement | null>(null)
  const lastSavedIdRef = useRef<string | null>(null)
  const tableWrapRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    function handlePointerDown(event: PointerEvent) {
      const wrap = tableWrapRef.current
      if (!wrap) return
      const openMenus = wrap.querySelectorAll('details.backlog-action-menu[open]')
      if (!openMenus.length) return
      const target = event.target
      let closedAny = false
      for (const menu of openMenus) {
        if (!(target instanceof Node) || !menu.contains(target)) {
          menu.removeAttribute('open')
          closedAny = true
        }
      }
      if (closedAny && (!(target instanceof Node) || !wrap.contains(target))) {
        setConfirmDeleteId(null)
      }
    }

    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
  }, [])

  useEffect(() => {
    const dialog = editDialogRef.current
    if (!dialog) return
    if (editingItem !== null) {
      if (!dialog.open) {
        editOpenerRef.current = captureOpener()
        lastSavedIdRef.current = null
        dialog.showModal()
        focusInsideDialog(dialog, titleInputRef.current)
      }
    } else if (dialog.open) {
      dialog.close()
      const savedId = lastSavedIdRef.current
      restoreOpenerFocus(
        editOpenerRef.current,
        () => (savedId ? document.getElementById(`search-item-${savedId}`) : null) ?? createBtnRef.current,
      )
      editOpenerRef.current = null
      lastSavedIdRef.current = null
    }
  }, [editingItem])

  useEffect(() => {
    const dialog = briefDialogRef.current
    if (!dialog) return
    if (briefItem !== null) {
      if (!dialog.open) {
        briefOpenerRef.current = captureOpener()
        dialog.showModal()
        focusInsideDialog(dialog, briefCloseRef.current)
      }
    } else if (dialog.open) {
      dialog.close()
      restoreOpenerFocus(briefOpenerRef.current, () => createBtnRef.current)
      briefOpenerRef.current = null
    }
  }, [briefItem])

  const hasActiveFilters = Boolean(
    filters.search.trim() || filters.item_type || filters.priority || filters.status || filters.executor,
  )
  const filteredItems = visibleItems && hasActiveFilters ? visibleItems : filterBacklogItems(items, filters)

  const memberNameById = new Map(members.map(member => [member.user_id, member.name]))

  function closeRowMenu(element: HTMLElement | null) {
    const menu = element?.closest('details.backlog-action-menu')
    if (menu instanceof HTMLDetailsElement) menu.open = false
  }

  function handleMenuToggle(currentMenu: HTMLDetailsElement, itemId: string) {
    if (!currentMenu.open) {
      if (confirmDeleteId === itemId) setConfirmDeleteId(null)
      return
    }
    const wrap = tableWrapRef.current
    if (!wrap) return
    const openMenus = wrap.querySelectorAll('details.backlog-action-menu[open]')
    for (const menu of openMenus) {
      if (menu !== currentMenu) menu.removeAttribute('open')
    }
    if (confirmDeleteId && confirmDeleteId !== itemId) setConfirmDeleteId(null)
  }

  function selectRow(id: string | null) {
    setSelectedId(id)
    onSelectItem?.(id)
  }

  function openCreateModal() {
    setForm(toFormState())
    setFormError('')
    setEditingItem('new')
  }

  function findCurrentItem(id: string) {
    const full = items.find(item => item.id === id)
    const visible = hasActiveFilters ? visibleItems?.find(item => item.id === id) : undefined
    return visible && (!full || full.version <= visible.version) ? visible : full
  }

  function openEditModal(item: BacklogItemOut) {
    const current = findCurrentItem(item.id) ?? item
    setForm(toFormState(current))
    setFormError('')
    setEditingItem(current)
  }

  async function handleDelete(id: string) {
    if (deleteLock.current) return
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id)
      return
    }
    deleteLock.current = true
    setDeletingId(id)
    try {
      await onDelete(id)
      if (!mountedRef.current) return
      setConfirmDeleteId(null)
      if (selectedId === id) selectRow(null)
      if (briefItem?.id === id) closeBrief()
    } catch {
      // Ошибка отображается через состояние бэклога. Подтверждение остаётся открытым для повтора.
    } finally {
      deleteLock.current = false
      if (mountedRef.current) setDeletingId(null)
    }
  }

  function openBrief(item: BacklogItemOut) {
    setCopiedBrief(false)
    setBriefItem(item)
    setBriefError('')
    setLoadedBrief(null)
    if (!onLoadAgentBrief) {
      setBriefLoading(false)
      return
    }
    const requestId = ++briefRequestIdRef.current
    setBriefLoading(true)
    void onLoadAgentBrief(item.id)
      .then(brief => {
        if (mountedRef.current && briefRequestIdRef.current === requestId) {
          setLoadedBrief(brief)
        }
      })
      .catch(err => {
        if (mountedRef.current && briefRequestIdRef.current === requestId) {
          setBriefError(errorMessage(err, 'Не удалось загрузить AgentBrief.'))
        }
      })
      .finally(() => {
        if (mountedRef.current && briefRequestIdRef.current === requestId) {
          setBriefLoading(false)
        }
      })
  }

  function closeBrief() {
    briefRequestIdRef.current += 1
    setBriefItem(null)
    setLoadedBrief(null)
    setBriefError('')
    setBriefLoading(false)
  }

  async function handleSaveForm(event: FormEvent) {
    event.preventDefault()
    if (!editingItem || saveLock.current) return
    const cleanTitle = form.title.trim()
    if (!cleanTitle) {
      setFormError('Введите название задачи')
      return
    }
    if (cleanTitle.length > MAX_BACKLOG_TITLE) {
      setFormError(`Название задачи не должно превышать ${MAX_BACKLOG_TITLE} символов.`)
      return
    }
    const hoursParsed = parseEstimateHours(form.estimate_hours)
    if (!hoursParsed.ok) {
      setFormError(hoursParsed.error)
      return
    }
    const spParsed = parseStoryPoints(form.story_points)
    if (!spParsed.ok) {
      setFormError(spParsed.error)
      return
    }
    const cleanCriteria = form.acceptance_criteria.map(c => c.trim()).filter(Boolean)
    if (cleanCriteria.length > MAX_BACKLOG_CRITERIA) {
      setFormError(`Можно указать не более ${MAX_BACKLOG_CRITERIA} критериев приёмки.`)
      return
    }
    if (cleanCriteria.some(c => c.length > MAX_BACKLOG_CRITERION_LEN)) {
      setFormError(`Каждый критерий приёмки не должен превышать ${MAX_BACKLOG_CRITERION_LEN} символов.`)
      return
    }
    saveLock.current = true
    setSaving(true)
    setFormError('')
    try {
      const current = editingItem === 'new' ? null : findCurrentItem(editingItem.id)
      if (editingItem !== 'new' && (!current || current.version !== editingItem.version)) {
        if (current) setEditingItem(current)
        throw new ApiError(
          409,
          'BACKLOG_VERSION_CONFLICT',
          current
            ? 'Задача изменилась после открытия формы. Нажмите «Сохранить» ещё раз, чтобы перезаписать актуальную версию.'
            : 'Задача была удалена другим пользователем.',
        )
      }
      const payload: BacklogItemCreate = {
        title: cleanTitle, item_type: form.item_type, priority: form.priority, status: form.status,
        epic: form.epic.trim().slice(0, MAX_BACKLOG_EPIC), assignee_user_id: form.assignee_user_id || null,
        executor: form.executor, executor_reason: form.executor_reason.trim().slice(0, MAX_BACKLOG_REASON),
        estimate_hours: hoursParsed.value, story_points: spParsed.value, acceptance_criteria: cleanCriteria,
      }
      const saved = current
        ? await onUpdate(current.id, { ...payload, expected_version: current.version })
        : await onCreate(payload)
      selectRow(saved.id)
      lastSavedIdRef.current = saved.id
      setEditingItem(null)
    } catch (error) {
      setFormError(errorMessage(error, 'Не удалось сохранить задачу.'))
    } finally {
      saveLock.current = false
      setSaving(false)
    }
  }

  async function moveItem(itemId: string, targetIndex: number) {
    try {
      const order = reorderBacklogItems(items, itemId, targetIndex)
      const index = order.findIndex(item => item.id === itemId)
      if (index < 0) return
      await onReorder({ item_id: itemId, after_item_id: order[index - 1]?.id ?? null, backlog_version: backlogVersion })
    } catch {
      // Ошибка сохранения отображается рядом с бэклогом.
    }
  }

  function moveRelative(itemId: string, direction: -1 | 1) {
    const visibleIndex = filteredItems.findIndex(item => item.id === itemId)
    const neighbor = filteredItems[visibleIndex + direction]
    if (!neighbor) return
    const targetIndex = items.findIndex(item => item.id === neighbor.id)
    if (targetIndex === -1) return
    void moveItem(itemId, targetIndex)
  }

  async function handleCopyBrief(markdown: string) {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = null
    }
    try {
      await navigator.clipboard.writeText(markdown)
      if (!mountedRef.current) return
      setCopiedBrief(true)
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null
        if (mountedRef.current) setCopiedBrief(false)
      }, 1800)
    } catch {
      if (mountedRef.current) setCopiedBrief(false)
    }
  }

  const activeBrief = briefItem
    ? loadedBrief ?? (onLoadAgentBrief ? null : buildAgentBrief(briefItem, members))
    : null

  return (
    <div className="artifact backlog">
      <header className="backlog-header">
        <h1>Бэклог продукта</h1>
        <button ref={createBtnRef} type="button" className="backlog-primary-btn" onClick={openCreateModal}>
          + Новая задача
        </button>
      </header>

      {items.length > 0 && (
        <div className="backlog-filters" role="search" aria-label="Фильтры бэклога">
          <input
            type="search"
            className="backlog-search"
            maxLength={MAX_BACKLOG_QUERY_LENGTH}
            aria-label="Поиск по бэклогу"
            placeholder="Поиск по бэклогу"
            value={filters.search}
            onChange={event => updateFilters(prev => ({ ...prev, search: event.target.value }))}
          />

          <select
            className="backlog-filter-select"
            aria-label="Фильтр по типу"
            value={filters.item_type}
            onChange={event =>
              updateFilters(prev => ({ ...prev, item_type: event.target.value as BacklogItemType | '' }))
            }
          >
            <option value="">Тип</option>
            {ITEM_TYPES.map(type => (
              <option key={type} value={type}>
                {BACKLOG_TYPE_LABELS[type]}
              </option>
            ))}
          </select>

          <select
            className="backlog-filter-select"
            aria-label="Фильтр по приоритету"
            value={filters.priority}
            onChange={event =>
              updateFilters(prev => ({ ...prev, priority: event.target.value as BacklogPriority | '' }))
            }
          >
            <option value="">Приоритет</option>
            {PRIORITIES.map(priority => (
              <option key={priority} value={priority}>
                {BACKLOG_PRIORITY_LABELS[priority]}
              </option>
            ))}
          </select>

          <select
            className="backlog-filter-select"
            aria-label="Фильтр по статусу"
            value={filters.status}
            onChange={event =>
              updateFilters(prev => ({ ...prev, status: event.target.value as BacklogStatus | '' }))
            }
          >
            <option value="">Статус</option>
            {STATUSES.map(status => (
              <option key={status} value={status}>
                {BACKLOG_STATUS_LABELS[status]}
              </option>
            ))}
          </select>

          <select
            className="backlog-filter-select"
            aria-label="Фильтр по исполнителю"
            value={filters.executor}
            onChange={event =>
              updateFilters(prev => ({ ...prev, executor: event.target.value as BacklogExecutor | '' }))
            }
          >
            <option value="">Исполнитель</option>
            {EXECUTORS.map(executor => (
              <option key={executor} value={executor}>
                {BACKLOG_EXECUTOR_LABELS[executor]}
              </option>
            ))}
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              className="backlog-ghost-btn"
              onClick={() => updateFilters(() => DEFAULT_BACKLOG_FILTERS)}
            >
              Сбросить
            </button>
          )}

          {filterStatus === 'loading' && (
            <span className="backlog-filter-status" role="status">
              Обновляем…
            </span>
          )}
        </div>
      )}

      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}

      <div ref={tableWrapRef} className="backlog-table-wrap">
        {items.length === 0 ? (
          <div className="backlog-empty">
            <div className="backlog-empty-circle" aria-hidden="true">
              <Icon name="backlog-tab" />
            </div>
            <h2>Бэклог пока пуст</h2>
            <p>
              Добавьте первую задачу: пользовательскую историю, задачу, ошибку или улучшение.
              ИИ-тренер поможет с декомпозицией и критериями приёмки.
            </p>
            <button type="button" className="backlog-primary-btn" onClick={openCreateModal}>
              + Добавить первую задачу
            </button>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="backlog-empty">
            <h2>Ничего не найдено</h2>
            <p>По выбранным фильтрам и поисковому запросу задач не найдено.</p>
            <button
              type="button"
              className="backlog-secondary-btn"
              onClick={() => updateFilters(() => DEFAULT_BACKLOG_FILTERS)}
            >
              Сбросить фильтры
            </button>
          </div>
        ) : (
          <div className="backlog-table-scroll">
            <table className="backlog-table">
              <thead>
                <tr>
                  <th scope="col">Название</th>
                  <th scope="col">Тип</th>
                  <th scope="col">Приоритет</th>
                  <th scope="col">Статус</th>
                  <th scope="col">Ответственный</th>
                  <th scope="col">Действия</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item, visibleIndex) => {
                  const assigneeName = item.assignee_user_id
                    ? memberNameById.get(item.assignee_user_id) ?? 'Участник'
                    : 'Не назначен'
                  const targetFullIndex = items.findIndex(entry => entry.id === item.id)

                  return (
                    <tr
                      key={item.id}
                      id={`search-item-${item.id}`}
                      tabIndex={-1}
                      draggable
                      className={[
                        'backlog-row',
                        selectedId === item.id ? 'backlog-row--selected' : '',
                        draggedId === item.id ? 'backlog-row--dragged' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      onDragStart={event => {
                        event.dataTransfer.setData(BACKLOG_TRANSFER, item.id)
                        event.dataTransfer.effectAllowed = 'move'
                        setDraggedId(item.id)
                      }}
                      onDragEnd={() => setDraggedId(null)}
                      onDragOver={event => {
                        if (!event.dataTransfer.types.includes(BACKLOG_TRANSFER)) return
                        event.preventDefault()
                        event.dataTransfer.dropEffect = 'move'
                      }}
                      onDrop={event => {
                        const sourceId = event.dataTransfer.getData(BACKLOG_TRANSFER)
                        if (!sourceId || sourceId === item.id || targetFullIndex === -1) return
                        event.preventDefault()
                        void moveItem(sourceId, targetFullIndex)
                        setDraggedId(null)
                      }}
                    >
                      <td>
                        <div className="backlog-title-cell">
                          <span className="backlog-drag-handle" aria-hidden="true" title="Перетащите для изменения порядка">
                            ⋮⋮
                          </span>
                          <div className="backlog-title-main">
                            <button
                              type="button"
                              className="backlog-title-btn"
                              onClick={() => selectRow(selectedId === item.id ? null : item.id)}
                            >
                              {item.title}
                            </button>
                            {(item.epic || item.estimate_hours !== null || item.story_points !== null) && (
                              <div className="backlog-meta-row">
                                {item.epic && <span className="backlog-meta-chip">{item.epic}</span>}
                                {item.estimate_hours !== null && (
                                  <span className="backlog-meta-chip">{item.estimate_hours} ч</span>
                                )}
                                {item.story_points !== null && (
                                  <span className="backlog-meta-chip">{item.story_points} SP</span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className="backlog-pill backlog-pill--type">
                          {BACKLOG_TYPE_LABELS[item.item_type]}
                        </span>
                      </td>
                      <td>
                        <span className={`backlog-pill backlog-pill--priority-${item.priority}`}>
                          {BACKLOG_PRIORITY_LABELS[item.priority]}
                        </span>
                      </td>
                      <td>
                        <span className={`backlog-pill backlog-pill--status-${item.status}`}>
                          {BACKLOG_STATUS_LABELS[item.status]}
                        </span>
                      </td>
                      <td>
                        <div className="backlog-assignee-cell">
                          <span className="backlog-assignee-name">{assigneeName}</span>
                          <span className={`backlog-executor-badge backlog-executor-badge--${item.executor}`}>
                            {BACKLOG_EXECUTOR_LABELS[item.executor]}
                          </span>
                        </div>
                      </td>
                      <td>
                        <details
                          className="backlog-action-menu"
                          onToggle={event => handleMenuToggle(event.currentTarget, item.id)}
                          onKeyDown={event => {
                            if (event.key !== 'Escape' || !event.currentTarget.open) return
                            event.preventDefault()
                            event.stopPropagation()
                            if (confirmDeleteId === item.id) setConfirmDeleteId(null)
                            event.currentTarget.open = false
                            event.currentTarget.querySelector('summary')?.focus()
                          }}
                        >
                          <summary aria-label={`Действия для «${item.title}»`}>
                            <span>Действия</span>
                            <svg className="backlog-menu-chevron" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                              <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          </summary>
                          <div className="backlog-actions">
                            <button
                              type="button"
                              className="backlog-action-btn"
                              aria-label={`Поднять задачу «${item.title}»`}
                              title="Выше"
                              disabled={visibleIndex === 0}
                              onClick={event => {
                                closeRowMenu(event.currentTarget)
                                moveRelative(item.id, -1)
                              }}
                            >
                              Поднять выше
                            </button>
                            <button
                              type="button"
                              className="backlog-action-btn"
                              aria-label={`Опустить задачу «${item.title}»`}
                              title="Ниже"
                              disabled={visibleIndex === filteredItems.length - 1}
                              onClick={event => {
                                closeRowMenu(event.currentTarget)
                                moveRelative(item.id, 1)
                              }}
                            >
                              Опустить ниже
                            </button>
                            <button
                              type="button"
                              className="backlog-action-btn backlog-action-btn--brief"
                              aria-label={`AgentBrief для «${item.title}»`}
                              onClick={event => {
                                closeRowMenu(event.currentTarget)
                                openBrief(item)
                              }}
                            >
                              AgentBrief
                            </button>
                            <button
                              type="button"
                              className="backlog-action-btn"
                              aria-label={`Редактировать «${item.title}»`}
                              onClick={event => {
                                closeRowMenu(event.currentTarget)
                                openEditModal(item)
                              }}
                            >
                              Редактировать
                            </button>
                            {confirmDeleteId === item.id ? (
                              <>
                                <button
                                  type="button"
                                  className="backlog-action-btn backlog-action-btn--danger"
                                  aria-label={`Подтвердить удаление «${item.title}»`}
                                  disabled={deletingId !== null}
                                  onClick={event => {
                                    closeRowMenu(event.currentTarget)
                                    void handleDelete(item.id)
                                  }}
                                >
                                  Да
                                </button>
                                <button
                                  type="button"
                                  className="backlog-action-btn"
                                  disabled={deletingId !== null}
                                  onClick={() => setConfirmDeleteId(null)}
                                >
                                  Нет
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                className="backlog-action-btn backlog-action-btn--danger"
                                aria-label={`Удалить «${item.title}»`}
                                disabled={deletingId !== null}
                                onClick={() => void handleDelete(item.id)}
                              >
                                Удалить
                              </button>
                            )}
                          </div>
                        </details>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <dialog
        ref={editDialogRef}
        className="backlog-dialog"
        aria-labelledby="backlog-modal-title"
        onCancel={event => {
          event.preventDefault()
          if (!saving) setEditingItem(null)
        }}
        onClick={event => {
          if (!saving && event.target === event.currentTarget) setEditingItem(null)
        }}
      >
        {editingItem !== null && (
          <form className="backlog-modal" onSubmit={handleSaveForm}>
            <div className="backlog-modal-header">
              <h2 id="backlog-modal-title">
                {editingItem === 'new' ? 'Новая задача бэклога' : 'Редактирование задачи'}
              </h2>
              <IconButton icon="close" label="Закрыть окно" disabled={saving} onClick={() => setEditingItem(null)} />
            </div>

            <div className="backlog-modal-scroll">
              <fieldset className="form-fieldset backlog-form-stack" disabled={saving}>
                <div className="backlog-form-grid">
                  <label className="backlog-field backlog-field--full">
                    Название *
                    <input
                      ref={titleInputRef}
                      maxLength={MAX_BACKLOG_TITLE}
                      value={form.title}
                      placeholder="Например: Автоматический поиск подписок по выписке"
                      onChange={event => {
                        setFormError('')
                        setForm(prev => ({ ...prev, title: event.target.value }))
                      }}
                    />
                  </label>

                  <label className="backlog-field">
                    Тип
                    <select
                      value={form.item_type}
                      onChange={event =>
                        setForm(prev => ({ ...prev, item_type: event.target.value as BacklogItemType }))
                      }
                    >
                      {ITEM_TYPES.map(type => (
                        <option key={type} value={type}>
                          {BACKLOG_TYPE_LABELS[type]}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="backlog-field">
                    Статус
                    <select
                      value={form.status}
                      onChange={event =>
                        setForm(prev => ({ ...prev, status: event.target.value as BacklogStatus }))
                      }
                    >
                      {STATUSES.map(status => (
                        <option key={status} value={status}>
                          {BACKLOG_STATUS_LABELS[status]}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="backlog-field">
                    Приоритет
                    <select
                      value={form.priority}
                      onChange={event =>
                        setForm(prev => ({ ...prev, priority: event.target.value as BacklogPriority }))
                      }
                    >
                      {PRIORITIES.map(priority => (
                        <option key={priority} value={priority}>
                          {BACKLOG_PRIORITY_LABELS[priority]}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="backlog-field">
                    Исполнитель
                    <select
                      value={form.executor}
                      onChange={event =>
                        setForm(prev => ({ ...prev, executor: event.target.value as BacklogExecutor }))
                      }
                    >
                      {EXECUTORS.map(executor => (
                        <option key={executor} value={executor}>
                          {BACKLOG_EXECUTOR_LABELS[executor]}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <section className="backlog-form-section" aria-labelledby="backlog-extra-fields-title">
                  <h3 id="backlog-extra-fields-title" className="backlog-form-section-title">
                    Дополнительные параметры
                  </h3>
                  <div className="backlog-form-grid">
                    <label className="backlog-field">
                      Эпик
                      <input
                        maxLength={MAX_BACKLOG_EPIC}
                        value={form.epic}
                        placeholder="Например: Подписки"
                        onChange={event => setForm(prev => ({ ...prev, epic: event.target.value }))}
                      />
                    </label>

                    <label className="backlog-field">
                      Ответственный
                      <select
                        value={form.assignee_user_id}
                        onChange={event => setForm(prev => ({ ...prev, assignee_user_id: event.target.value }))}
                      >
                        <option value="">Не назначен</option>
                        {members.map(member => (
                          <option key={member.user_id} value={member.user_id}>
                            {member.name}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="backlog-field">
                      Оценка (часы)
                      <input
                        type="number"
                        min="0"
                        max={MAX_ESTIMATE_HOURS}
                        step="any"
                        placeholder="Например: 4"
                        value={form.estimate_hours}
                        onChange={event => {
                          setFormError('')
                          setForm(prev => ({ ...prev, estimate_hours: event.target.value }))
                        }}
                      />
                    </label>

                    <label className="backlog-field">
                      Story Points
                      <input
                        type="number"
                        min="0"
                        max={MAX_STORY_POINTS}
                        step="1"
                        placeholder="Например: 3"
                        value={form.story_points}
                        onChange={event => {
                          setFormError('')
                          setForm(prev => ({ ...prev, story_points: event.target.value }))
                        }}
                      />
                    </label>

                    <label className="backlog-field backlog-field--full">
                      Обоснование выбора исполнителя
                      <textarea
                        maxLength={MAX_BACKLOG_REASON}
                        placeholder="Почему задачу выполняет человек или ИИ-агент?"
                        value={form.executor_reason}
                        onChange={event => setForm(prev => ({ ...prev, executor_reason: event.target.value }))}
                      />
                    </label>

                    <div className="backlog-field backlog-field--full">
                      <span>Критерии приёмки</span>
                      <div className="backlog-criteria-list">
                        {form.acceptance_criteria.map((criterion, index) => (
                          <div key={index} className="backlog-criteria-row">
                            <input
                              maxLength={MAX_BACKLOG_CRITERION_LEN}
                              aria-label={`Критерий приёмки ${index + 1}`}
                              placeholder="Опишите критерий приёмки"
                              value={criterion}
                              onChange={event => {
                                setFormError('')
                                const nextCriteria = [...form.acceptance_criteria]
                                nextCriteria[index] = event.target.value
                                setForm(prev => ({ ...prev, acceptance_criteria: nextCriteria }))
                              }}
                            />
                            <button
                              type="button"
                              className="backlog-action-btn backlog-action-btn--danger"
                              aria-label={`Удалить критерий ${index + 1}`}
                              onClick={() => {
                                const nextCriteria = form.acceptance_criteria.filter((_, idx) => idx !== index)
                                setForm(prev => ({
                                  ...prev,
                                  acceptance_criteria: nextCriteria.length > 0 ? nextCriteria : [''],
                                }))
                              }}
                            >
                              ✕
                            </button>
                          </div>
                        ))}
                      </div>
                      <div>
                        <button
                          type="button"
                          className="backlog-secondary-btn"
                          disabled={form.acceptance_criteria.length >= MAX_BACKLOG_CRITERIA}
                          onClick={() =>
                            setForm(prev => ({ ...prev, acceptance_criteria: [...prev.acceptance_criteria, ''] }))
                          }
                        >
                          + Добавить критерий
                        </button>
                      </div>
                    </div>
                  </div>
                </section>
              </fieldset>

              {formError && (
                <p className="field-error backlog-form-error" role="alert">
                  {formError}
                </p>
              )}
            </div>

            <div className="backlog-modal-actions">
              <button type="button" className="backlog-ghost-btn" disabled={saving} onClick={() => setEditingItem(null)}>
                Отмена
              </button>
              <button type="submit" className="backlog-primary-btn" disabled={saving}>
                {editingItem === 'new' ? 'Создать задачу' : 'Сохранить'}
              </button>
            </div>
          </form>
        )}
      </dialog>

      <dialog
        ref={briefDialogRef}
        className="backlog-dialog"
        aria-labelledby="backlog-brief-title"
        onCancel={event => {
          event.preventDefault()
          closeBrief()
        }}
        onClick={event => {
          if (event.target === event.currentTarget) closeBrief()
        }}
      >
        {briefItem && (
          <div className="backlog-modal">
            <div className="backlog-modal-header">
              <h2 id="backlog-brief-title">AgentBrief: {activeBrief?.title ?? briefItem.title}</h2>
              <div className="backlog-actions">
                {activeBrief && (
                  <span className={`backlog-executor-badge backlog-executor-badge--${activeBrief.executor}`}>
                    {BACKLOG_EXECUTOR_LABELS[activeBrief.executor]}
                  </span>
                )}
                <IconButton ref={briefCloseRef} icon="close" label="Закрыть AgentBrief" onClick={closeBrief} />
              </div>
            </div>

            {briefLoading ? (
              <>
                <div className="backlog-modal-scroll">
                  <p role="status">Загрузка брифа…</p>
                </div>
                <div className="backlog-modal-actions">
                  <button type="button" className="backlog-ghost-btn" onClick={closeBrief}>
                    Закрыть
                  </button>
                </div>
              </>
            ) : briefError ? (
              <>
                <div className="backlog-modal-scroll">
                  <p className="field-error" role="alert">{briefError}</p>
                </div>
                <div className="backlog-modal-actions">
                  <button
                    type="button"
                    className="backlog-secondary-btn"
                    onClick={() => openBrief(briefItem)}
                  >
                    Повторить
                  </button>
                  <button type="button" className="backlog-ghost-btn" onClick={closeBrief}>
                    Закрыть
                  </button>
                </div>
              </>
            ) : activeBrief && (
              <>
                <div className="backlog-modal-scroll">
                  <div className="backlog-brief-section">
                    <h3>Что сделать</h3>
                    <p>{activeBrief.title}</p>
                  </div>

                  <div className="backlog-brief-section">
                    <h3>Критерии приёмки</h3>
                    {activeBrief.acceptance_criteria.length > 0 ? (
                      <ul className="backlog-brief-list">
                        {activeBrief.acceptance_criteria.map((criterion, index) => (
                          <li key={index}>{criterion}</li>
                        ))}
                      </ul>
                    ) : (
                      <p>Критерии приёмки пока не заданы.</p>
                    )}
                  </div>

                  <details className="backlog-brief-section backlog-brief-details">
                    <summary>Контекст и полный Markdown</summary>
                    <p>{activeBrief.context_summary}</p>
                    <pre className="backlog-brief-markdown">{activeBrief.brief_markdown}</pre>
                  </details>
                </div>

                <div className="backlog-modal-actions">
                  <button
                    type="button"
                    className="backlog-secondary-btn"
                    onClick={() => void handleCopyBrief(activeBrief.brief_markdown)}
                  >
                    <Icon name="proposal-copy" />
                    {copiedBrief ? 'Скопировано' : 'Копировать Markdown'}
                  </button>
                  <button type="button" className="backlog-ghost-btn" onClick={closeBrief}>
                    Закрыть
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </dialog>
    </div>
  )
}
