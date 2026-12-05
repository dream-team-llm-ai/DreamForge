import { useEffect, useMemo, useReducer, useRef, useState, type DragEvent, type PointerEvent } from 'react'
import type { Profile } from '../api/mockAccount'
import { projectApi, type Project } from '../api/mockProject'
import { trainerApi, type Dialog, type Message } from '../api/mockTrainer'
import { AppHeader } from '../ui'
import { Icon, IconButton } from './Icon'
import { initialLayout, updateLayout, type PanelId, type ToolId } from './panels'
import { groups, pickerToolIds, toolIds, tools } from './tools'
import { Trainer, type PromptId } from './Trainer'
import { ProjectOverview } from './ProjectOverview'
import { Ikr } from './Ikr'
import { ikrApi, type Ikr as IkrValue } from '../api/mockIkr'
import { smarterApi, smarterCriteria, type SmarterDraft, type SmarterProposal } from '../api/mockSmarter'
import { Smarter } from './Smarter'
import { Research } from './Research'
import { researchApi, type Hypothesis, type ResearchPlan } from '../api/mockResearch'
import './workspace.css'

const tabTransferType = 'application/x-dreamforge-tab'
const stackedPanels = '(max-width: 760px)'

function clampSplit(value: number) {
  return Math.max(25, Math.min(75, value))
}

export function Workspace({ profile, project: initialProject }: { profile: Profile; project: Project }) {
  const [project, setProject] = useState(initialProject)
  const [ikr, setIkr] = useState(() => ikrApi.read(profile.email))
  const [ikrError, setIkrError] = useState(false)
  const [smarter, setSmarter] = useState(() => smarterApi.read(profile.email, initialProject.name))
  const [smarterError, setSmarterError] = useState(false)
  const [research, setResearch] = useState(() => researchApi.read(profile.email))
  const [researchError, setResearchError] = useState(false)
  const [layout, dispatch] = useReducer(updateLayout, initialLayout)
  const [stacked, setStacked] = useState(() => matchMedia(stackedPanels).matches)
  const [collapsed, setCollapsed] = useState(() => matchMedia(stackedPanels).matches)
  const [projectExpanded, setProjectExpanded] = useState(true)
  const [split, setSplit] = useState(62)
  const [menu, setMenu] = useState<PanelId | null>(null)
  const [menuLeft, setMenuLeft] = useState(8)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [draggedTab, setDraggedTab] = useState<ToolId | null>(null)
  const [dialogs, setDialogs] = useState(() => trainerApi.readDialogs(profile.email))
  const [activeDialogs, setActiveDialogs] = useState<Partial<Record<'general' | NonNullable<Dialog['scope']>, string | null>>>({})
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
  const scope = layout.panels.some(panel => panel.active === 'research' || panel.active === 'theory-research')
    ? 'research' : layout.panels.some(panel => panel.active === 'smarter' || panel.active === 'theory-smarter')
      ? 'smarter' : layout.panels.some(panel => panel.active === 'ikr' || panel.active === 'theory-ikr') ? 'ikr' : undefined
  const dialogScope = scope ?? 'general'
  const scopedDialogs = dialogs.filter(dialog => dialog.scope === scope)
  if (scope === 'smarter' && !scopedDialogs.some(dialog => dialog.id === smarterDemo.id)) {
    scopedDialogs.push(smarterDemo)
  }
  if (scope === 'research' && !scopedDialogs.some(dialog => dialog.id === researchDemo.id)) {
    scopedDialogs.push(researchDemo)
  }
  const activeDialog = activeDialogs[dialogScope] === undefined ? scopedDialogs[0]?.id : activeDialogs[dialogScope]
  const trainerDialog = scopedDialogs.find(dialog => dialog.id === activeDialog)
  const selectedTool = layout.panels.find(panel => panel.id === layout.focused)?.active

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

  function openTool(tool: ToolId, panel?: PanelId) {
    const target = panel ?? layout.focused
    const companion = tool === 'ikr' ? 'theory-ikr' : tool === 'smarter' ? 'theory-smarter'
      : tool === 'research' ? 'theory-research' : undefined
    if (companion && layout.panels.length === 1) {
      const other = target === 'left' ? 'right' : 'left'
      dispatch({ type: 'split', panel: target })
      if (layout.panels[0].tabs.includes('trainer')) {
        dispatch({ type: 'move', tool: 'trainer', panel: other })
      } else {
        dispatch({ type: 'open', tool: 'trainer', panel: other })
      }
    }
    dispatch({ type: 'open', tool, panel: target, companion })
    setMenu(null)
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
      const reply = await trainerApi.reply(message, project.name, topic, scope, smarter.expanded)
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
    return (
      <button key={tool} type="button" className={`workspace-nav-item workspace-nav-item--${tool}`}
        data-companion={tool === 'trainer' && Boolean(scope) && selectedTool !== tool &&
          visiblePanels.some(panel => panel.active === tool) ? 'true' : undefined}
        aria-current={selectedTool === tool ? 'page' : undefined} title={tools[tool].label}
        onClick={() => openTool(tool)}>
        <Icon name={tool === 'trainer' ? 'trainer-nav' : tools[tool].icon} />
        <span>{tools[tool].label}</span>
      </button>
    )
  }

  return (
    <div className={collapsed ? 'workspace workspace--collapsed' : 'workspace'}>
      <aside className="workspace-sidebar">
        <div className="workspace-brand">
          <strong>AI PDLC-тренер</strong>
          <IconButton icon="collapse" label={collapsed ? 'Развернуть меню' : 'Свернуть меню'}
            aria-expanded={!collapsed} onClick={() => {
              setCollapsed(current => !current)
              setProjectExpanded(true)
            }} />
        </div>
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
          {navigationButton('materials')}
          {navigationButton('trainer')}
        </nav>
      </aside>
      <main className="workspace-main">
        <AppHeader profile={profile} workspace />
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
                  onDragOver={allowDrop} onDrop={event => dropTab(event, panel.id)}>
                  <div className="workspace-toolbar">
                    <div className="workspace-tab-strip">
                      <div className="workspace-tabs" role="tablist" aria-label="Вкладки панели">
                        {panel.tabs.map(tool => (
                          <div key={tool} title={tools[tool].label}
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
                              <Icon name={tool === 'overview' || tool === 'ikr' || tool === 'smarter' || tool === 'research'
                                ? `${tool}-tab` : tools[tool].icon} /><span>{tools[tool].label}</span>
                            </button>
                            <IconButton icon="close" label={`Закрыть вкладку «${tools[tool].label}»`}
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
                        <button key={tool} type="button" onClick={() => openTool(tool, panel.id)}>
                          <span><Icon name={`picker-${tool}`} /></span>{tools[tool].label}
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
                              {scopedDialogs.map(dialog => (
                                <li key={dialog.id}>
                                  <button type="button" title={dialog.title}
                                    aria-current={activeDialog === dialog.id ? 'true' : undefined}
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
                    ) : panel.active === 'theory-ikr' ? (
                      <article className="artifact artifact-theory">
                        <h1>Теория: ИКР</h1>
                        <p>Идеальный конечный результат описывает пользу для пользователя в ситуации, когда проблема уже решена.</p>
                        <ol>
                          <li>Система сама выполняет нужную функцию.</li>
                          <li>Функция выполняется даже без системы.</li>
                          <li>Потребность исчезает и функция больше не нужна.</li>
                        </ol>
                      </article>
                    ) : panel.active === 'smarter' ? (
                      <Smarter value={smarter} onChange={saveSmarter} error={smarterError} />
                    ) : panel.active === 'theory-smarter' ? (
                      <article className="artifact artifact-theory">
                        <h1>Теория: SMARTER</h1>
                        <p>SMARTER помогает сформулировать цель и заранее определить, как оценить и пересмотреть её.</p>
                        <ol>{smarterCriteria.map(criterion => (
                          <li key={criterion.id}><strong>{criterion.name} — {criterion.label}.</strong> {criterion.prompt}</li>
                        ))}</ol>
                      </article>
                    ) : panel.active === 'research' ? (
                      <Research plan={research} onChange={saveResearch} error={researchError} />
                    ) : panel.active === 'theory-research' ? (
                      <article className="artifact artifact-theory">
                        <h1>Теория: исследование</h1>
                        <p>План исследования связывает цели, вопросы и гипотезы с тем, как команда получит и оценит данные.</p>
                        <ol>
                          <li>Определите, что нужно узнать для принятия решения.</li>
                          <li>Сформулируйте проверяемые гипотезы и критерии проверки.</li>
                          <li>Опишите участников, запланируйте действия и зафиксируйте ожидаемые результаты.</li>
                        </ol>
                      </article>
                    ) : (
                      <div className="workspace-placeholder">
                        {panel.active ? <><h1>{tools[panel.active].label}</h1><p>Инструмент пока в разработке.</p></>
                          : <button type="button" className="text-button" onClick={() => toggleMenu(panel.id)}>
                            Открыть инструмент
                          </button>}
                      </div>
                    )}
                  </div>
                </section>
              </div>
            )
          })}
        </div>
      </main>
    </div>
  )
}
