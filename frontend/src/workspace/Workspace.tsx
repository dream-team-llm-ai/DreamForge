import { useEffect, useMemo, useReducer, useRef, useState, type DragEvent, type PointerEvent } from 'react'
import type { Profile } from '../api/mockAccount'
import { projectApi, type Project } from '../api/mockProject'
import { trainerApi, type Dialog, type Message } from '../api/mockTrainer'
import { AppHeader } from '../ui'
import { Icon, IconButton } from './Icon'
import { isTheoryTab, stageIds, tabCount, tabLimit, theorySection, theoryTab, updateLayout,
  type PanelId, type StageId, type ToolId } from './panels'
import { groups, pickerToolIds, toolIds, tools } from './tools'
import { Trainer, type PromptId } from './Trainer'
import { ProjectOverview } from './ProjectOverview'
import { Ikr } from './Ikr'
import { ikrApi, type Ikr as IkrValue } from '../api/mockIkr'
import { smarterApi, type SmarterDraft, type SmarterProposal } from '../api/mockSmarter'
import { Smarter } from './Smarter'
import { Research } from './Research'
import { researchApi, type Hypothesis, type ResearchPlan } from '../api/mockResearch'
import { Theory } from './Theory'
import { Canvas } from './Canvas'
import { canvasApi } from '../api/mockCanvas'
import { StoryMap } from './StoryMap'
import { storyMapApi } from '../api/mockStoryMap'
import { Backlog } from './Backlog'
import { backlogApi, mockDemoMembers } from '../api/mockBacklog'
import { Sprints } from './Sprints'
import { computeSprintCapacity, sprintsApi } from '../api/mockSprints'
import type { BacklogItemOut, CanvasData, SprintDetailOut, StoryMapData } from '../api/types'
import { readWorkspace, saveWorkspace, type DialogSelection } from './workspaceStorage'
import './workspace.css'

const tabTransferType = 'application/x-dreamforge-tab'
const stackedPanels = '(max-width: 760px)'

function clampSplit(value: number) {
  return Math.max(25, Math.min(75, value))
}

export function Workspace({ profile, project: initialProject, onProjects, onLogout }: {
  profile: Profile
  project: Project
  onProjects?: () => void
  onLogout?: () => void
}) {
  const [project, setProject] = useState(initialProject)
  const [ikr, setIkr] = useState(() => ikrApi.read(profile.email))
  const [ikrError, setIkrError] = useState(false)
  const [smarter, setSmarter] = useState(() => smarterApi.read(profile.email, initialProject.name))
  const [smarterError, setSmarterError] = useState(false)
  const [research, setResearch] = useState(() => researchApi.read(profile.email))
  const [researchError, setResearchError] = useState(false)
  const [canvas, setCanvas] = useState(() => canvasApi.read(profile.email))
  const [canvasError, setCanvasError] = useState(false)
  const [storyMap, setStoryMap] = useState(() => storyMapApi.read(profile.email))
  const [storyMapError, setStoryMapError] = useState(false)
  const [backlog, setBacklog] = useState(() => backlogApi.read(profile.email))
  const [backlogError, setBacklogError] = useState(false)
  const [initialWorkspace] = useState(() => readWorkspace(profile.email))
  const [sprints, setSprints] = useState(() => sprintsApi.read(profile.email))
  const [sprintsError, setSprintsError] = useState(false)
  const [activeSprintId, setActiveSprintId] = useState<string | null>(() => {
    const savedId = initialWorkspace.activeSprintId
    return savedId && sprints.some(sprint => sprint.id === savedId) ? savedId : sprints[0]?.id ?? null
  })
  const [layout, dispatch] = useReducer(updateLayout, initialWorkspace.layout)
  const [stacked, setStacked] = useState(() => matchMedia(stackedPanels).matches)
  const [collapsed, setCollapsed] = useState(() => initialWorkspace.collapsed ?? matchMedia(stackedPanels).matches)
  const [projectExpanded, setProjectExpanded] = useState(initialWorkspace.projectExpanded)
  const [split, setSplit] = useState(initialWorkspace.split)
  const [menu, setMenu] = useState<PanelId | null>(null)
  const [menuLeft, setMenuLeft] = useState(8)
  const [historyOpen, setHistoryOpen] = useState(initialWorkspace.historyOpen)
  const [tabLimitNotice, setTabLimitNotice] = useState(false)
  const [draggedTab, setDraggedTab] = useState<ToolId | null>(null)
  const [dialogs, setDialogs] = useState(() => trainerApi.readDialogs(profile.email))
  const [activeDialogs, setActiveDialogs] = useState<DialogSelection>(initialWorkspace.activeDialogs)
  const [draft, setDraft] = useState('')
  const [attachment, setAttachment] = useState('')
  const [pendingDialog, setPendingDialog] = useState<string>()
  const [chatError, setChatError] = useState('')
  const panelArea = useRef<HTMLDivElement>(null)
  const trainerChat = useRef<HTMLDivElement>(null)
  const historyHandle = useRef<HTMLButtonElement>(null)
  const historyClose = useRef<HTMLButtonElement>(null)
  const visiblePanels = layout.panels.filter(panel => !layout.maximized || panel.id === layout.maximized)
  const smarterDemo = useMemo(() => trainerApi.smarterDemo(project.name), [project.name])
  const researchDemo = useMemo(trainerApi.researchDemo, [])
  const trainerPanel = layout.panels.find(panel => panel.active === 'trainer')
  const editor = layout.panels.find(panel => panel.id !== trainerPanel?.id)?.active
  const context = editor && isTheoryTab(editor) ? theorySection(layout, editor) : editor
  const scope = layout.panels.length === 1 && trainerPanel ? layout.trainerStage : stageIds.find(stage => stage === context)
  const dialogScope = scope ?? 'general'
  const demoDialogs = [smarterDemo, researchDemo].filter(demo =>
    demo.scope && (demo.scope === scope || layout.visited.includes(demo.scope)) && !dialogs.some(dialog => dialog.id === demo.id))
  const historyDialogs = [...dialogs, ...demoDialogs]
  const savedSelection = activeDialogs[dialogScope]
  const trainerDialog = savedSelection === null ? undefined
    : historyDialogs.find(dialog => dialog.id === savedSelection) ?? historyDialogs.find(dialog => dialog.scope === scope)
  const selectedTool = layout.panels.find(panel => panel.id === layout.focused)?.active
  const tabsAtLimit = tabCount(layout) >= tabLimit

  useEffect(() => {
    try {
      saveWorkspace(profile.email, { layout, split, collapsed, projectExpanded, historyOpen, activeDialogs, activeSprintId })
    } catch {
      // The current workspace remains usable if local storage is unavailable.
    }
  }, [profile.email, layout, split, collapsed, projectExpanded, historyOpen, activeDialogs, activeSprintId])

  useEffect(() => {
    const query = matchMedia(stackedPanels)
    const resize = (event: MediaQueryListEvent) => setStacked(event.matches)
    query.addEventListener('change', resize)
    return () => query.removeEventListener('change', resize)
  }, [])

  useEffect(() => {
    try {
      trainerApi.saveDialogs(profile.email, dialogs)
    } catch {
      setChatError('Не удалось сохранить историю диалогов в этом браузере.')
    }
  }, [dialogs, profile.email])

  function openTool(tool: ToolId, panel?: PanelId, section?: StageId) {
    const alreadyOpen = layout.panels.some(item => item.tabs.some(tab => tab === tool ||
      (section && isTheoryTab(tab) && theorySection(layout, tab) === section)))
    setTabLimitNotice(tabsAtLimit && !alreadyOpen)
    dispatch({ type: 'open', tool, panel, section })
    setMenu(null)
  }

  function openTheory(panel?: PanelId) {
    const active = layout.panels.find(item => item.id === (panel ?? layout.focused))?.active
    const open = active && isTheoryTab(active) ? active
      : layout.panels.flatMap(item => item.tabs).find(isTheoryTab)
    openTool(open ?? 'theory-ikr', panel)
  }

  function tabLabel(tool: ToolId) {
    return isTheoryTab(tool) ? tools[theoryTab(theorySection(layout, tool))].label : tools[tool].label
  }

  function saveIkr(next: IkrValue) {
    setIkr(next)
    try {
      ikrApi.save(profile.email, next)
      setIkrError(false)
    } catch {
      setIkrError(true)
    }
  }

  function saveSmarter(next: SmarterDraft) {
    setSmarter(next)
    try {
      smarterApi.save(profile.email, next)
      setSmarterError(false)
    } catch {
      setSmarterError(true)
    }
  }

  function applySmarter(proposal: SmarterProposal) {
    saveSmarter({
      expanded: proposal.criterion,
      criteria: { ...smarter.criteria, [proposal.criterion]: proposal.text },
    })
  }

  function saveResearch(next: ResearchPlan) {
    setResearch(next)
    try {
      researchApi.save(profile.email, next)
      setResearchError(false)
    } catch {
      setResearchError(true)
    }
  }

  function applyResearch(proposal: Hypothesis) {
    const exists = research.hypotheses.some(row => row.id === proposal.id)
    const hypotheses = exists ? research.hypotheses.map(row => row.id === proposal.id ? proposal : row)
      : [...research.hypotheses, proposal]
    saveResearch({ ...research, hypotheses, expanded: proposal.id })
  }

  function saveCanvas(next: CanvasData) {
    setCanvas(next)
    try {
      canvasApi.save(profile.email, next)
      setCanvasError(false)
    } catch {
      setCanvasError(true)
    }
  }

  function saveStoryMap(next: StoryMapData) {
    setStoryMap(next)
    try {
      storyMapApi.save(profile.email, next)
      setStoryMapError(false)
    } catch {
      setStoryMapError(true)
    }
  }

  function saveSprints(next: SprintDetailOut[]) {
    setSprints(next)
    try {
      sprintsApi.save(profile.email, next)
      setSprintsError(false)
    } catch {
      setSprintsError(true)
    }
  }

  function saveBacklog(next: BacklogItemOut[]) {
    setBacklog(next)
    try {
      backlogApi.save(profile.email, next)
      setBacklogError(false)
    } catch {
      setBacklogError(true)
    }
    const byId = new Map(next.map(item => [item.id, item]))
    saveSprints(sprints.map(sprint => {
      const items = sprint.items.flatMap(item => {
        const updated = byId.get(item.id)
        return updated ? [updated] : []
      })
      return {
        ...sprint,
        items,
        capacity_summary: computeSprintCapacity({
          capacity_unit: sprint.capacity_unit,
          capacity_limit: sprint.capacity_limit,
          team_availability: sprint.team_availability,
          items,
        }),
      }
    }))
  }

  function toggleMenu(panel: PanelId, anchor?: HTMLButtonElement) {
    dispatch({ type: 'focus', panel })
    const bounds = anchor?.closest('.workspace-panel')?.getBoundingClientRect()
    setMenuLeft(bounds && anchor ? anchor.getBoundingClientRect().left - bounds.left : 8)
    setMenu(current => current === panel ? null : panel)
  }

  function selectDialog(id?: string) {
    setActiveDialogs(current => ({ ...current, [dialogScope]: id ?? null }))
    setDraft('')
    setAttachment('')
    if (trainerChat.current && getComputedStyle(trainerChat.current).display === 'none') {
      setHistoryOpen(false)
      requestAnimationFrame(() => trainerChat.current?.querySelector<HTMLInputElement>('.trainer-input')?.focus())
    }
  }

  function closeHistory() {
    setHistoryOpen(false)
    requestAnimationFrame(() => historyHandle.current?.focus())
  }

  async function send(text: string, topic?: PromptId) {
    if (pendingDialog || (!text.trim() && !attachment)) return

    const message: Message = { role: 'user', text: text.trim(), attachment: attachment || undefined }
    const current: Dialog = trainerDialog ?? {
      id: crypto.randomUUID(),
      title: (message.text || attachment).slice(0, 80),
      scope,
      messages: [],
    }
    setActiveDialogs(previous => ({ ...previous, [dialogScope]: current.id }))
    setDraft('')
    setAttachment('')
    setPendingDialog(current.id)
    setChatError('')
    setDialogs(existing => [
      { ...current, messages: [...current.messages, message] },
      ...existing.filter(dialog => dialog.id !== current.id),
    ])

    try {
      const reply = await trainerApi.reply(message, project.name, topic, current.scope, smarter.expanded)
      setDialogs(existing => existing.map(dialog => dialog.id === current.id
        ? { ...dialog, messages: [...dialog.messages, reply] }
        : dialog))
    } catch {
      setChatError('Не удалось получить ответ. Отправьте сообщение ещё раз.')
    } finally {
      setPendingDialog(undefined)
    }
  }

  function resizePanels(event: PointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    const bounds = panelArea.current?.getBoundingClientRect()
    if (!bounds) return

    const position = stacked ? event.clientY - bounds.top : event.clientX - bounds.left
    const extent = stacked ? bounds.height : bounds.width
    setSplit(clampSplit(position / extent * 100))
  }

  function allowDrop(event: DragEvent) {
    if (!event.dataTransfer.types.includes(tabTransferType)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
  }

  function dropTab(event: DragEvent, panel: PanelId, before?: ToolId) {
    const tool = toolIds.find(id => id === event.dataTransfer.getData(tabTransferType))
    if (!tool) return

    event.preventDefault()
    event.stopPropagation()
    dispatch({ type: 'move', panel, tool, before })
    setDraggedTab(null)
  }

  function navigationButton(tool: ToolId) {
    const theory = isTheoryTab(tool)
    const label = theory ? 'Теория' : tools[tool].label
    const selected = theory ? Boolean(selectedTool && isTheoryTab(selectedTool)) : selectedTool === tool
    return (
      <button key={tool} type="button" className={`workspace-nav-item workspace-nav-item--${tool}`}
        data-companion={tool === 'trainer' && Boolean(scope) && selectedTool !== tool &&
          visiblePanels.some(panel => panel.active === tool) ? 'true' : undefined}
        aria-current={selected ? 'page' : undefined} title={label}
        onClick={() => theory ? openTheory() : openTool(tool)}>
        <Icon name={tool === 'trainer' ? 'trainer-nav' : tools[tool].icon} />
        <span>{label}</span>
      </button>
    )
  }

  return (
    <div className={collapsed ? 'workspace workspace--collapsed' : 'workspace'}>
      <aside className="workspace-sidebar">
        <div className="workspace-brand">
          <strong>AI PDLC-тренер</strong>
        </div>
        <button type="button" className="workspace-sidebar-handle"
          aria-label={collapsed ? 'Развернуть меню' : 'Свернуть меню'} aria-expanded={!collapsed}
          onClick={() => {
            setCollapsed(current => !current)
            setProjectExpanded(true)
          }}>{collapsed ? '›' : '‹'}</button>
        <button className="workspace-project" type="button" title={project.name} aria-expanded={projectExpanded}
          aria-controls="workspace-project-navigation" onClick={() => setProjectExpanded(current => !current)}>
          <Icon name="folder" /><span>{project.name}</span><Icon name="chevron" />
        </button>
        <nav className="workspace-nav" id="workspace-project-navigation" aria-label="Инструменты проекта" hidden={!projectExpanded}>
          {navigationButton('overview')}
          {groups.map(group => <section key={group.label} aria-label={group.label}>
            <h2>{group.label}</h2>
            {group.items.map(navigationButton)}
          </section>)}
        </nav>
        <nav className="workspace-nav workspace-nav--footer" aria-label="Помощь">
          {navigationButton('theory-ikr')}
          {navigationButton('trainer')}
        </nav>
      </aside>
      <main className="workspace-main">
        <AppHeader profile={profile} workspace onProjects={onProjects} onLogout={onLogout} />
        <div className="workspace-panels" ref={panelArea}>
          {visiblePanels.map((panel, index) => {
            const other = layout.panels.find(candidate => candidate.id !== panel.id)
            return (
              <div className="workspace-panel-slot" key={panel.id}
                style={visiblePanels.length === 2 ? { flex: index === 0 ? split : 100 - split } : undefined}>
                {index === 1 && <div className="workspace-divider" role="separator" tabIndex={0}
                  aria-label="Размер панелей" aria-orientation={stacked ? 'horizontal' : 'vertical'}
                  aria-valuemin={25} aria-valuemax={75} aria-valuenow={Math.round(split)}
                  onPointerDown={event => {
                    if (event.button !== 0) return
                    event.preventDefault()
                    event.currentTarget.setPointerCapture(event.pointerId)
                  }}
                  onPointerMove={resizePanels}
                  onKeyDown={event => {
                    const previous = stacked ? 'ArrowUp' : 'ArrowLeft'
                    const next = stacked ? 'ArrowDown' : 'ArrowRight'
                    if (event.key !== previous && event.key !== next) return
                    event.preventDefault()
                    setSplit(value => clampSplit(value + (event.key === previous ? -5 : 5)))
                  }} />}
                <section className={draggedTab ? 'workspace-panel workspace-panel--drop' : 'workspace-panel'}
                  aria-label={panel.id === 'left' ? 'Первая панель' : 'Вторая панель'}
                  onPointerDown={() => dispatch({ type: 'focus', panel: panel.id })}
                  onFocusCapture={() => dispatch({ type: 'focus', panel: panel.id })}
                  onDragOver={allowDrop} onDrop={event => dropTab(event, panel.id)}>
                  <div className="workspace-toolbar">
                    <div className="workspace-tab-strip">
                      <div className="workspace-tabs" role="tablist" aria-label="Вкладки панели">
                        {panel.tabs.map(tool => (
                          <div key={tool} title={tabLabel(tool)}
                            className={panel.active === tool ? 'workspace-tab workspace-tab--active' : 'workspace-tab'}
                            draggable onDragStart={event => {
                              event.dataTransfer.setData(tabTransferType, tool)
                              event.dataTransfer.effectAllowed = 'move'
                              setDraggedTab(tool)
                            }} onDragEnd={() => setDraggedTab(null)}
                            onDragOver={allowDrop} onDrop={event => dropTab(event, panel.id, tool)}>
                            <button type="button" role="tab" id={`tab-${panel.id}-${tool}`}
                              aria-selected={panel.active === tool} aria-controls={`panel-${panel.id}`}
                              onClick={() => openTool(tool, panel.id)}
                              aria-keyshortcuts={other ? (panel.id === 'left' ? 'Alt+ArrowRight' : 'Alt+ArrowLeft') : undefined}
                              onKeyDown={event => {
                                const direction = panel.id === 'left' ? 'ArrowRight' : 'ArrowLeft'
                                if (other && event.altKey && event.key === direction) {
                                  event.preventDefault()
                                  dispatch({ type: 'move', panel: other.id, tool })
                                }
                              }}>
                              <Icon name={!isTheoryTab(tool) && tool !== 'trainer'
                                ? `${tool}-tab` : tools[tool].icon} /><span>{tabLabel(tool)}</span>
                            </button>
                            <IconButton icon="close" label={`Закрыть вкладку «${tabLabel(tool)}»`}
                              onClick={() => dispatch({ type: 'close-tab', panel: panel.id, tool })} />
                          </div>
                        ))}
                      </div>
                      <div className="workspace-add-tab">
                        <IconButton icon="plus" label="Новая вкладка" aria-expanded={menu === panel.id}
                          onClick={event => toggleMenu(panel.id, event.currentTarget)} />
                      </div>
                    </div>
                    <div className="workspace-toolbar-actions">
                      {other ? (
                        <>
                          <IconButton icon={layout.maximized ? 'minimize' : 'maximize'}
                            label={layout.maximized ? 'Восстановить панели' : 'Развернуть панель'}
                            onClick={() => dispatch({ type: 'maximize', panel: panel.id })} />
                          <IconButton icon="panel-close" label="Закрыть панель"
                            onClick={() => {
                              setMenu(null)
                              dispatch({ type: 'close-panel', panel: panel.id })
                            }} />
                        </>
                      ) : <IconButton icon="split" label="Разделить рабочую область" onClick={() => {
                        setMenu(null)
                        dispatch({ type: 'split', panel: panel.id })
                      }} />}
                    </div>
                  </div>
                  {menu === panel.id && (
                    <div className="workspace-menu" aria-label="Открыть инструмент"
                      style={{ left: `clamp(0px, ${menuLeft}px, max(0px, calc(100% - 224px)))` }}
                      onKeyDown={event => {
                        if (event.key === 'Escape') setMenu(null)
                      }}>
                      {pickerToolIds.map(tool => (
                        <button key={tool} type="button" onClick={() => isTheoryTab(tool) ? openTheory(panel.id) : openTool(tool, panel.id)}>
                          <span><Icon name={`picker-${isTheoryTab(tool) ? 'materials' : tool}`} /></span>
                          {isTheoryTab(tool) ? 'Теория' : tools[tool].label}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="workspace-panel-content" id={`panel-${panel.id}`}
                    role={panel.active ? 'tabpanel' : undefined}
                    aria-labelledby={panel.active ? `tab-${panel.id}-${panel.active}` : undefined}
                    onPointerDown={() => setMenu(null)}>
                    {panel.active === 'trainer' ? (
                      <div className={historyOpen ? 'trainer-region trainer-region--with-history' : 'trainer-region'}>
                        {historyOpen ? (
                          <button ref={historyClose} type="button"
                            className="trainer-history-handle trainer-history-handle--close" aria-label="Закрыть историю"
                            aria-expanded="true" aria-controls="trainer-history" onClick={closeHistory}>‹</button>
                        ) : (
                          <button ref={historyHandle} type="button" className="trainer-history-handle" aria-label="Открыть историю диалогов"
                            aria-expanded="false" aria-controls="trainer-history" onClick={() => {
                              setHistoryOpen(true)
                              requestAnimationFrame(() => historyClose.current?.focus())
                            }}>›</button>
                        )}
                        <div className="trainer-history-drawer" inert={!historyOpen}>
                          <aside className="trainer-history" id="trainer-history" aria-labelledby="trainer-history-title"
                            onKeyDown={event => {
                              if (event.key === 'Escape') closeHistory()
                            }}>
                            <header className="trainer-history-header">
                              <h2 id="trainer-history-title">Диалоги</h2>
                              <IconButton icon="new-dialog" label="Новый диалог" onClick={() => selectDialog()} />
                            </header>
                            <ul className="trainer-history-list">
                              {historyDialogs.map(dialog => (
                                <li key={dialog.id}>
                                  <button type="button" title={dialog.title}
                                    aria-current={trainerDialog?.id === dialog.id ? 'true' : undefined}
                                    onClick={() => selectDialog(dialog.id)}>{dialog.title}</button>
                                </li>
                              ))}
                            </ul>
                          </aside>
                        </div>
                        <div className="trainer-chat" ref={trainerChat}>
                          <Trainer dialog={trainerDialog} draft={draft} attachment={attachment} busy={Boolean(pendingDialog)} scope={scope}
                            onDraft={setDraft} onAttachment={setAttachment} onSend={send}
                            onApplySmarter={applySmarter} smarterValues={smarter.criteria}
                            onApplyResearch={applyResearch} hypotheses={research.hypotheses} />
                          {chatError && <p className="workspace-chat-error" role="alert">{chatError}</p>}
                        </div>
                      </div>
                    ) : panel.active === 'overview' ? (
                      <ProjectOverview project={project} onOpen={tool => openTool(tool, panel.id)}
                        onSave={async next => setProject(await projectApi.saveProject(profile.email, next))} />
                    ) : panel.active === 'ikr' ? (
                      <Ikr value={ikr} onChange={saveIkr} error={ikrError} />
                    ) : panel.active === 'smarter' ? (
                      <Smarter value={smarter} onChange={saveSmarter} error={smarterError} />
                    ) : panel.active === 'research' ? (
                      <Research plan={research} onChange={saveResearch} error={researchError} />
                    ) : panel.active === 'canvas' ? (
                      <Canvas value={canvas} onChange={saveCanvas} error={canvasError} />
                    ) : panel.active === 'stories' ? (
                      <StoryMap value={storyMap} onChange={saveStoryMap} error={storyMapError} />
                    ) : panel.active === 'backlog' ? (
                      <Backlog items={backlog} members={mockDemoMembers} onChange={saveBacklog} error={backlogError} />
                    ) : panel.active === 'sprints' ? (
                      <Sprints sprints={sprints} activeSprintId={activeSprintId} backlogItems={backlog}
                        members={mockDemoMembers} onSelectSprint={setActiveSprintId} onChangeSprints={saveSprints} error={sprintsError} />
                    ) : panel.active && isTheoryTab(panel.active) ? (
                      <Theory key={panel.active} section={theorySection(layout, panel.active)}
                        scrollTop={layout.theoryScroll[panel.active]}
                        onPosition={(section, scrollTop) => {
                          const tool = panel.active
                          if (tool && isTheoryTab(tool)) dispatch({ type: 'theory-section', tool, section, scrollTop })
                        }}
                        onOpenTab={section => openTool(theoryTab(section), panel.id, section)} />
                    ) : (
                      <div className="workspace-placeholder">
                        <button type="button" className="text-button" onClick={() => toggleMenu(panel.id)}>
                          Открыть инструмент
                        </button>
                      </div>
                    )}
                  </div>
                </section>
              </div>
            )
          })}
        </div>
        {tabLimitNotice && tabsAtLimit &&
          <p className="workspace-tab-limit" role="status">Открыто 10 вкладок. Закройте одну, чтобы открыть новую.</p>}
      </main>
    </div>
  )
}
