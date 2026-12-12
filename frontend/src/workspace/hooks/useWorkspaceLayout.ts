import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent,
} from 'react'
import { ApiError, errorMessage } from '../../api/client'
import type { TrainerMode } from '../../api/types'
import {
  isTheoryTab,
  stageIds,
  tabCount,
  tabLimit,
  theorySection,
  theoryTab,
  updateLayout,
  type Layout,
  type PanelId,
  type StageId,
  type ToolId,
} from '../panels'
import type { ResearchSubtab } from '../Research'
import type { SprintsSubtab } from '../Sprints'
import { toolIds, tools } from '../tools'
import {
  loadWorkspace,
  mergeMonotonicTools,
  restoreWorkspace,
  saveUserPreferences,
  saveWorkspace,
  workspaceDocument,
  type DialogSelection,
} from '../workspaceStorage'

type RestoredWorkspace = ReturnType<typeof restoreWorkspace>

const tabTransferType = 'application/x-dreamforge-tab'
const stackedPanels = '(max-width: 760px)'

const STAGE_TO_MODULE_KEY: Partial<Record<StageId, string>> = {
  research: 'research_plan',
  stories: 'story_map',
  sprints: 'sprint',
}

type EnqueueFn = <T>(key: string, save: () => Promise<T>) => Promise<T>

function stageToModuleKey(stage: StageId): string {
  return STAGE_TO_MODULE_KEY[stage] ?? stage
}

function clampSplit(value: number) {
  return Math.max(25, Math.min(75, value))
}

function scopeToTrainerMode(
  scope: StageId | undefined,
  researchTab: ResearchSubtab,
  sprintsTab: SprintsSubtab,
): TrainerMode {
  switch (scope) {
    case 'ikr':
      return 'ikr'
    case 'research':
      return researchTab === 'analysis' ? 'research_analysis' : 'research_plan'
    case 'smarter':
      return 'smarter'
    case 'canvas':
      return 'canvas'
    case 'stories':
      return 'story_map'
    case 'backlog':
      return 'backlog'
    case 'sprints':
      return sprintsTab === 'reviews' ? 'team_review' : 'sprint'
    default:
      return 'general'
  }
}

/** Управляет раскладкой 320:3, перетаскиванием вкладок, меню инструментов и ресайзом панелей. */
export function useWorkspaceLayout(params: {
  initialWorkspace: RestoredWorkspace
  initialRevisionZero: boolean
  researchTab: ResearchSubtab
  sprintsTab: SprintsSubtab
}) {
  const { initialWorkspace, initialRevisionZero, researchTab, sprintsTab } = params

  const [layout, dispatch] = useReducer(updateLayout, initialWorkspace.layout)
  const [stacked, setStacked] = useState(() => matchMedia(stackedPanels).matches)
  const [collapsed, setCollapsed] = useState(() =>
    initialRevisionZero ? matchMedia(stackedPanels).matches : Boolean(initialWorkspace.collapsed),
  )
  const [split, setSplit] = useState(initialWorkspace.split)
  const [menu, setMenu] = useState<PanelId | null>(null)
  const [menuPos, setMenuPos] = useState({ left: 8, originX: 18 })
  const [historyOpen, setHistoryOpen] = useState(initialWorkspace.historyOpen)
  const [tabLimitNotice, setTabLimitNotice] = useState(false)
  const [draggedTab, setDraggedTab] = useState<ToolId | null>(null)

  const panelArea = useRef<HTMLDivElement>(null)
  const slotRefs = useRef<[HTMLDivElement | null, HTMLDivElement | null]>([null, null])
  const dragSplitRef = useRef<number | null>(null)
  const trainerChat = useRef<HTMLDivElement>(null)
  const historyHandle = useRef<HTMLButtonElement>(null)
  const historyClose = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null)

  const visiblePanels = layout.panels.filter(panel => !layout.maximized || panel.id === layout.maximized)
  const trainerPanel = layout.panels.find(panel => panel.active === 'trainer')
  const editor = layout.panels.find(panel => panel.id !== trainerPanel?.id)?.active
  const context = editor && isTheoryTab(editor) ? theorySection(layout, editor) : editor
  const scope =
    layout.panels.length === 1 && trainerPanel
      ? layout.trainerStage
      : stageIds.find(stage => stage === context)
  const trainerMode = scopeToTrainerMode(scope, researchTab, sprintsTab)
  const dialogScope: StageId | 'general' = scope ?? 'general'
  const selectedTool = layout.panels.find(panel => panel.id === layout.focused)?.active
  const tabsAtLimit = tabCount(layout) >= tabLimit
  const overviewVisible = visiblePanels.some(panel => panel.active === 'overview')

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      for (const panel of layout.panels) {
        if (!panel.active) continue
        const tabButton = document.getElementById(`tab-${panel.id}-${panel.active}`)
        tabButton?.closest('.workspace-tab')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
      }
    })
    return () => window.cancelAnimationFrame(raf)
  }, [layout.panels])

  useEffect(() => {
    const query = matchMedia(stackedPanels)
    const resize = (event: MediaQueryListEvent) => setStacked(event.matches)
    query.addEventListener('change', resize)
    return () => query.removeEventListener('change', resize)
  }, [])

  useEffect(() => {
    if (!menu) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setMenu(null)
      menuTriggerRef.current?.focus()
    }
    function onPointerDown(event: globalThis.PointerEvent) {
      const target = event.target as Node | null
      if (!target) return
      if (menuRef.current?.contains(target) || menuTriggerRef.current?.contains(target)) return
      setMenu(null)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [menu])

  const openTool = useCallback(
    (tool: ToolId, panel?: PanelId, section?: StageId) => {
      const alreadyOpen = layout.panels.some(item =>
        item.tabs.some(
          tab => tab === tool || (section && isTheoryTab(tab) && theorySection(layout, tab) === section),
        ),
      )
      setTabLimitNotice(tabsAtLimit && !alreadyOpen)
      dispatch({ type: 'open', tool, panel, section })
      setMenu(null)
    },
    [layout, tabsAtLimit],
  )

  const openTheory = useCallback(
    (panel?: PanelId) => {
      const active = layout.panels.find(item => item.id === (panel ?? layout.focused))?.active
      const open =
        active && isTheoryTab(active)
          ? active
          : layout.panels.flatMap(item => item.tabs).find(isTheoryTab)
      openTool(open ?? 'theory-ikr', panel)
    },
    [layout.focused, layout.panels, openTool],
  )

  const tabLabel = useCallback(
    (tool: ToolId) => {
      return isTheoryTab(tool) ? tools[theoryTab(theorySection(layout, tool))].label : tools[tool].label
    },
    [layout],
  )

  const toggleMenu = useCallback((panel: PanelId, anchor?: HTMLButtonElement) => {
    dispatch({ type: 'focus', panel })
    menuTriggerRef.current = anchor ?? null
    const bounds = anchor?.closest('.workspace-panel')?.getBoundingClientRect()
    if (bounds && anchor) {
      const anchorRect = anchor.getBoundingClientRect()
      const menuWidth = Math.min(224, bounds.width)
      const rawLeft = anchorRect.left - bounds.left
      const left = Math.max(0, Math.min(rawLeft, Math.max(0, bounds.width - menuWidth)))
      const triggerCenter = rawLeft + anchorRect.width / 2
      const originX = Math.max(12, Math.min(menuWidth - 12, Math.round(triggerCenter - left)))
      setMenuPos({ left: Math.round(left), originX })
    } else {
      setMenuPos({ left: 8, originX: 18 })
    }
    setMenu(current => (current === panel ? null : panel))
  }, [])

  const closeHistory = useCallback(() => {
    setHistoryOpen(false)
    requestAnimationFrame(() => historyHandle.current?.focus())
  }, [])

  const resizePanels = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
      const bounds = panelArea.current?.getBoundingClientRect()
      if (!bounds) return

      const position = stacked ? event.clientY - bounds.top : event.clientX - bounds.left
      const extent = stacked ? bounds.height : bounds.width
      const nextSplit = clampSplit((position / extent) * 100)
      dragSplitRef.current = nextSplit
      if (slotRefs.current[0]) slotRefs.current[0].style.flex = String(nextSplit)
      if (slotRefs.current[1]) slotRefs.current[1].style.flex = String(100 - nextSplit)
      event.currentTarget.setAttribute('aria-valuenow', String(Math.round(nextSplit)))
    },
    [stacked],
  )

  const finishResize = useCallback(() => {
    panelArea.current?.removeAttribute('data-resizing')
    if (dragSplitRef.current === null) return
    const finalSplit = dragSplitRef.current
    dragSplitRef.current = null
    setSplit(finalSplit)
  }, [])

  const allowDrop = useCallback((event: DragEvent) => {
    if (!event.dataTransfer.types.includes(tabTransferType)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
  }, [])

  const dropTab = useCallback((event: DragEvent, panel: PanelId, before?: ToolId) => {
    const tool = toolIds.find(id => id === event.dataTransfer.getData(tabTransferType))
    if (!tool) return

    event.preventDefault()
    event.stopPropagation()
    dispatch({ type: 'move', panel, tool, before })
    setDraggedTab(null)
  }, [])

  return {
    layout,
    dispatch,
    stacked,
    collapsed,
    setCollapsed,
    split,
    setSplit,
    clampSplit,
    menu,
    setMenu,
    menuPos,
    historyOpen,
    setHistoryOpen,
    tabLimitNotice,
    draggedTab,
    setDraggedTab,
    tabTransferType,
    visiblePanels,
    scope,
    dialogScope,
    trainerMode,
    selectedTool,
    tabsAtLimit,
    overviewVisible,
    openTool,
    openTheory,
    tabLabel,
    toggleMenu,
    closeHistory,
    resizePanels,
    finishResize,
    allowDrop,
    dropTab,
    panelArea,
    slotRefs,
    trainerChat,
    historyHandle,
    historyClose,
    menuRef,
  }
}

/** Синхронизирует раскладку workspace (PUT /workspace) и просмотренную теорию (PUT /users/me/preferences). */
export function useWorkspaceSync(params: {
  projectId: string
  initialRevision: number
  initialTrainerSeenTools: string[]
  initialTheorySeenTools: string[]
  layout: Layout
  split: number
  collapsed: boolean
  historyOpen: boolean
  dialogScope: StageId | 'general'
  activeDialogs: DialogSelection
  persistedDialogIds: ReadonlySet<string>
  activeSprintId: string | null
  enqueue: EnqueueFn
}): string {
  const {
    projectId,
    initialRevision,
    initialTrainerSeenTools,
    initialTheorySeenTools,
    layout,
    split,
    collapsed,
    historyOpen,
    dialogScope,
    activeDialogs,
    persistedDialogIds,
    activeSprintId,
    enqueue,
  } = params

  const projectExpanded = true
  const workspaceRevision = useRef(initialRevision)
  const knownTrainerSeenRef = useRef(mergeMonotonicTools([], initialTrainerSeenTools))
  const confirmedTheorySeenRef = useRef(mergeMonotonicTools([], initialTheorySeenTools))
  const lastWorkspace = useRef('')
  const workspaceTimerRef = useRef<number | null>(null)
  const enqueueRef = useRef(enqueue)
  enqueueRef.current = enqueue
  const persistedDialogIdsRef = useRef(persistedDialogIds)
  persistedDialogIdsRef.current = persistedDialogIds
  const [workspaceError, setWorkspaceError] = useState('')

  useEffect(() => {
    return () => {
      if (workspaceTimerRef.current !== null) {
        window.clearTimeout(workspaceTimerRef.current)
        workspaceTimerRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    const hasUnconfirmed = layout.theorySeen.some(
      stage => !confirmedTheorySeenRef.current.includes(stageToModuleKey(stage)),
    )
    if (!hasUnconfirmed) return

    const mergedStages = stageIds.filter(
      stage =>
        layout.theorySeen.includes(stage) ||
        confirmedTheorySeenRef.current.includes(stageToModuleKey(stage)),
    )
    void enqueueRef.current('preferences', async () => {
      try {
        const saved = await saveUserPreferences(mergedStages)
        confirmedTheorySeenRef.current = mergeMonotonicTools(
          confirmedTheorySeenRef.current,
          saved.theory_seen_tools,
        )
      } catch {
        // Не прерываем работу при временной ошибке сохранения предпочтений.
      }
    })
  }, [layout.theorySeen])

  useEffect(() => {
    knownTrainerSeenRef.current = mergeMonotonicTools(
      knownTrainerSeenRef.current,
      layout.visited.map(stageToModuleKey),
    )

    const snapshot = { layout, split, collapsed, projectExpanded, historyOpen, activeDialogs, activeSprintId }
    const rawActiveDialog = activeDialogs[dialogScope] ?? null
    const persistedActiveDialog =
      rawActiveDialog && persistedDialogIdsRef.current.has(rawActiveDialog) ? rawActiveDialog : null
    const fingerprint = JSON.stringify([snapshot, persistedActiveDialog])

    if (lastWorkspace.current === fingerprint) return
    const initial = lastWorkspace.current === ''
    lastWorkspace.current = fingerprint
    if (initial) return

    if (workspaceTimerRef.current !== null) {
      window.clearTimeout(workspaceTimerRef.current)
    }

    workspaceTimerRef.current = window.setTimeout(() => {
      workspaceTimerRef.current = null
      void enqueueRef
        .current('workspace', async () => {
          const state = workspaceDocument(snapshot, persistedActiveDialog, knownTrainerSeenRef.current)
          try {
            const saved = await saveWorkspace(projectId, {
              expected_revision: workspaceRevision.current,
              state,
            })
            workspaceRevision.current = saved.revision
            knownTrainerSeenRef.current = mergeMonotonicTools(
              knownTrainerSeenRef.current,
              saved.state.trainer_seen_tools ?? [],
            )
            setWorkspaceError('')
          } catch (error) {
            if (error instanceof ApiError && error.code === 'WORKSPACE_VERSION_CONFLICT') {
              try {
                const details = error.details
                const currentState =
                  details?.current_state &&
                  typeof details.current_state === 'object' &&
                  !Array.isArray(details.current_state)
                    ? (details.current_state as Record<string, unknown>)
                    : null
                let freshRevision =
                  typeof details?.current_revision === 'number' ? details.current_revision : null
                let freshSeen = Array.isArray(currentState?.trainer_seen_tools)
                  ? (currentState.trainer_seen_tools as unknown[]).filter(
                      (entry): entry is string => typeof entry === 'string',
                    )
                  : null

                if (freshRevision === null || freshSeen === null) {
                  const fresh = await loadWorkspace(projectId)
                  freshRevision = fresh.revision
                  freshSeen = fresh.state.trainer_seen_tools ?? []
                }

                knownTrainerSeenRef.current = mergeMonotonicTools(knownTrainerSeenRef.current, freshSeen)
                const retried = await saveWorkspace(projectId, {
                  expected_revision: freshRevision,
                  state: workspaceDocument(snapshot, persistedActiveDialog, knownTrainerSeenRef.current),
                })
                workspaceRevision.current = retried.revision
                knownTrainerSeenRef.current = mergeMonotonicTools(
                  knownTrainerSeenRef.current,
                  retried.state.trainer_seen_tools ?? [],
                )
                setWorkspaceError('')
                return
              } catch (retryError) {
                if (retryError instanceof ApiError && retryError.status === 401) throw retryError
                setWorkspaceError(
                  errorMessage(retryError, 'Не удалось сохранить раскладку рабочего пространства.'),
                )
                return
              }
            }
            if (error instanceof ApiError && error.status === 401) throw error
            setWorkspaceError(errorMessage(error, 'Не удалось сохранить раскладку рабочего пространства.'))
          }
        })
        .catch(() => undefined)
    }, 450)

    return () => {
      if (workspaceTimerRef.current !== null) {
        window.clearTimeout(workspaceTimerRef.current)
        workspaceTimerRef.current = null
      }
    }
  }, [projectId, layout, split, collapsed, projectExpanded, historyOpen, activeDialogs, activeSprintId, dialogScope])

  return workspaceError
}
