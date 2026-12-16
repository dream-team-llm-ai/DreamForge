import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AppHeader, SkipLink } from '../ui'
import { ArtifactHistory } from './ArtifactHistory'
import { TeamMembersModal } from './TeamMembersModal'
import { WorkspaceSearch } from './WorkspaceSearch'
import { WorkspaceProvider, useWorkspaceContext, type WorkspaceProps } from './WorkspaceContext'
import { WorkspacePanel } from './WorkspacePanel'
import { WorkspaceSidebar } from './WorkspaceSidebar'
import { useWorkspaceInitialData } from './hooks/useWorkspaceData'
import { stageIds } from './panels'
import './workspace.css'
import './workspaceNarrowPanels.css'

export type { WorkspaceProps }

function WorkspaceLoadingView({
  profile,
  onProjects,
  onLogout,
  onProfileChange,
  onAccountDeleted,
}: Pick<WorkspaceProps, 'profile' | 'onProjects' | 'onLogout' | 'onProfileChange' | 'onAccountDeleted'>) {
  return (
    <div className="project-page">
      <SkipLink />
      <AppHeader
        profile={profile}
        onProjects={onProjects}
        onLogout={onLogout}
        onProfileChange={onProfileChange}
        onAccountDeleted={onAccountDeleted}
      />
      <main className="project-main" id="main-content" tabIndex={-1}>
        <section className="project-card" aria-label="Загрузка проекта">
          <p role="status">Загрузка рабочего пространства…</p>
        </section>
      </main>
    </div>
  )
}

function WorkspaceErrorView({
  profile,
  error,
  onRetry,
  onProjects,
  onLogout,
  onProfileChange,
  onAccountDeleted,
}: Pick<WorkspaceProps, 'profile' | 'onProjects' | 'onLogout' | 'onProfileChange' | 'onAccountDeleted'> & {
  error: string
  onRetry: () => void
}) {
  return (
    <div className="project-page">
      <SkipLink />
      <AppHeader
        profile={profile}
        onProjects={onProjects}
        onLogout={onLogout}
        onProfileChange={onProfileChange}
        onAccountDeleted={onAccountDeleted}
      />
      <main className="project-main" id="main-content" tabIndex={-1}>
        <section className="project-card" aria-labelledby="workspace-error-title">
          <h1 id="workspace-error-title">Не удалось открыть проект</h1>
          <p className="field-error" role="alert">{error}</p>
          <div className="projects-actions">
            <button type="button" className="primary-button" onClick={onRetry}>
              Повторить
            </button>
            {onProjects && (
              <button type="button" className="text-button" onClick={onProjects}>
                К проектам
              </button>
            )}
          </div>
        </section>
      </main>
    </div>
  )
}

export const MIN_SPLIT_PANE_PX = 340
export const WORKSPACE_SEARCH_HIGHLIGHT_MS = 2600

export function shouldCollapseSplitPanels(panelWidth: number, split: number): boolean {
  if (panelWidth <= 0) return false
  const narrowRatio = Math.min(split, 100 - split)
  return (Math.max(0, panelWidth - 8) * narrowRatio) / 100 < MIN_SPLIT_PANE_PX
}

function WorkspaceShell() {
  const { state, actions, meta } = useWorkspaceContext()
  const { closeMobileNav, openTool, setResearchTab } = actions
  const desktopCollapsed = !state.isCompactViewport && state.collapsed
  const searchTarget = useRef<string | null>(null)
  const openedSearchResult = useRef(false)
  const [narrowPanels, setNarrowPanels] = useState(false)
  const [panelWidth, setPanelWidth] = useState(0)
  const narrowActiveButton = useRef<HTMLButtonElement>(null)
  const dividerRef = useRef<HTMLDivElement>(null)
  const pendingNarrowFocus = useRef<'collapse' | 'expand' | null>(null)
  const highlightedElRef = useRef<HTMLElement | null>(null)
  const highlightTimerRef = useRef<number | null>(null)

  useEffect(() => {
    const area = meta.panelArea.current
    if (!area) return
    const observer = new ResizeObserver(entries => setPanelWidth(entries[0]?.contentRect.width ?? 0))
    observer.observe(area)
    return () => observer.disconnect()
  }, [meta.panelArea])

  useEffect(() => {
    if (state.isMobile || state.stacked || state.visiblePanels.length < 2) {
      setNarrowPanels(false)
      return
    }
    if (!narrowPanels && shouldCollapseSplitPanels(panelWidth, state.split)) {
      const activeEl = document.activeElement
      const hiddenSlotIndex = state.renderedPanels.findIndex(panel => panel.id !== state.layout.focused)
      const hiddenSlot = hiddenSlotIndex >= 0 ? meta.slotRefs.current[hiddenSlotIndex] : null
      const restoreFocus = Boolean(
        (activeEl?.getAttribute('role') === 'separator' && meta.panelArea.current?.contains(activeEl)) ||
          (activeEl && hiddenSlot?.contains(activeEl)),
      )
      if (restoreFocus) pendingNarrowFocus.current = 'collapse'
      setNarrowPanels(true)
      actions.setSplit(50)
    }
  }, [state.isMobile, state.stacked, state.visiblePanels.length, state.renderedPanels, state.layout.focused, state.split, panelWidth, narrowPanels, actions.setSplit, meta.panelArea, meta.slotRefs])

  useLayoutEffect(() => {
    const target = pendingNarrowFocus.current
    if (!target) return
    if (target === 'collapse' && narrowPanels) {
      pendingNarrowFocus.current = null
      narrowActiveButton.current?.focus()
      return
    }
    if (target === 'expand' && !narrowPanels) {
      pendingNarrowFocus.current = null
      if (dividerRef.current) {
        dividerRef.current.focus()
        return
      }
      const focusedPanel = state.visiblePanels.find(p => p.id === state.layout.focused)
      const fallback = focusedPanel?.active
        ? document.getElementById(`tab-${focusedPanel.id}-${focusedPanel.active}`)
        : null
      fallback?.focus()
    }
  }, [narrowPanels, state.visiblePanels, state.layout.focused])

  useEffect(() => {
    if (openedSearchResult.current) return
    openedSearchResult.current = true
    const params = new URLSearchParams(window.location.search)
    const tool = stageIds.find(stage => stage === params.get('tool'))
    if (!tool) return
    openTool(tool)
    const section = params.get('section')
    if (tool === 'research' && (section === 'plan' || section === 'analysis' || section === 'materials')) {
      setResearchTab(section)
    }
    searchTarget.current = params.get('item')
  }, [openTool, setResearchTab])

  useEffect(() => {
    const item = searchTarget.current && document.getElementById(`search-item-${searchTarget.current}`)
    if (!item) return
    searchTarget.current = null
    item.focus({ preventScroll: true })
    item.scrollIntoView({ block: 'center' })
  }, [state.layout, state.researchTab])

  useEffect(() => {
    if (!state.focusedMaterialId) return
    const item = document.getElementById(`search-item-${state.focusedMaterialId}`)
    if (!item) return
    actions.clearFocusedMaterial()
    item.focus({ preventScroll: true })
    item.scrollIntoView({ block: 'center' })
  }, [state.focusedMaterialId, state.layout, state.researchTab, state.materials, actions.clearFocusedMaterial])

  useEffect(() => {
    const anchor = state.searchAnchor
    if (!anchor) return
    const { elementId, fieldSelector } = anchor
    let cancelled = false
    let rafId = 0
    let attempts = 0

    function revealAndFocus(target: HTMLElement) {
      let parent = target.parentElement
      while (parent) {
        if (parent.tagName === 'DETAILS') {
          ;(parent as HTMLDetailsElement).open = true
        }
        parent = parent.parentElement
      }
      if (target.matches('[data-search-field^="smarter:"]')) {
        const closedToggle = target.querySelector<HTMLButtonElement>(
          '.smarter-criterion-toggle[aria-expanded="false"]',
        )
        closedToggle?.click()
      }
      const reducedMotion =
        typeof window !== 'undefined' &&
        Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
      target.scrollIntoView({
        behavior: reducedMotion ? 'auto' : 'smooth',
        block: 'center',
      })
      target.focus({ preventScroll: true })
      if (highlightedElRef.current && highlightedElRef.current !== target) {
        highlightedElRef.current.classList.remove('workspace-search-highlight')
      }
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current)
      }
      target.classList.add('workspace-search-highlight')
      highlightedElRef.current = target
      highlightTimerRef.current = window.setTimeout(() => {
        target.classList.remove('workspace-search-highlight')
        if (highlightedElRef.current === target) {
          highlightedElRef.current = null
        }
        highlightTimerRef.current = null
      }, WORKSPACE_SEARCH_HIGHLIGHT_MS)
      actions.clearSearchAnchor()
    }

    function locate() {
      if (cancelled) return
      const target = elementId
        ? document.getElementById(elementId)
        : fieldSelector
          ? document.querySelector<HTMLElement>(fieldSelector)
          : null
      if (target) {
        revealAndFocus(target)
        return
      }
      if (attempts < 12) {
        attempts += 1
        rafId = requestAnimationFrame(locate)
      } else {
        actions.clearSearchAnchor()
      }
    }

    rafId = requestAnimationFrame(locate)
    return () => {
      cancelled = true
      cancelAnimationFrame(rafId)
    }
  }, [
    state.searchAnchor,
    state.layout,
    state.researchTab,
    state.sprintsTab,
    state.activeSprintId,
    state.focusedReviewId,
    actions.clearSearchAnchor,
  ])

  useEffect(
    () => () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current)
        highlightTimerRef.current = null
      }
      highlightedElRef.current?.classList.remove('workspace-search-highlight')
      highlightedElRef.current = null
    },
    [],
  )

  useEffect(() => {
    if (!state.mobileNavOpen) return

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (document.querySelector('#workspace-project-switcher, dialog[open]')) return
      event.preventDefault()
      closeMobileNav(true)
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [state.mobileNavOpen, closeMobileNav])

  return (
    <div className={['workspace', desktopCollapsed ? 'workspace--collapsed' : '', state.mobileNavOpen ? 'workspace--mobile-nav-open' : ''].filter(Boolean).join(' ')}>
      <SkipLink />
      <WorkspaceSidebar />
      <div className="workspace-sidebar-backdrop" aria-hidden="true" onClick={() => closeMobileNav(true)} />
      <main className="workspace-main" id="main-content" tabIndex={-1}>
        <AppHeader
          profile={state.profile}
          searchSlot={<WorkspaceSearch />}
          workspace={!state.isCompactViewport ? true : (
            <div className="workspace-mobile-header">
              <button
                ref={meta.mobileNavTriggerRef}
                type="button"
                className="workspace-mobile-nav-trigger"
                aria-label="Открыть меню навигации"
                aria-expanded={state.mobileNavOpen}
                aria-controls="workspace-sidebar-drawer"
                onClick={() => {
                  actions.setMobileNavOpen(true)
                  requestAnimationFrame(() => meta.mobileNavCloseRef.current?.focus())
                }}
              >
                <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
                  <path d="M2.5 4.5H15.5M2.5 9H15.5M2.5 13.5H15.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
              </button>
              <span className="workspace-mobile-project-title" title={state.project.title}>
                {state.project.title}
              </span>
            </div>
          )}
          onProjects={actions.onProjects}
          onLogout={actions.onLogout}
          onProfileChange={actions.onProfileChange}
          onAccountDeleted={actions.onAccountDeleted}
        />
        {state.workspaceError && <p className="workspace-error-banner" role="alert">{state.workspaceError}</p>}
        {(state.isMobile || narrowPanels) && state.visiblePanels.length === 2 && (
          <div className="workspace-mobile-panels workspace-narrow-panels" role="group" aria-label="Переключение панелей">
            {state.visiblePanels.map((panel, index) => {
              const active = panel.id === state.layout.focused
              return (
                <button
                  key={panel.id}
                  ref={active ? narrowActiveButton : undefined}
                  type="button"
                  title={panel.active ? meta.tabLabel(panel.active) : undefined}
                  className={active ? 'workspace-mobile-panel-btn workspace-mobile-panel-btn--active' : 'workspace-mobile-panel-btn'}
                  aria-pressed={active}
                  onClick={() => actions.dispatchLayout({ type: 'focus', panel: panel.id })}
                >
                  {panel.active ? meta.tabLabel(panel.active) : index === 0 ? 'Панель 1' : 'Панель 2'}
                </button>
              )
            })}
            {narrowPanels && panelWidth >= MIN_SPLIT_PANE_PX * 2 + 8 && (
              <button
                type="button"
                className="workspace-mobile-panel-btn"
                onClick={() => {
                  pendingNarrowFocus.current = 'expand'
                  setNarrowPanels(false)
                }}
              >
                Показать обе панели
              </button>
            )}
          </div>
        )}
        <div className="workspace-panels" ref={meta.panelArea}>
          {state.renderedPanels.map((panel, index) => {
            const other = state.layout.panels.find(candidate => candidate.id !== panel.id)
            return (
              <div
                className="workspace-panel-slot"
                hidden={narrowPanels && panel.id !== state.layout.focused}
                key={panel.id}
                ref={node => {
                  meta.slotRefs.current[index] = node
                }}
                style={
                  state.renderedPanels.length === 2
                    ? { flex: index === 0 ? state.split : 100 - state.split }
                    : undefined
                }
              >
                {index === 1 && !narrowPanels && (
                  <div
                    ref={dividerRef}
                    className="workspace-divider"
                    role="separator"
                    tabIndex={0}
                    aria-label="Размер панелей"
                    aria-orientation={state.stacked ? 'horizontal' : 'vertical'}
                    aria-valuemin={25}
                    aria-valuemax={75}
                    aria-valuenow={Math.round(state.split)}
                    onPointerDown={event => {
                      if (event.button !== 0) return
                      event.preventDefault()
                      meta.panelArea.current?.setAttribute('data-resizing', 'true')
                      event.currentTarget.setPointerCapture(event.pointerId)
                    }}
                    onPointerMove={actions.resizePanels}
                    onPointerUp={actions.finishResize}
                    onPointerCancel={actions.finishResize}
                    onLostPointerCapture={actions.finishResize}
                    onKeyDown={event => {
                      const previous = state.stacked ? 'ArrowUp' : 'ArrowLeft'
                      const next = state.stacked ? 'ArrowDown' : 'ArrowRight'
                      if (event.key !== previous && event.key !== next) return
                      event.preventDefault()
                      actions.setSplit(value => actions.clampSplit(value + (event.key === previous ? -5 : 5)))
                    }}
                  />
                )}
                <WorkspacePanel panel={panel} other={other} />
              </div>
            )
          })}
        </div>
        {state.tabLimitNotice && state.tabsAtLimit && (
          <p className="workspace-tab-limit" role="status">
            Открыто 10 вкладок. Закройте одну, чтобы открыть новую.
          </p>
        )}
      </main>
      <TeamMembersModal
        open={state.teamModalOpen}
        projectId={state.project.id}
        projectName={state.project.title}
        members={state.members}
        currentUserId={state.profile.id}
        onAddMember={actions.addMember}
        onRemoveMember={actions.removeMember}
        onClose={() => actions.setTeamModalOpen(false)}
      />
      {state.artifactHistoryModule && (
        <ArtifactHistory
          key={state.artifactHistoryModule}
          projectId={state.project.id}
          projectTitle={state.project.title}
          overview={state.overview}
          currentUserId={state.profile.id}
          initialModule={state.artifactHistoryModule}
          onRestore={actions.restoreArtifactVersion}
          onClose={actions.closeArtifactHistory}
        />
      )}
    </div>
  )
}

/** Главная рабочая область проекта DreamForge (экран 320:3 и модули PDLC). */
export function Workspace(props: WorkspaceProps) {
  const loadState = useWorkspaceInitialData(props.project.id, props.onUnauthorized)

  switch (loadState.status) {
    case 'error':
      return (
        <WorkspaceErrorView
          profile={props.profile}
          error={loadState.error}
          onRetry={loadState.retry}
          onProjects={props.onProjects}
          onLogout={props.onLogout}
          onProfileChange={props.onProfileChange}
          onAccountDeleted={props.onAccountDeleted}
        />
      )
    case 'loading':
      return (
        <WorkspaceLoadingView
          profile={props.profile}
          onProjects={props.onProjects}
          onLogout={props.onLogout}
          onProfileChange={props.onProfileChange}
          onAccountDeleted={props.onAccountDeleted}
        />
      )
    case 'ready':
      return (
        <WorkspaceProvider
          key={`${props.profile.id}:${props.project.id}:${loadState.reloadNonce}`}
          props={props}
          initialData={loadState.data}
        >
          <WorkspaceShell />
        </WorkspaceProvider>
      )
  }
}
