import { MAX_PROJECT_MEMBERS } from '../api/members'
import { projectApi } from '../api/projects'
import { Icon } from './Icon'
import { isTheoryTab } from './panels'
import { ProjectSwitcher } from './ProjectSwitcher'
import { groups, tools } from './tools'
import { useWorkspaceContext } from './WorkspaceContext'

/** Левая навигационная панель (320:3) с переключателем проекта, командой и инструментами. */
export function WorkspaceSidebar() {
  const { state, actions, meta } = useWorkspaceContext()
  const { collapsed, isCompactViewport, mobileNavOpen, project, members, selectedTool, scope, visiblePanels } = state

  function closeCompactNav() {
    if (isCompactViewport) actions.closeMobileNav(false)
  }

  function navigationButton(tool: keyof typeof tools) {
    const theory = isTheoryTab(tool)
    const label = theory ? 'Теория' : tools[tool].label
    const selected = theory ? Boolean(selectedTool && isTheoryTab(selectedTool)) : selectedTool === tool
    return (
      <button
        key={tool}
        type="button"
        className={`workspace-nav-item workspace-nav-item--${tool}`}
        data-companion={
          tool === 'trainer' &&
          Boolean(scope) &&
          selectedTool !== tool &&
          visiblePanels.some(panel => panel.active === tool)
            ? 'true'
            : undefined
        }
        aria-current={selected ? 'page' : undefined}
        title={label}
        onClick={() => {
          theory ? actions.openTheory() : actions.openTool(tool)
          closeCompactNav()
        }}
      >
        <Icon name={tool === 'trainer' ? 'trainer-nav' : tools[tool].icon} />
        <span>{label}</span>
      </button>
    )
  }

  return (
    <aside
      className="workspace-sidebar"
      id="workspace-sidebar-drawer"
      aria-label={isCompactViewport ? 'Навигация проекта' : undefined}
      inert={isCompactViewport && !mobileNavOpen}
    >
      <div className="workspace-brand">
        <strong>AI PDLC-тренер</strong>
        {isCompactViewport && (
          <button
            ref={meta.mobileNavCloseRef}
            type="button"
            className="workspace-sidebar-close"
            aria-label="Закрыть меню навигации"
            onClick={() => actions.closeMobileNav(true)}
          >
            ✕
          </button>
        )}
      </div>
      {!isCompactViewport && (
        <button
          type="button"
          className="workspace-sidebar-handle"
          aria-label={collapsed ? 'Развернуть меню' : 'Свернуть меню'}
          aria-expanded={!collapsed}
          onClick={() => actions.setCollapsed(current => !current)}
        >
          {collapsed ? '›' : '‹'}
        </button>
      )}
      <div className="workspace-project-bar">
        <ProjectSwitcher
          currentProject={project}
          collapsed={!isCompactViewport && collapsed}
          onLoadProjects={() => projectApi.listProjects()}
          onSelectProject={item => {
            if (item.id !== project.id) actions.onSelectProject?.(item)
            closeCompactNav()
          }}
          onCreateProject={() => {
            actions.onCreateProject?.()
            closeCompactNav()
          }}
          onOpenProjects={() => {
            actions.onProjects?.()
            closeCompactNav()
          }}
        />
        <button
          type="button"
          className="workspace-team-button"
          title={`Команда проекта (${members.length} / ${MAX_PROJECT_MEMBERS})`}
          aria-label={`Команда проекта (${members.length} из ${MAX_PROJECT_MEMBERS})`}
          onClick={() => actions.setTeamModalOpen(true)}
        >
          <Icon name="team" />
          <span>{members.length}/{MAX_PROJECT_MEMBERS}</span>
        </button>
      </div>
      <nav className="workspace-nav" id="workspace-project-navigation" aria-label="Инструменты проекта">
        {navigationButton('overview')}
        {groups.map(group => (
          <section key={group.label} aria-label={group.label}>
            <h2>{group.label}</h2>
            {group.items.map(navigationButton)}
          </section>
        ))}
      </nav>
      <nav className="workspace-nav workspace-nav--footer" aria-label="Помощь">
        {navigationButton('theory-ikr')}
        {navigationButton('trainer')}
      </nav>
    </aside>
  )
}
