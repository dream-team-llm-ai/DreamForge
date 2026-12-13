import { useLayoutEffect, useRef, type KeyboardEvent } from 'react'
import './workspaceTabFocus.css'
import { Backlog } from './Backlog'
import { Canvas } from './Canvas'
import { ConflictBar } from './ConflictBar'
import { ArtifactDecisionTrail } from './DecisionTrail'
import { Icon, IconButton } from './Icon'
import { Ikr } from './Ikr'
import { ProjectOverview } from './ProjectOverview'
import { Research } from './Research'
import { Smarter } from './Smarter'
import { Sprints } from './Sprints'
import { StoryMap } from './StoryMap'
import { Theory } from './Theory'
import { TrainerPanel } from './TrainerPanel'
import { useWorkspaceContext } from './WorkspaceContext'
import { isTheoryTab, tabCount, tabLimit, theorySection, theoryTab, type Panel, type ToolId } from './panels'
import { groups, pickerToolIds, tools } from './tools'

function WorkspacePanelContent({ panel }: { panel: Panel }) {
  const { state, actions } = useWorkspaceContext()

  switch (panel.active) {
    case 'trainer':
      return <TrainerPanel />
    case 'overview':
      return (
        <ProjectOverview
          project={state.project}
          members={state.members}
          overview={state.overview}
          currentUserId={state.profile.id}
          onOpenTeam={() => actions.setTeamModalOpen(true)}
          onOpen={tool => actions.openTool(tool, panel.id)}
          onOpenTrainer={() => actions.openTool('trainer', panel.id)}
          onOpenHistory={() => actions.openArtifactHistory('ikr')}
          onSave={actions.updateProject}
          onRestore={actions.restoreArtifactVersion}
        />
      )
    case 'ikr':
      return (
        <>
          <ConflictBar controller={state.ikrEditor} />
          <Ikr
            value={state.ikrEditor.value}
            onChange={state.ikrEditor.change}
            error={state.ikrEditor.error}
            onFieldFocus={field => actions.setActiveField('ikr', field)}
            decisionTrail={
              <ArtifactDecisionTrail
                projectId={state.project.id}
                module="ikr"
                version={state.ikrEditor.version ?? 0}
                currentUserId={state.profile.id}
                onOpenHistory={actions.openArtifactHistory}
              />
            }
          />
        </>
      )
    case 'smarter':
      return (
        <>
          <ConflictBar controller={state.smarterEditor} />
          <Smarter
            value={state.smarterEditor.value}
            onChange={state.smarterEditor.change}
            error={state.smarterEditor.error}
            onFieldFocus={field => actions.setActiveField('smarter', field)}
            decisionTrail={
              <ArtifactDecisionTrail
                projectId={state.project.id}
                module="smarter"
                version={state.smarterEditor.version ?? 0}
                currentUserId={state.profile.id}
                onOpenHistory={actions.openArtifactHistory}
              />
            }
          />
        </>
      )
    case 'research': {
      const researchModule = state.researchTab === 'analysis' ? 'research_analysis' : 'research_plan'
      const researchVersion = state.researchTab === 'analysis'
        ? (state.analysisEditor.version ?? 0)
        : (state.researchEditor.version ?? 0)
      return (
        <>
          <ConflictBar controller={state.researchEditor} label="План исследования" />
          <ConflictBar controller={state.analysisEditor} label="Анализ исследований" />
          <Research
            plan={state.researchEditor.value}
            onChange={state.researchEditor.change}
            error={state.researchEditor.error}
            activeTab={state.researchTab}
            onTabChange={actions.setResearchTab}
            materials={state.materials}
            materialEditor={state.materialEditor}
            setMaterialEditor={actions.setMaterialEditor}
            onSaveMaterial={actions.saveMaterial}
            analysis={state.analysisEditor.value}
            onChangeAnalysis={state.analysisEditor.change}
            analysisError={state.analysisEditor.error}
            onFieldFocus={field => actions.setActiveField(
              state.researchTab === 'analysis' ? 'research_analysis' : 'research_plan', field,
            )}
            onAnalyzeMaterial={code => actions.setMaterialIds([code])}
            decisionTrail={
              state.researchTab === 'materials' ? undefined : (
                <ArtifactDecisionTrail
                  projectId={state.project.id}
                  module={researchModule}
                  version={researchVersion}
                  currentUserId={state.profile.id}
                  onOpenHistory={actions.openArtifactHistory}
                />
              )
            }
          />
        </>
      )
    }
    case 'canvas':
      return (
        <>
          <ConflictBar controller={state.canvasEditor} />
          <Canvas
            value={state.canvasEditor.value}
            onChange={state.canvasEditor.change}
            error={state.canvasEditor.error}
            onFieldFocus={field => actions.setActiveField('canvas', field)}
            decisionTrail={
              <ArtifactDecisionTrail
                projectId={state.project.id}
                module="canvas"
                version={state.canvasEditor.version ?? 0}
                currentUserId={state.profile.id}
                onOpenHistory={actions.openArtifactHistory}
              />
            }
          />
        </>
      )
    case 'stories':
      return (
        <>
          <ConflictBar controller={state.storyMapEditor} />
          <StoryMap
            value={state.storyMapEditor.value}
            onChange={state.storyMapEditor.change}
            error={state.storyMapEditor.error}
            onFieldFocus={field => actions.setActiveField('story_map', field)}
            decisionTrail={
              <ArtifactDecisionTrail
                projectId={state.project.id}
                module="story_map"
                version={state.storyMapEditor.version ?? 0}
                currentUserId={state.profile.id}
                onOpenHistory={actions.openArtifactHistory}
              />
            }
          />
        </>
      )
    case 'backlog':
      return (
        <Backlog
          items={state.backlog}
          visibleItems={state.filteredBacklogItems}
          filters={state.backlogFilters}
          onFiltersChange={actions.setBacklogFilters}
          filterStatus={state.backlogFilterStatus}
          members={state.members}
          backlogVersion={state.backlogVersion}
          onCreate={actions.createBacklogItem}
          onUpdate={actions.updateBacklogItem}
          onDelete={actions.deleteBacklogItem}
          onReorder={actions.reorderBacklog}
          onLoadAgentBrief={actions.loadAgentBrief}
          error={state.backlogError}
        />
      )
    case 'sprints':
      return (
        <>
          <ConflictBar controller={state.sprintEditor} label="Спринты" />
          <ConflictBar controller={state.reviewConflictController} label="Встречи команды" />
          <Sprints
            sprints={state.sprints}
            activeSprintId={state.activeSprintId}
            backlogItems={state.backlog}
            members={state.members}
            onSelectSprint={actions.setActiveSprintId}
            onChangeSprints={state.sprintEditor.change}
            onCreateSprint={actions.createSprint}
            onStartSprint={actions.startSprint}
            onCompleteSprint={actions.completeSprint}
            error={state.sprintEditor.error}
            activeTab={state.sprintsTab}
            onTabChange={actions.setSprintsTab}
            reviews={state.teamReviews}
            onChangeReviews={actions.saveTeamReview}
            reviewsError={state.teamReviewsError}
            trainerReviewTargetId={state.trainerReviewTargetId}
            onTrainerReviewTarget={actions.setTrainerReviewTargetId}
          />
        </>
      )
    default: {
      if (panel.active && isTheoryTab(panel.active)) {
        return (
          <Theory
            key={panel.active}
            section={theorySection(state.layout, panel.active)}
            scrollTop={state.layout.theoryScroll[panel.active]}
            onPosition={(section, scrollTop) => {
              const tool = panel.active
              if (tool && isTheoryTab(tool)) {
                actions.dispatchLayout({ type: 'theory-section', tool, section, scrollTop })
              }
            }}
            onOpenTab={section => actions.openTool(theoryTab(section), panel.id, section)}
          />
        )
      }
      return (
        <div className="workspace-placeholder">
          <button type="button" className="text-button" onClick={() => actions.toggleMenu(panel.id)}>
            Открыть инструмент
          </button>
        </div>
      )
    }
  }
}

/** Панель рабочего пространства с вкладками (DnD), меню инструментов и контентом активного модуля. */
export function WorkspacePanel({ panel, other }: { panel: Panel; other: Panel | undefined }) {
  const { state, actions, meta } = useWorkspaceContext()
  const menuOpen = state.menu === panel.id
  const menuTrigger = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    if (menuOpen) meta.menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus()
  }, [menuOpen, meta.menuRef])

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, tool: ToolId) {
    const direction = panel.id === 'left' ? 'ArrowRight' : 'ArrowLeft'
    if (event.altKey) {
      if (other && event.key === direction) {
        event.preventDefault()
        actions.dispatchLayout({ type: 'move', panel: other.id, tool })
        requestAnimationFrame(() => document.getElementById(`tab-${other.id}-${tool}`)?.focus())
      }
      return
    }
    if (event.ctrlKey || event.metaKey || event.shiftKey) return

    const index = panel.tabs.indexOf(tool)
    const count = panel.tabs.length
    let next: ToolId
    switch (event.key) {
      case 'ArrowLeft': next = panel.tabs[(index - 1 + count) % count]; break
      case 'ArrowRight': next = panel.tabs[(index + 1) % count]; break
      case 'Home': next = panel.tabs[0]; break
      case 'End': next = panel.tabs[count - 1]; break
      default: return
    }
    event.preventDefault()
    actions.openTool(next, panel.id)
    document.getElementById(`tab-${panel.id}-${next}`)?.focus()
  }

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      actions.setMenu(null)
      menuTrigger.current?.focus()
      return
    }

    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    const index = items.findIndex(item => item === event.target)
    if (index < 0) return

    let next: HTMLButtonElement
    switch (event.key) {
      case 'ArrowDown': next = items[(index + 1) % items.length]; break
      case 'ArrowUp': next = items[(index - 1 + items.length) % items.length]; break
      case 'Home': next = items[0]; break
      case 'End': next = items[items.length - 1]; break
      default: return
    }
    event.preventDefault()
    next.focus()
  }

  return (
    <section
      className={state.draggedTab ? 'workspace-panel workspace-panel--drop' : 'workspace-panel'}
      aria-label={panel.id === 'left' ? 'Первая панель' : 'Вторая панель'}
      onPointerDown={() => actions.dispatchLayout({ type: 'focus', panel: panel.id })}
      onFocusCapture={() => actions.dispatchLayout({ type: 'focus', panel: panel.id })}
      onDragOver={actions.allowDrop}
      onDrop={event => actions.dropTab(event, panel.id)}
    >
      <div className="workspace-toolbar">
        <div className="workspace-tab-strip">
          <div className="workspace-tabs" role="tablist" aria-label="Вкладки панели">
            {panel.tabs.map(tool => (
              <div
                key={tool}
                title={meta.tabLabel(tool)}
                className={[
                  'workspace-tab',
                  panel.active === tool ? 'workspace-tab--active' : '',
                  state.draggedTab === tool ? 'workspace-tab--dragging' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                draggable
                onDragStart={event => {
                  event.dataTransfer.setData(meta.tabTransferType, tool)
                  event.dataTransfer.effectAllowed = 'move'
                  actions.setDraggedTab(tool)
                }}
                onDragEnd={() => actions.setDraggedTab(null)}
                onDragOver={actions.allowDrop}
                onDrop={event => actions.dropTab(event, panel.id, tool)}
              >
                <button
                  type="button"
                  role="tab"
                  title={meta.tabLabel(tool)}
                  id={`tab-${panel.id}-${tool}`}
                  tabIndex={panel.active === tool ? 0 : -1}
                  aria-selected={panel.active === tool}
                  aria-controls={`panel-${panel.id}`}
                  onFocus={event => {
                    const tab = event.currentTarget
                    requestAnimationFrame(() => tab.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
                  }}
                  onClick={() => actions.openTool(tool, panel.id)}
                  aria-keyshortcuts={
                    other ? (panel.id === 'left' ? 'Alt+ArrowRight' : 'Alt+ArrowLeft') : undefined
                  }
                  onKeyDown={event => handleTabKeyDown(event, tool)}
                >
                  <Icon
                    name={!isTheoryTab(tool) && tool !== 'trainer' ? `${tool}-tab` : tools[tool].icon}
                  />
                  <span>{meta.tabLabel(tool)}</span>
                </button>
                <IconButton
                  icon="close"
                  label={`Закрыть вкладку «${meta.tabLabel(tool)}»`}
                  onClick={() => actions.dispatchLayout({ type: 'close-tab', panel: panel.id, tool })}
                />
              </div>
            ))}
          </div>
          <div className="workspace-add-tab">
            <IconButton
              ref={menuTrigger}
              icon="plus"
              label="Новая вкладка"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={event => actions.toggleMenu(panel.id, event.currentTarget)}
            />
          </div>
        </div>
        <div className="workspace-toolbar-actions">
          {other ? (
            <>
              {!state.isMobile && (
                <IconButton
                  icon={state.layout.maximized ? 'minimize' : 'maximize'}
                  label={state.layout.maximized ? 'Восстановить панели' : 'Развернуть панель'}
                  onClick={() => actions.dispatchLayout({ type: 'maximize', panel: panel.id })}
                />
              )}
              <IconButton
                icon="panel-close"
                label="Закрыть панель"
                onClick={() => {
                  actions.setMenu(null)
                  actions.dispatchLayout({ type: 'close-panel', panel: panel.id })
                }}
              />
            </>
          ) : (
            <IconButton
              icon="split"
              label="Разделить рабочую область"
              onClick={() => {
                actions.setMenu(null)
                actions.dispatchLayout({ type: 'split', panel: panel.id })
              }}
            />
          )}
        </div>
      </div>
      {menuOpen && (
        <div
          ref={meta.menuRef}
          className="workspace-menu"
          role="menu"
          aria-label="Открыть инструмент"
          onKeyDown={handleMenuKeyDown}
          style={{ left: `${state.menuPos.left}px`, transformOrigin: `${state.menuPos.originX}px top` }}
        >
          <div className="workspace-menu-count" role="presentation">{tabCount(state.layout)} из {tabLimit} вкладок</div>
          {[
            { label: 'Проект', items: pickerToolIds.filter(tool => tool === 'overview') },
            ...groups,
            { label: 'Помощь', items: pickerToolIds.filter(tool => tool === 'trainer' || isTheoryTab(tool)) },
          ].map(group => <div key={group.label} role="group" aria-label={group.label}>
            <div className="workspace-menu-group-label" aria-hidden="true">{group.label}</div>
            {group.items.map(tool => (
            <button
              key={tool}
              type="button"
              role="menuitem"
              tabIndex={-1}
              onClick={() => {
                isTheoryTab(tool) ? actions.openTheory(panel.id) : actions.openTool(tool, panel.id)
                requestAnimationFrame(() => {
                  const tab = document.querySelector<HTMLElement>(
                    isTheoryTab(tool) ? '[role="tab"][aria-selected="true"][id*="-theory-"]'
                      : `[role="tab"][aria-selected="true"][id$="-${tool}"]`,
                  )
                  const focusTarget = tab ?? menuTrigger.current
                  focusTarget?.focus()
                })
              }}
            >
              <span aria-hidden="true">
                <Icon name={`picker-${isTheoryTab(tool) ? 'materials' : tool}`} />
              </span>
              {isTheoryTab(tool) ? 'Теория' : tools[tool].label}
            </button>
            ))}
          </div>)}
        </div>
      )}
      <div
        className="workspace-panel-content"
        id={`panel-${panel.id}`}
        inert={Boolean(panel.active && state.applyingModules.has(panel.active))}
        role={panel.active ? 'tabpanel' : undefined}
        aria-labelledby={panel.active ? `tab-${panel.id}-${panel.active}` : undefined}
        onPointerDown={() => actions.setMenu(null)}
      >
        <WorkspacePanelContent panel={panel} />
      </div>
    </section>
  )
}
