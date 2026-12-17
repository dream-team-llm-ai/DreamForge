import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { ArtifactModule, ProjectOverviewOut } from '../api/types'
import { moduleKeyToToolId } from '../api/projects'
import './workspaceTabFocus.css'
import { Backlog } from './Backlog'
import { Canvas } from './Canvas'
import { ConflictBar } from './ConflictBar'
import { ArtifactDecisionTrail } from './DecisionTrail'
import { Icon, IconButton } from './Icon'
import { ProjectImpactMap } from './ImpactMap'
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

function findOverviewModule(overview: ProjectOverviewOut, module: ArtifactModule) {
  return overview.phases.flatMap(phase => phase.modules).find(mod => mod.key === module)
}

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
          impactMap={
            <ProjectImpactMap
              projectId={state.project.id}
              overview={state.overview}
              analysis={state.analysisEditor.value}
              analysisVersion={state.analysisEditor.version ?? 0}
              materials={state.materials}
              onOpenMaterial={id => actions.openMaterial(id, panel.id)}
              onOpenTool={tool => actions.openTool(tool, panel.id)}
              variant="overview"
            />
          }
          onOpenTeam={() => actions.setTeamModalOpen(true)}
          onOpen={tool => actions.openTool(tool, panel.id)}
          onOpenModule={moduleKey => {
            if (moduleKey === 'research_analysis') {
              actions.setResearchTab('analysis')
              actions.openTool('research', panel.id)
              return
            }
            if (moduleKey === 'research_plan') {
              actions.setResearchTab('plan')
              actions.openTool('research', panel.id)
              return
            }
            const toolId = moduleKeyToToolId(moduleKey)
            if (toolId) {
              actions.openTool(toolId, panel.id)
            }
          }}
          onOpenRecapTarget={target => {
            if (target === 'team_reviews') {
              actions.setSprintsTab('reviews')
              actions.openTool('sprints', panel.id)
              return
            }
            actions.openTool('backlog', panel.id)
          }}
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
            saveStatus={state.ikrEditor.saveStatus}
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
    case 'smarter': {
      const smarterModule = findOverviewModule(state.overview, 'smarter')
      return (
        <>
          <ConflictBar controller={state.smarterEditor} />
          <Smarter
            value={state.smarterEditor.value}
            onChange={state.smarterEditor.change}
            error={state.smarterEditor.error}
            activeField={state.trainerMode === 'smarter' ? state.activeField : null}
            onFieldFocus={field => actions.setActiveField('smarter', field)}
            needsReview={Boolean(smarterModule?.needs_review)}
            reviewTrigger={smarterModule?.review_trigger ?? null}
            onConfirmReviewed={() => actions.confirmArtifactReviewed('smarter')}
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
    }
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
            saveStatus={state.researchEditor.saveStatus}
            activeTab={state.researchTab}
            onTabChange={actions.setResearchTab}
            materials={state.materials}
            materialEditor={state.materialEditor}
            setMaterialEditor={actions.setMaterialEditor}
            onSaveMaterial={actions.saveMaterial}
            analysis={state.analysisEditor.value}
            onChangeAnalysis={state.analysisEditor.change}
            analysisError={state.analysisEditor.error}
            analysisSaveStatus={state.analysisEditor.saveStatus}
            onFieldFocus={field => actions.setActiveField(
              state.researchTab === 'analysis' ? 'research_analysis' : 'research_plan', field,
            )}
            onAnalyzeMaterial={code => actions.setMaterialIds([code])}
            onOpenMaterial={id => actions.openMaterial(id, panel.id)}
            focusedMaterialId={state.focusedMaterialId}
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
            impactMap={
              state.researchTab === 'analysis' ? (
                <ProjectImpactMap
                  projectId={state.project.id}
                  overview={state.overview}
                  analysis={state.analysisEditor.value}
                  analysisVersion={state.analysisEditor.version ?? 0}
                  materials={state.materials}
                  onOpenMaterial={id => actions.openMaterial(id, panel.id)}
                  onOpenTool={tool => actions.openTool(tool, panel.id)}
                  variant="analysis"
                />
              ) : undefined
            }
          />
        </>
      )
    }
    case 'canvas': {
      const canvasModule = findOverviewModule(state.overview, 'canvas')
      return (
        <>
          <ConflictBar controller={state.canvasEditor} />
          <Canvas
            value={state.canvasEditor.value}
            onChange={state.canvasEditor.change}
            error={state.canvasEditor.error}
            onFieldFocus={field => actions.setActiveField('canvas', field)}
            needsReview={Boolean(canvasModule?.needs_review)}
            reviewTrigger={canvasModule?.review_trigger ?? null}
            onConfirmReviewed={() => actions.confirmArtifactReviewed('canvas')}
            onAssembleWithAi={() => { void actions.assembleCanvasWithAi() }}
            aiBusy={Boolean(state.pendingDialog) || state.assemblingCanvas}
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
    }
    case 'stories': {
      const storyMapModule = findOverviewModule(state.overview, 'story_map')
      return (
        <>
          <ConflictBar controller={state.storyMapEditor} />
          <StoryMap
            value={state.storyMapEditor.value}
            onChange={state.storyMapEditor.change}
            error={state.storyMapEditor.error}
            onFieldFocus={field => actions.setActiveField('story_map', field)}
            needsReview={Boolean(storyMapModule?.needs_review)}
            reviewTrigger={storyMapModule?.review_trigger ?? null}
            onConfirmReviewed={() => actions.confirmArtifactReviewed('story_map')}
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
    }
    case 'backlog':
      return (
        <Backlog
          items={state.backlog}
          cycleTime={state.backlogCycleTime}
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
            saveStatus={state.sprintSaveStatus}
            onAddSprintItem={actions.addSprintItem}
            onRemoveSprintItem={actions.removeSprintItem}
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
            focusedReviewId={state.focusedReviewId}
            onClearFocusedReview={actions.clearFocusedReview}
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
  const [tabsMenuOpen, setTabsMenuOpen] = useState(false)
  const tabsMenuRef = useRef<HTMLDivElement>(null)
  const tabsMenuTrigger = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    if (menuOpen) meta.menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus()
  }, [menuOpen, meta.menuRef])

  useLayoutEffect(() => {
    if (tabsMenuOpen) tabsMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus()
  }, [tabsMenuOpen])

  useEffect(() => {
    if (menuOpen || panel.tabs.length <= 1) setTabsMenuOpen(false)
  }, [menuOpen, panel.active, panel.tabs.length])

  useEffect(() => {
    if (!panel.active) return
    const tab = document.getElementById(`tab-${panel.id}-${panel.active}`)
    if (!tab || typeof tab.scrollIntoView !== 'function') return
    const rafId = requestAnimationFrame(() => {
      tab.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })
    return () => cancelAnimationFrame(rafId)
  }, [panel.id, panel.active])

  useEffect(() => {
    if (!tabsMenuOpen) return
    function handleOutsidePointerDown(event: PointerEvent) {
      const target = event.target as Node | null
      if (!target) return
      if (tabsMenuRef.current?.contains(target) || tabsMenuTrigger.current?.contains(target)) return
      setTabsMenuOpen(false)
    }
    document.addEventListener('pointerdown', handleOutsidePointerDown)
    return () => document.removeEventListener('pointerdown', handleOutsidePointerDown)
  }, [tabsMenuOpen])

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

  function handleMenuKeyDown(
    event: KeyboardEvent<HTMLDivElement>,
    closeMenu: () => void,
    trigger: HTMLButtonElement | null,
  ) {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeMenu()
      trigger?.focus()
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

  const panelGenitive = panel.id === 'left' ? 'левой панели' : 'правой панели'
  const panelAccusative = panel.id === 'left' ? 'левую панель' : 'правую панель'

  return (
    <section
      className={state.draggedTab ? 'workspace-panel workspace-panel--drop' : 'workspace-panel'}
      aria-label={panel.id === 'left' ? 'Левая панель' : 'Правая панель'}
      onPointerDown={() => actions.dispatchLayout({ type: 'focus', panel: panel.id })}
      onFocusCapture={() => actions.dispatchLayout({ type: 'focus', panel: panel.id })}
      onDragOver={actions.allowDrop}
      onDrop={event => actions.dropTab(event, panel.id)}
    >
      <div className="workspace-toolbar">
        {other && (
          <span className="workspace-panel-badge">
            {panel.id === 'left' ? 'Левая панель' : 'Правая панель'}
          </span>
        )}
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
                  aria-label={meta.tabLabel(tool)}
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
              label={other ? `Новая вкладка (${panel.id === 'left' ? 'левая панель' : 'правая панель'})` : 'Новая вкладка'}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={event => {
                setTabsMenuOpen(false)
                actions.toggleMenu(panel.id, event.currentTarget)
              }}
            />
            {panel.tabs.length > 1 && (
              <button
                ref={tabsMenuTrigger}
                type="button"
                className="workspace-icon-button workspace-tabs-list-trigger"
                aria-label={other ? `Открытые вкладки ${panelGenitive} (${panel.tabs.length})` : `Открытые вкладки (${panel.tabs.length})`}
                title="Список открытых вкладок"
                aria-haspopup="menu"
                aria-expanded={tabsMenuOpen}
                onClick={() => {
                  actions.setMenu(null)
                  setTabsMenuOpen(open => !open)
                }}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M4 6L8 10L12 6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            )}
          </div>
        </div>
        <div className="workspace-toolbar-actions">
          {other ? (
            <>
              {!state.isMobile && (
                <IconButton
                  icon={state.layout.maximized ? 'minimize' : 'maximize'}
                  label={state.layout.maximized ? `Свернуть ${panelAccusative} (показать обе)` : `Развернуть ${panelAccusative}`}
                  onClick={() => actions.dispatchLayout({ type: 'maximize', panel: panel.id })}
                />
              )}
              <IconButton
                icon="panel-close"
                label={`Закрыть ${panelAccusative}`}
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
          onKeyDown={event => handleMenuKeyDown(event, () => actions.setMenu(null), menuTrigger.current)}
          style={{ left: `${state.menuPos.left}px`, transformOrigin: `${state.menuPos.originX}px top` }}
        >
          <div className="workspace-menu-count" role="presentation">{tabCount(state.layout)} из {tabLimit} вкладок</div>
          {[
            { label: 'Проект', items: pickerToolIds.filter(tool => tool === 'overview') },
            ...groups,
            { label: 'Помощь', items: pickerToolIds.filter(tool => tool === 'trainer' || isTheoryTab(tool)) },
          ].map(group => <div key={group.label} role="group" aria-label={group.label}>
            <div className="workspace-menu-group-label" aria-hidden="true">{group.label}</div>
            {group.items.map(tool => {
              const existingInOther = other
                ? (isTheoryTab(tool)
                    ? other.tabs.find(isTheoryTab)
                    : other.tabs.includes(tool)
                      ? tool
                      : undefined)
                : undefined
              if (existingInOther) {
                return (
                  <div key={tool} className="workspace-menu-other-item" role="presentation">
                    <div className="workspace-menu-other-info">
                      <span className="workspace-menu-other-title">
                        <span aria-hidden="true">
                          <Icon name={`picker-${isTheoryTab(tool) ? 'materials' : tool}`} />
                        </span>
                        <span>{isTheoryTab(tool) ? 'Теория' : tools[tool].label}</span>
                      </span>
                      <span className="workspace-menu-other-note">
                        {other?.id === 'left' ? 'Открыто в левой панели' : 'Открыто в правой панели'}
                      </span>
                    </div>
                    <button
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      className="workspace-menu-move-btn"
                      aria-label={`Переместить «${isTheoryTab(tool) ? 'Теория' : tools[tool].label}» сюда`}
                      onClick={() => {
                        actions.dispatchLayout({ type: 'move', panel: panel.id, tool: existingInOther })
                        actions.setMenu(null)
                        requestAnimationFrame(() => document.getElementById(`tab-${panel.id}-${existingInOther}`)?.focus())
                      }}
                    >
                      Переместить сюда
                    </button>
                  </div>
                )
              }
              return (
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
              )
            })}
          </div>)}
        </div>
      )}
      {tabsMenuOpen && panel.tabs.length > 1 && (
        <div
          ref={tabsMenuRef}
          className="workspace-menu workspace-tabs-menu"
          role="menu"
          aria-label="Открытые вкладки панели"
          onKeyDown={event => handleMenuKeyDown(event, () => setTabsMenuOpen(false), tabsMenuTrigger.current)}
        >
          <div className="workspace-menu-group-label" role="presentation">
            Открытые вкладки ({panel.tabs.length})
          </div>
          {panel.tabs.map(tool => (
            <button
              key={tool}
              type="button"
              role="menuitem"
              tabIndex={-1}
              aria-current={panel.active === tool ? 'true' : undefined}
              onClick={() => {
                actions.openTool(tool, panel.id)
                setTabsMenuOpen(false)
                requestAnimationFrame(() => document.getElementById(`tab-${panel.id}-${tool}`)?.focus())
              }}
            >
              <span aria-hidden="true">
                <Icon name={!isTheoryTab(tool) && tool !== 'trainer' ? `${tool}-tab` : tools[tool].icon} />
              </span>
              {meta.tabLabel(tool)}
            </button>
          ))}
        </div>
      )}
      <div
        className="workspace-panel-content"
        id={`panel-${panel.id}`}
        inert={Boolean(panel.active && state.applyingModules.has(panel.active))}
        role={panel.active ? 'tabpanel' : undefined}
        aria-labelledby={panel.active ? `tab-${panel.id}-${panel.active}` : undefined}
        onPointerDown={() => {
          actions.setMenu(null)
          setTabsMenuOpen(false)
        }}
      >
        <WorkspacePanelContent panel={panel} />
      </div>
    </section>
  )
}
