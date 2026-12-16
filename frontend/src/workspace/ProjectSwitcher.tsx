import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { errorMessage } from '../api/client'
import type { ProjectOut } from '../api/types'
import { Icon } from './Icon'
import './projectSwitcher.css'

export interface ProjectSwitcherProps {
  currentProject: ProjectOut
  collapsed?: boolean
  onLoadProjects: () => Promise<readonly ProjectOut[]>
  onSelectProject: (project: ProjectOut) => void
  onCreateProject: () => void
  onOpenProjects: () => void
}

type LoadState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; projects: readonly ProjectOut[] }
  | { status: 'error'; message: string }

/** Переключатель активного проекта в боковой панели с ленивой загрузкой списка. */
export function ProjectSwitcher({
  currentProject,
  collapsed = false,
  onLoadProjects,
  onSelectProject,
  onCreateProject,
  onOpenProjects,
}: ProjectSwitcherProps) {
  const [open, setOpen] = useState(false)
  const [loadState, setLoadState] = useState<LoadState>({ status: 'idle' })
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const mountedRef = useRef(false)
  const requestIdRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  function closePopover(restoreFocus = false) {
    requestIdRef.current += 1
    setOpen(false)
    if (restoreFocus) {
      triggerRef.current?.focus()
    }
  }

  async function loadProjects() {
    const requestId = ++requestIdRef.current
    setLoadState({ status: 'loading' })
    try {
      const projects = await onLoadProjects()
      if (!mountedRef.current || requestIdRef.current !== requestId) return
      setLoadState({ status: 'ready', projects })
    } catch (error) {
      if (!mountedRef.current || requestIdRef.current !== requestId) return
      setLoadState({
        status: 'error',
        message: errorMessage(error, 'Не удалось загрузить проекты.'),
      })
    }
  }

  useEffect(() => {
    if (!open) return

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      closePopover(true)
    }

    function onPointerDown(event: globalThis.PointerEvent) {
      const target = event.target as Node | null
      if (!target) return
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      closePopover()
    }

    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [open])

  function handleToggle() {
    if (open) {
      closePopover()
      return
    }
    setOpen(true)
    void loadProjects()
  }

  function handleTriggerKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key !== 'ArrowDown') return
    event.preventDefault()
    if (!open) {
      setOpen(true)
      void loadProjects()
      return
    }
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"], [role="menuitem"]')?.focus()
  }

  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') {
      return
    }
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"], [role="menuitem"]'),
    )
    if (items.length === 0) return

    event.preventDefault()
    const activeIndex = items.findIndex(item => item === document.activeElement)
    if (event.key === 'Home') {
      items[0]?.focus()
      return
    }
    if (event.key === 'End') {
      items[items.length - 1]?.focus()
      return
    }
    const delta = event.key === 'ArrowDown' ? 1 : -1
    const nextIndex = activeIndex === -1
      ? (delta > 0 ? 0 : items.length - 1)
      : (activeIndex + delta + items.length) % items.length
    items[nextIndex]?.focus()
  }

  function handleSelectProject(project: ProjectOut) {
    closePopover()
    onSelectProject(project)
  }

  function handleCreateProject() {
    closePopover()
    onCreateProject()
  }

  function handleOpenProjects() {
    closePopover()
    onOpenProjects()
  }

  const tooltipId = 'workspace-project-tooltip'

  return (
    <div className="project-switcher">
      <button
        ref={triggerRef}
        type="button"
        className="workspace-project"
        title={currentProject.title}
        aria-label={collapsed ? `Проект: ${currentProject.title}` : undefined}
        aria-describedby={open ? undefined : tooltipId}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="workspace-project-switcher"
        onClick={handleToggle}
        onKeyDown={handleTriggerKeyDown}
      >
        <Icon name="folder" />
        {!collapsed && <span>{currentProject.title}</span>}
        {!collapsed && <Icon name="chevron" />}
      </button>

      {!open && (
        <div
          id={tooltipId}
          role="tooltip"
          className="project-switcher-tooltip"
        >
          {currentProject.title}
        </div>
      )}

      {open && (
        <div
          id="workspace-project-switcher"
          ref={menuRef}
          className="project-switcher-popover"
          role="menu"
          aria-label="Переключение проекта"
          data-collapsed={collapsed ? 'true' : undefined}
          onKeyDown={handleMenuKeyDown}
        >
          <div className="project-switcher-current" role="presentation">
            <span className="project-switcher-current-title">{currentProject.title}</span>
          </div>
          {loadState.status === 'loading' && (
            <div className="project-switcher-status" role="status">
              Загрузка проектов…
            </div>
          )}

          {loadState.status === 'error' && (
            <div className="project-switcher-error" role="alert">
              <span>{loadState.message}</span>
              <button
                type="button"
                className="project-switcher-retry"
                onClick={() => void loadProjects()}
              >
                Повторить
              </button>
            </div>
          )}

          {loadState.status === 'ready' && (
            loadState.projects.length > 0 ? (
              <div className="project-switcher-list" role="group" aria-label="Доступные проекты">
                {loadState.projects.map(project => {
                  const isCurrent = project.id === currentProject.id
                  return (
                    <button
                      key={project.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={isCurrent}
                      className={isCurrent ? 'project-switcher-item project-switcher-item--current' : 'project-switcher-item'}
                      title={project.title}
                      onClick={() => handleSelectProject(project)}
                    >
                      <span className="project-switcher-item-title">
                        {project.title}
                        {loadState.projects.some(item => item.id !== project.id && item.title === project.title) &&
                          <small className="project-switcher-item-date"> · {new Date(project.updated_at).toLocaleString('ru-RU', {
                            dateStyle: 'short', timeStyle: 'short',
                          })}</small>}
                      </span>
                      {isCurrent && <span className="project-switcher-check" aria-hidden="true">✓</span>}
                    </button>
                  )
                })}
              </div>
            ) : (
              <div className="project-switcher-empty">Проекты не найдены</div>
            )
          )}

          <div className="project-switcher-divider" role="separator" />

          <div className="project-switcher-actions" role="group" aria-label="Действия с проектами">
            <button
              type="button"
              role="menuitem"
              className="project-switcher-action"
              onClick={handleCreateProject}
            >
              + Новый проект
            </button>
            <button
              type="button"
              role="menuitem"
              className="project-switcher-action"
              onClick={handleOpenProjects}
            >
              Все проекты
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
