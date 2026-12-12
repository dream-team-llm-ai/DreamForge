import { AppHeader, SkipLink } from '../ui'
import { TeamMembersModal } from './TeamMembersModal'
import { WorkspaceProvider, useWorkspaceContext, type WorkspaceProps } from './WorkspaceContext'
import { WorkspacePanel } from './WorkspacePanel'
import { WorkspaceSidebar } from './WorkspaceSidebar'
import { useWorkspaceInitialData } from './hooks/useWorkspaceData'
import './workspace.css'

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

function WorkspaceShell() {
  const { state, actions, meta } = useWorkspaceContext()

  return (
    <div className={state.collapsed ? 'workspace workspace--collapsed' : 'workspace'}>
      <SkipLink />
      <WorkspaceSidebar />
      <main className="workspace-main" id="main-content" tabIndex={-1}>
        <AppHeader
          profile={state.profile}
          workspace
          onProjects={actions.onProjects}
          onLogout={actions.onLogout}
          onProfileChange={actions.onProfileChange}
          onAccountDeleted={actions.onAccountDeleted}
        />
        {state.workspaceError && <p className="workspace-error-banner" role="alert">{state.workspaceError}</p>}
        <div className="workspace-panels" ref={meta.panelArea}>
          {state.visiblePanels.map((panel, index) => {
            const other = state.layout.panels.find(candidate => candidate.id !== panel.id)
            return (
              <div
                className="workspace-panel-slot"
                key={panel.id}
                ref={node => {
                  meta.slotRefs.current[index] = node
                }}
                style={
                  state.visiblePanels.length === 2
                    ? { flex: index === 0 ? state.split : 100 - state.split }
                    : undefined
                }
              >
                {index === 1 && (
                  <div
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
        projectName={state.project.title}
        members={state.members}
        currentUserId={state.profile.id}
        onAddMember={actions.addMember}
        onRemoveMember={actions.removeMember}
        onClose={() => actions.setTeamModalOpen(false)}
      />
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
