import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type DragEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import type { Profile } from '../api/account'
import { DEFAULT_BACKLOG_FILTERS, backlogApi, type BacklogFilters } from '../api/backlog'
import { ApiError, apiRequest, errorMessage } from '../api/client'
import { projectApi, type Project } from '../api/projects'
import type {
  AgentBriefOut,
  ArtifactModule,
  AuthTokenResponse,
  BacklogCycleTimeOut,
  BacklogItemCreate,
  BacklogItemOut,
  BacklogItemUpdate,
  BacklogReorderRequest,
  CanvasData,
  DialogOut,
  DraftOut,
  MaterialCreate,
  MaterialOut,
  MaterialUpdate,
  ProjectMemberOut,
  ProjectOut,
  ProjectOverviewOut,
  ResearchAnalysisData,
  SprintDetailOut,
  StoryMapData,
  TeamReviewOut,
  TrainerMode,
  TrainerStyle,
} from '../api/types'
import { registerPopstateFlush } from '../router'
import type { Ikr as IkrValue, ResearchPlan, SmarterDraft } from '../api/artifacts'
import type { Dialog, DraftOperation } from '../api/trainer'
import type { ResearchSubtab } from './Research'
import type { MaterialEditorDispatch, MaterialEditorState } from './ResearchMaterials'
import type { SprintsSubtab } from './Sprints'
import type { PromptId } from './Trainer'
import type { Layout, LayoutAction, Panel, PanelId, StageId, ToolId } from './panels'
import type { WorkspaceSearchTarget } from './workspaceSearchModel'
import { useSaveQueue, type SaveStatus } from './useSaveQueue'
import { useWorkspaceArtifacts } from './hooks/useWorkspaceArtifacts'
import type { WorkspaceInitialData } from './hooks/useWorkspaceData'
import { useWorkspaceLayout, useWorkspaceSync } from './hooks/useWorkspaceLayout'
import { useWorkspacePlanning } from './hooks/useWorkspacePlanning'
import { useWorkspaceTrainer, type SendOverride, type StaleDraftInfo } from './hooks/useWorkspaceTrainer'
import { restoreWorkspace } from './workspaceStorage'

export interface WorkspaceProps {
  profile: Profile
  project: Project
  onProjects?: () => void
  onLogout?: () => void
  onUnauthorized?: () => void
  onProfileChange?: (next: AuthTokenResponse) => void
  onAccountDeleted?: () => void
  onSelectProject?: (project: ProjectOut) => void
  onCreateProject?: () => void
  onProjectUpdated?: (project: ProjectOut) => void
}

export interface ConflictController {
  conflict: boolean
  overwriteConflict: () => Promise<void>
  reloadFromLatest: () => Promise<void> | void
}

export interface EditorBinding<T> extends ConflictController {
  value: T
  version?: number
  error: string
  saveStatus?: SaveStatus
  change: (next: T) => void
  confirmCurrent?: () => Promise<void>
}

export interface WorkspaceState {
  profile: Profile
  project: Project
  overview: ProjectOverviewOut
  workspaceError: string
  layout: Layout
  visiblePanels: Panel[]
  renderedPanels: Panel[]
  isMobile: boolean
  isCompactViewport: boolean
  mobileNavOpen: boolean
  stacked: boolean
  collapsed: boolean
  split: number
  menu: PanelId | null
  menuPos: { left: number; originX: number }
  historyOpen: boolean
  artifactHistoryModule: ArtifactModule | null
  tabLimitNotice: boolean
  tabsAtLimit: boolean
  draggedTab: ToolId | null
  selectedTool: ToolId | null | undefined
  scope: StageId | undefined
  trainerMode: TrainerMode
  trainerStyle: TrainerStyle
  activeField: string | null
  trainerReviewTargetId: string | null
  teamModalOpen: boolean
  members: ProjectMemberOut[]
  materials: MaterialOut[]
  materialEditor: MaterialEditorState
  focusedMaterialId: string | null
  focusedReviewId: string | null
  searchAnchor: { key: number; elementId?: string; fieldSelector?: string } | null
  researchTab: ResearchSubtab
  ikrEditor: EditorBinding<IkrValue>
  smarterEditor: EditorBinding<SmarterDraft>
  researchEditor: EditorBinding<ResearchPlan>
  analysisEditor: EditorBinding<ResearchAnalysisData>
  canvasEditor: EditorBinding<CanvasData>
  storyMapEditor: EditorBinding<StoryMapData>
  backlog: BacklogItemOut[]
  backlogCycleTime?: BacklogCycleTimeOut
  filteredBacklogItems: BacklogItemOut[] | undefined
  backlogFilters: BacklogFilters
  backlogFilterStatus: 'idle' | 'loading'
  backlogVersion: number
  backlogError: string
  sprints: SprintDetailOut[]
  sprintEditor: EditorBinding<SprintDetailOut[]>
  sprintSaveStatus: SaveStatus
  activeSprintId: string | null
  sprintsTab: SprintsSubtab
  teamReviews: TeamReviewOut[]
  reviewConflictController: ConflictController
  teamReviewsError: string
  dialogs: DialogOut[]
  trainerDialogSummary: DialogOut | undefined
  trainerDialog: Dialog | undefined
  draft: string
  draftMode: TrainerMode
  materialIds: string[]
  draftErrors: Record<string, string>
  staleDrafts: Record<string, StaleDraftInfo>
  draftOperations: ReadonlyMap<string, DraftOperation>
  applyingModules: ReadonlySet<string>
  pendingDialog: string | undefined
  assemblingCanvas: boolean
  chatError: string
  sendError?: string
  canRetrySend: boolean
  chatStatusNotice: string
}

export interface WorkspaceActions {
  setActiveField: (mode: TrainerMode, field: string | null) => void
  setTrainerReviewTargetId: (id: string | null) => void
  setTrainerStyle: (style: TrainerStyle) => void
  assembleCanvasWithAi: () => Promise<void>
  onProjects?: () => void
  onLogout?: () => void
  onProfileChange?: (next: AuthTokenResponse) => void
  onAccountDeleted?: () => void
  onSelectProject?: (project: ProjectOut) => void
  onCreateProject?: () => void
  dispatchLayout: Dispatch<LayoutAction>
  setCollapsed: (updater: (current: boolean) => boolean) => void
  setMobileNavOpen: (open: boolean) => void
  closeMobileNav: (restoreFocus?: boolean) => void
  setSplit: (updater: number | ((value: number) => number)) => void
  clampSplit: (value: number) => number
  setMenu: (panel: PanelId | null) => void
  setHistoryOpen: (open: boolean) => void
  openArtifactHistory: (module: ArtifactModule) => void
  closeArtifactHistory: () => void
  setDraggedTab: (tool: ToolId | null) => void
  openTool: (tool: ToolId, panel?: PanelId, section?: StageId) => void
  openTheory: (panel?: PanelId) => void
  toggleMenu: (panel: PanelId, anchor?: HTMLButtonElement) => void
  closeHistory: (restoreFocus: boolean) => void
  resizePanels: (event: PointerEvent<HTMLDivElement>) => void
  finishResize: () => void
  allowDrop: (event: DragEvent) => void
  dropTab: (event: DragEvent, panel: PanelId, before?: ToolId) => void
  setTeamModalOpen: (open: boolean) => void
  updateProject: (next: { title?: string; description?: string }) => Promise<void>
  restoreArtifactVersion: (module: ArtifactModule, version: number, expected: number) => Promise<void>
  setResearchTab: (tab: ResearchSubtab) => void
  openMaterial: (materialId: string, panel?: PanelId) => void
  clearFocusedMaterial: () => void
  clearFocusedReview: () => void
  navigateToSearchTarget: (target: WorkspaceSearchTarget) => void
  clearSearchAnchor: () => void
  confirmArtifactReviewed: (module: ArtifactModule) => Promise<void>
  setMaterialEditor: MaterialEditorDispatch
  saveMaterial: (id: string | null, payload: MaterialCreate & MaterialUpdate) => Promise<MaterialOut | undefined>
  setBacklogFilters: (next: BacklogFilters) => void
  createBacklogItem: (data: BacklogItemCreate) => Promise<BacklogItemOut>
  updateBacklogItem: (id: string, data: BacklogItemUpdate) => Promise<BacklogItemOut>
  deleteBacklogItem: (id: string) => Promise<void>
  reorderBacklog: (request: BacklogReorderRequest) => Promise<void>
  loadAgentBrief: (itemId: string) => Promise<AgentBriefOut>
  setActiveSprintId: (id: string) => void
  setSprintsTab: (tab: SprintsSubtab) => void
  createSprint: () => Promise<void>
  startSprint: (sprintId: string) => Promise<void>
  completeSprint: (sprintId: string) => Promise<void>
  addSprintItem: (sprintId: string, item: BacklogItemOut) => Promise<void>
  removeSprintItem: (sprintId: string, itemId: string) => Promise<void>
  saveTeamReview: (next: TeamReviewOut, optimistic?: boolean) => Promise<TeamReviewOut>
  addMember: (email: string) => Promise<void>
  removeMember: (id: string) => Promise<void>
  selectDialog: (id?: string) => void
  setDraft: (value: string) => void
  setMaterialIds: (ids: string[]) => void
  send: (
    text: string,
    topic?: PromptId,
    quickReplySourceIds?: string[],
    useOriginalSources?: boolean,
    override?: SendOverride,
  ) => Promise<void> | void
  retryLastSend: () => Promise<void>
  applyDraft: (dialogId: string, draft: DraftOut, rationale?: string) => Promise<void>
  dismissDraft: (dialogId: string, draft: DraftOut) => Promise<void>
  rebuildDraft: (draft: DraftOut) => Promise<void>
}

export interface WorkspaceMeta {
  tabTransferType: string
  tabLabel: (tool: ToolId) => string
  panelArea: RefObject<HTMLDivElement | null>
  slotRefs: RefObject<[HTMLDivElement | null, HTMLDivElement | null]>
  trainerChat: RefObject<HTMLDivElement | null>
  historyHandle: RefObject<HTMLButtonElement | null>
  historyClose: RefObject<HTMLButtonElement | null>
  mobileNavTriggerRef: RefObject<HTMLButtonElement | null>
  mobileNavCloseRef: RefObject<HTMLButtonElement | null>
  menuRef: RefObject<HTMLDivElement | null>
}

export interface WorkspaceContextValue {
  state: WorkspaceState
  actions: WorkspaceActions
  meta: WorkspaceMeta
}

export const CANVAS_FULL_ASSEMBLE_PROMPT =
  'Собери все 9 блоков Lean Canvas по материалам и артефактам проекта, сохранив уже заполненные тезисы.'

export const WorkspaceContext = createContext<WorkspaceContextValue | null>(null)

/** Оборачивает навигацию в сброс несохранённых правок; при bestEffort выход не блокируется сбоем сохранения. */
export function createGuardedNavigation<Args extends unknown[]>(params: {
  action?: (...args: Args) => void
  flush: () => Promise<void>
  isMounted: () => boolean
  isLeaving: () => boolean
  setLeaving: (value: boolean) => void
  onError: (message: string) => void
  bestEffort?: boolean
}): ((...args: Args) => Promise<void>) | undefined {
  const { action, flush, isMounted, isLeaving, setLeaving, onError, bestEffort = false } = params
  if (!action) return undefined
  return async (...args: Args) => {
    if (isLeaving()) return
    setLeaving(true)
    onError('')
    try {
      await flush()
      if (isMounted()) action(...args)
    } catch (error) {
      if (bestEffort) {
        if (isMounted()) action(...args)
        return
      }
      if (isMounted() && !(error instanceof ApiError && error.status === 401)) {
        onError(errorMessage(error, 'Не удалось сохранить изменения перед выходом из проекта.'))
      }
    } finally {
      setLeaving(false)
    }
  }
}

export function useWorkspaceContext(): WorkspaceContextValue {
  const ctx = use(WorkspaceContext)
  if (!ctx) {
    throw new Error('useWorkspaceContext должен использоваться внутри WorkspaceProvider.')
  }
  return ctx
}

export function WorkspaceProvider({
  props,
  initialData,
  children,
}: {
  props: WorkspaceProps
  initialData: WorkspaceInitialData
  children: ReactNode
}) {
  const {
    profile,
    project: initialProject,
    onProjects,
    onLogout,
    onUnauthorized,
    onProfileChange,
    onAccountDeleted,
    onSelectProject,
    onCreateProject,
    onProjectUpdated,
  } = props

  const [project, setProject] = useState(initialProject)
  const projectId = project.id
  const enqueue = useSaveQueue(onUnauthorized)

  const mountedRef = useRef(true)
  const unmountAbortRef = useRef<AbortController | null>(null)
  useEffect(() => {
    mountedRef.current = true
    const controller = new AbortController()
    unmountAbortRef.current = controller
    return () => {
      mountedRef.current = false
      controller.abort()
    }
  }, [])

  const [overview, setOverview] = useState<ProjectOverviewOut>(initialData.overview)
  const overviewReqRef = useRef(0)
  const refreshOverview = useCallback(async () => {
    const reqId = ++overviewReqRef.current
    try {
      const fresh = await projectApi.getOverview(projectId, unmountAbortRef.current?.signal)
      if (mountedRef.current && overviewReqRef.current === reqId) {
        setOverview(fresh)
      }
    } catch {
      // Игнорируем фоновые ошибки обновления обзора (401 обработает client.ts).
    }
  }, [projectId])

  const notifySaved = useCallback(() => {
    void refreshOverview()
  }, [refreshOverview])

  const onProjectBacklogVersion = useCallback((version: number) => {
    setProject(previous => ({ ...previous, backlog_version: version }))
  }, [])

  const [initialWorkspace] = useState(() =>
    restoreWorkspace(
      initialData.workspace,
      initialData.preferences.theory_seen_tools,
      initialData.activeDialog?.module_type ??
        initialData.dialogs.find(d => d.id === initialData.workspace.state.active_dialog_id)?.module_type,
    ),
  )

  const artifacts = useWorkspaceArtifacts({
    projectId,
    initialData,
    enqueue,
    onSaved: notifySaved,
    onUnauthorized,
  })

  const planning = useWorkspacePlanning({
    projectId,
    initialData,
    initialActiveSprintId: initialWorkspace.activeSprintId ?? null,
    currentUserId: profile.id,
    enqueue,
    mountedRef,
    unmountAbortRef,
    onProjectBacklogVersion,
    onSaved: notifySaved,
    onBeforeLeaveProject: flushAllEditors,
    onLeaveProject: onProjects,
    onUnauthorized,
  })

  const layoutState = useWorkspaceLayout({
    initialWorkspace,
    researchTab: artifacts.researchTab,
    sprintsTab: planning.sprintsTab,
  })
  const [trainerStyle, setTrainerStyle] = useState<TrainerStyle>(initialWorkspace.trainerStyle)
  const [fieldMode, setFieldMode] = useState(layoutState.trainerMode)
  const [selectedField, setSelectedField] = useState<string | null>(null)
  const [trainerReviewTargetId, setTrainerReviewTargetId] = useState<string | null>(null)
  const sameMode = fieldMode === layoutState.trainerMode
  const activeField = sameMode ? selectedField : null
  if (!sameMode) {
    setFieldMode(layoutState.trainerMode)
    setSelectedField(null)
    setTrainerReviewTargetId(null)
  }
  const setActiveField = useCallback((mode: TrainerMode, field: string | null) => {
    if (mode === layoutState.trainerMode) setSelectedField(field)
  }, [layoutState.trainerMode])

  const closeHistoryOverlay = useCallback(() => {
    layoutState.setHistoryOpen(false)
  }, [layoutState.setHistoryOpen])
  const [artifactHistoryModule, setArtifactHistoryModule] = useState<ArtifactModule | null>(null)
  const openArtifactHistory = useCallback((module: ArtifactModule) => {
    setArtifactHistoryModule(module)
  }, [])
  const closeArtifactHistory = useCallback(() => {
    setArtifactHistoryModule(null)
  }, [])
  const [focusedMaterialId, setFocusedMaterialId] = useState<string | null>(null)
  const [focusedReviewId, setFocusedReviewId] = useState<string | null>(null)
  const searchAnchorSeqRef = useRef(0)
  const [searchAnchor, setSearchAnchor] = useState<{
    key: number
    elementId?: string
    fieldSelector?: string
  } | null>(null)
  const openMaterial = useCallback(
    (materialId: string, panel?: PanelId) => {
      setFocusedMaterialId(materialId)
      artifacts.setResearchTab('materials')
      layoutState.openTool('research', panel)
    },
    [artifacts.setResearchTab, layoutState.openTool],
  )
  const clearFocusedMaterial = useCallback(() => {
    setFocusedMaterialId(null)
  }, [])
  const clearFocusedReview = useCallback(() => {
    setFocusedReviewId(null)
  }, [])
  const clearSearchAnchor = useCallback(() => {
    setSearchAnchor(null)
  }, [])
  const navigateToSearchTarget = useCallback(
    (target: WorkspaceSearchTarget) => {
      if (target.kind === 'section') {
        if (target.openTheoryDrawer) {
          layoutState.openTheory()
          return
        }
        if (target.researchTab) artifacts.setResearchTab(target.researchTab)
        if (target.sprintsTab) planning.setSprintsTab(target.sprintsTab)
        layoutState.openTool(target.tool)
        return
      }
      if (target.kind === 'artifact') {
        if (target.researchTab) artifacts.setResearchTab(target.researchTab)
        layoutState.openTool(target.tool)
        if (target.fieldKey) {
          setSearchAnchor({
            key: ++searchAnchorSeqRef.current,
            fieldSelector: `[data-search-field="${target.module}:${target.fieldKey}"]`,
          })
        }
        return
      }
      if (target.kind === 'material') {
        setFocusedMaterialId(target.itemId)
        artifacts.setResearchTab('materials')
        layoutState.openTool('research')
        setSearchAnchor({
          key: ++searchAnchorSeqRef.current,
          elementId: `search-item-${target.itemId}`,
        })
        return
      }
      if (target.kind === 'task') {
        if (
          planning.filteredBacklogItems &&
          !planning.filteredBacklogItems.some(item => item.id === target.itemId)
        ) {
          planning.setBacklogFilters(DEFAULT_BACKLOG_FILTERS)
        }
        layoutState.openTool('backlog')
        setSearchAnchor({
          key: ++searchAnchorSeqRef.current,
          elementId: `search-item-${target.itemId}`,
        })
        return
      }
      if (target.kind === 'sprint') {
        planning.setSprintsTab('plan')
        planning.setActiveSprintId(target.sprintId)
        layoutState.openTool('sprints')
        setSearchAnchor({
          key: ++searchAnchorSeqRef.current,
          elementId: `search-item-${target.sprintId}`,
        })
        return
      }
      setFocusedReviewId(target.reviewId)
      planning.setSprintsTab('reviews')
      layoutState.openTool('sprints')
      setSearchAnchor({
        key: ++searchAnchorSeqRef.current,
        elementId: `search-item-${target.reviewId}`,
      })
    },
    [
      artifacts.setResearchTab,
      layoutState.openTheory,
      layoutState.openTool,
      planning.filteredBacklogItems,
      planning.setActiveSprintId,
      planning.setBacklogFilters,
      planning.setSprintsTab,
    ],
  )
  const confirmArtifactReviewed = useCallback(
    async (module: ArtifactModule) => {
      const editorsByModule: Record<ArtifactModule, { confirmCurrent?: () => Promise<void> }> = {
        ikr: artifacts.ikrEditor,
        smarter: artifacts.smarterEditor,
        research_plan: artifacts.researchEditor,
        research_analysis: artifacts.analysisEditor,
        canvas: artifacts.canvasEditor,
        story_map: artifacts.storyMapEditor,
      }
      await editorsByModule[module].confirmCurrent?.()
      await refreshOverview()
    },
    [
      artifacts.analysisEditor,
      artifacts.canvasEditor,
      artifacts.ikrEditor,
      artifacts.researchEditor,
      artifacts.smarterEditor,
      artifacts.storyMapEditor,
      refreshOverview,
    ],
  )

  const trainer = useWorkspaceTrainer({
    projectId,
    initialDraft: initialData.workspace.state.trainer_draft,
    initialDraftMode: initialData.workspace.state.trainer_draft_mode,
    authorName: profile.name,
    initialDialogs: initialData.dialogs,
    initialActiveDialog: initialData.activeDialog,
    initialActiveDialogs: initialWorkspace.activeDialogs,
    scope: layoutState.scope,
    dialogScope: layoutState.dialogScope,
    trainerMode: layoutState.trainerMode,
    trainerStyle,
    activeField,
    targetSprintId: planning.activeSprintId,
    targetReviewId: trainerReviewTargetId,
    enqueue,
    mountedRef,
    unmountAbortRef,
    trainerChatRef: layoutState.trainerChat,
    closeHistoryOverlay,
    flushArtifact: artifacts.flushArtifact,
    reloadArtifact: artifacts.reloadArtifact,
    reloadBacklog: planning.reloadBacklog,
    flushSprints: planning.sprintEditor.flush,
    reloadSprints: planning.reloadSprints,
    flushReviews: planning.flushReviews,
    reloadReviews: planning.reloadReviews,
    onDraftApplied: notifySaved,
  })

  const [materialEditor, setMaterialEditor] = useState<MaterialEditorState>(() => {
    const saved = initialData.workspace.state.material_draft
    return { draft: saved?.draft ?? null, initial: saved?.initial ?? null, saving: false }
  })
  const layoutSync = useWorkspaceSync({
    projectId,
    initialWorkspace: initialData.workspace,
    initialTheorySeenTools: initialData.preferences.theory_seen_tools ?? [],
    layout: layoutState.layout,
    split: layoutState.split,
    collapsed: layoutState.collapsed,
    historyOpen: layoutState.historyOpen,
    dialogScope: layoutState.dialogScope,
    activeDialogs: trainer.activeDialogs,
    persistedDialogIds: trainer.persistedDialogIds,
    activeSprintId: planning.activeSprintId,
    trainerStyle,
    trainerDraft: trainer.draft,
    trainerDraftMode: trainer.draftMode,
    materialDraft: materialEditor.draft ? { draft: materialEditor.draft, initial: materialEditor.initial } : null,
    enqueue,
  })

  const materialEditorRef = useRef(materialEditor)
  materialEditorRef.current = materialEditor
  const [navigationError, setNavigationError] = useState('')
  const workspaceError = navigationError || layoutSync.workspaceError
  const leavingRef = useRef(false)
  const hasPendingAutosaves = () => artifacts.hasUnsavedArtifacts() || planning.sprintEditor.hasUnsaved() ||
    planning.hasUnsavedReviews() || layoutSync.hasUnsaved()
  const hasUnsavedMaterial = () => {
    return materialEditorRef.current.saving
  }
  const hasUnsaved = () => hasPendingAutosaves() || hasUnsavedMaterial()
  const hasUnsavedRef = useRef(hasUnsaved)
  hasUnsavedRef.current = hasUnsaved

  useEffect(() => {
    function confirmUnload(event: BeforeUnloadEvent) {
      if (!hasUnsavedRef.current()) return
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', confirmUnload)
    return () => window.removeEventListener('beforeunload', confirmUnload)
  }, [])

  async function flushPendingAutosaves() {
    do {
      const results = await Promise.allSettled([
        artifacts.flushArtifacts(),
        planning.sprintEditor.flush(),
        planning.flushReviews(),
        layoutSync.flush(),
      ])
      const failed = results.find(result => result.status === 'rejected')
      if (failed) throw failed.reason
    } while (hasPendingAutosaves())
  }

  async function flushAllEditors() {
    if (hasUnsavedMaterial()) throw new Error('Дождитесь сохранения материала перед выходом из проекта.')
    await flushPendingAutosaves()
  }

  const flushForPopstateRef = useRef(flushPendingAutosaves)
  flushForPopstateRef.current = flushPendingAutosaves
  useEffect(() => {
    return registerPopstateFlush(() => flushForPopstateRef.current())
  }, [])

  function guardNavigation<Args extends unknown[]>(
    action?: (...args: Args) => void,
    bestEffort = false,
  ) {
    return createGuardedNavigation({
      action,
      flush: flushAllEditors,
      isMounted: () => mountedRef.current,
      isLeaving: () => leavingRef.current,
      setLeaving: value => {
        leavingRef.current = value
      },
      onError: setNavigationError,
      bestEffort,
    })
  }

  const didMountOverviewRef = useRef(false)
  useEffect(() => {
    if (!didMountOverviewRef.current) {
      didMountOverviewRef.current = true
      return
    }
    if (layoutState.overviewVisible) void refreshOverview()
  }, [layoutState.overviewVisible, refreshOverview])

  const [teamModalOpen, setTeamModalOpenState] = useState(false)
  const teamOpenedFromMobileNavRef = useRef(false)
  const setTeamModalOpen = useCallback((open: boolean) => {
    if (open) {
      teamOpenedFromMobileNavRef.current = layoutState.isCompactViewport && layoutState.mobileNavOpen
      layoutState.setMobileNavOpen(false)
      setTeamModalOpenState(true)
      return
    }
    const restoreMobileTrigger = teamOpenedFromMobileNavRef.current
    teamOpenedFromMobileNavRef.current = false
    setTeamModalOpenState(false)
    if (restoreMobileTrigger) {
      requestAnimationFrame(() => layoutState.mobileNavTriggerRef.current?.focus())
    }
  }, [layoutState.isCompactViewport, layoutState.mobileNavOpen, layoutState.mobileNavTriggerRef, layoutState.setMobileNavOpen])

  const updateProject = useCallback(
    async (next: { title?: string; description?: string }) => {
      await enqueue('project', async () => {
        const updated = await projectApi.updateProject(projectId, next)
        if (!mountedRef.current) return
        setProject(updated)
        onProjectUpdated?.(updated)
        void refreshOverview()
      })
    },
    [enqueue, onProjectUpdated, projectId, refreshOverview],
  )

  const createBacklogItem = useCallback(
    (data: BacklogItemCreate) =>
      planning.mutateBacklog(() => backlogApi.create(projectId, data), (item, previous) => ({
        ...previous,
        items: previous.items.some(row => row.id === item.id) ? previous.items : [...previous.items, item],
      })),
    [planning.mutateBacklog, projectId],
  )

  const updateBacklogItem = useCallback(
    (id: string, data: BacklogItemUpdate) =>
      planning.mutateBacklog(() => backlogApi.update(projectId, id, data), (item, previous) => ({
        ...previous,
        items: previous.items.some(row => row.id === id)
          ? previous.items.map(row => row.id === id && row.version <= item.version ? item : row)
          : [...previous.items, item],
      })),
    [planning.mutateBacklog, projectId],
  )

  const deleteBacklogItem = useCallback(
    (id: string, expectedVersion?: number) => {
      const target =
        planning.backlog.find(item => item.id === id) ??
        planning.filteredBacklogItems?.find(item => item.id === id)
      return planning.mutateBacklog(
        () => backlogApi.remove(projectId, id, expectedVersion ?? target?.version),
        (_, previous) => ({
          ...previous,
          items: previous.items.filter(item => item.id !== id),
        }),
      )
    },
    [planning.backlog, planning.filteredBacklogItems, planning.mutateBacklog, projectId],
  )

  const reorderBacklog = useCallback(
    async (request: BacklogReorderRequest) => {
      await planning.mutateBacklog(
        () => backlogApi.reorder(projectId, request),
        list => list,
        true,
      )
    },
    [planning.mutateBacklog, projectId],
  )

  const assemblingCanvasRef = useRef(false)
  const [assemblingCanvas, setAssemblingCanvas] = useState(false)
  const assembleCanvasWithAi = useCallback(async () => {
    if (assemblingCanvasRef.current || trainer.pendingDialog) return
    assemblingCanvasRef.current = true
    setAssemblingCanvas(true)
    try {
      try {
        await artifacts.flushArtifact('canvas')
      } catch {
        // Ошибку/конфликт сохранения редактор уже отображает в canvasEditor.error / ConflictBar.
        return
      }
      layoutState.dispatch({ type: 'open-trainer-beside', stage: 'canvas' })
      setSelectedField(null)
      try {
        await trainer.send(CANVAS_FULL_ASSEMBLE_PROMPT, undefined, undefined, false, {
          mode: 'canvas',
          activeField: null,
          style: 'autonomous',
          statusNotice: trainerStyle === 'consultant'
            ? 'Для полной сборки Lean Canvas используется режим «Авто» (ваш режим «Консультант» сохранён)…'
            : undefined,
        })
      } catch {
        // Ошибки отправки обрабатывает useWorkspaceTrainer (sendError / chatError).
      }
    } finally {
      assemblingCanvasRef.current = false
      setAssemblingCanvas(false)
    }
  }, [artifacts.flushArtifact, layoutState.dispatch, trainer.pendingDialog, trainer.send, trainerStyle])

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      state: {
        profile,
        project,
        overview,
        workspaceError,
        layout: layoutState.layout,
        visiblePanels: layoutState.visiblePanels,
        renderedPanels: layoutState.renderedPanels,
        isMobile: layoutState.isMobile,
        isCompactViewport: layoutState.isCompactViewport,
        mobileNavOpen: layoutState.mobileNavOpen,
        stacked: layoutState.stacked,
        collapsed: layoutState.collapsed,
        split: layoutState.split,
        menu: layoutState.menu,
        menuPos: layoutState.menuPos,
        historyOpen: layoutState.historyOpen,
        artifactHistoryModule,
        tabLimitNotice: layoutState.tabLimitNotice,
        tabsAtLimit: layoutState.tabsAtLimit,
        draggedTab: layoutState.draggedTab,
        selectedTool: layoutState.selectedTool,
        scope: layoutState.scope,
        trainerMode: layoutState.trainerMode,
        trainerStyle,
        activeField,
        trainerReviewTargetId,
        teamModalOpen,
        members: planning.members,
        materials: artifacts.materials,
        materialEditor,
        focusedMaterialId,
        focusedReviewId,
        searchAnchor,
        researchTab: artifacts.researchTab,
        ikrEditor: artifacts.ikrEditor,
        smarterEditor: artifacts.smarterEditor,
        researchEditor: artifacts.researchEditor,
        analysisEditor: artifacts.analysisEditor,
        canvasEditor: artifacts.canvasEditor,
        storyMapEditor: artifacts.storyMapEditor,
        backlog: planning.backlog,
        backlogCycleTime: planning.backlogCycleTime,
        filteredBacklogItems: planning.filteredBacklogItems,
        backlogFilters: planning.backlogFilters,
        backlogFilterStatus: planning.backlogFilterStatus,
        backlogVersion: planning.backlogVersion,
        backlogError: planning.backlogError,
        sprints: planning.sprints,
        sprintEditor: planning.sprintEditor,
        sprintSaveStatus: planning.sprintEditor.saveStatus,
        activeSprintId: planning.activeSprintId,
        sprintsTab: planning.sprintsTab,
        teamReviews: planning.teamReviews,
        reviewConflictController: planning.reviewConflictController,
        teamReviewsError: planning.teamReviewsError,
        dialogs: trainer.dialogs,
        trainerDialogSummary: trainer.trainerDialogSummary,
        trainerDialog: trainer.trainerDialog,
        draft: trainer.draft,
        draftMode: trainer.draftMode,
        materialIds: trainer.materialIds,
        draftErrors: trainer.draftErrors,
        staleDrafts: trainer.staleDrafts,
        draftOperations: trainer.draftOperations,
        applyingModules: trainer.applyingModules,
        pendingDialog: trainer.pendingDialog,
        assemblingCanvas,
        chatError: trainer.chatError,
        sendError: trainer.sendError,
        canRetrySend: trainer.canRetrySend,
        chatStatusNotice: trainer.chatStatusNotice,
      },
      actions: {
        setActiveField,
        setTrainerReviewTargetId,
        setTrainerStyle,
        assembleCanvasWithAi,
        onProjects: guardNavigation(onProjects),
        onLogout: guardNavigation(onLogout, true),
        onProfileChange,
        onAccountDeleted,
        onSelectProject: guardNavigation(onSelectProject),
        onCreateProject: guardNavigation(onCreateProject),
        dispatchLayout: layoutState.dispatch,
        setCollapsed: layoutState.setCollapsed,
        setMobileNavOpen: layoutState.setMobileNavOpen,
        closeMobileNav: layoutState.closeMobileNav,
        setSplit: layoutState.setSplit,
        clampSplit: layoutState.clampSplit,
        setMenu: layoutState.setMenu,
        setHistoryOpen: layoutState.setHistoryOpen,
        openArtifactHistory,
        closeArtifactHistory,
        setDraggedTab: layoutState.setDraggedTab,
        openTool: layoutState.openTool,
        openTheory: layoutState.openTheory,
        toggleMenu: layoutState.toggleMenu,
        closeHistory: layoutState.closeHistory,
        resizePanels: layoutState.resizePanels,
        finishResize: layoutState.finishResize,
        allowDrop: layoutState.allowDrop,
        dropTab: layoutState.dropTab,
        setTeamModalOpen,
        updateProject,
        restoreArtifactVersion: async (module, version, expected) => {
          await artifacts.flushArtifact(module)
          await apiRequest(`/projects/${encodeURIComponent(projectId)}/artifacts/${module}/versions/${version}/restore`, {
            method: 'POST', body: { expected_version: expected },
          })
          await artifacts.reloadArtifact(module)
          void refreshOverview()
        },
        setResearchTab: artifacts.setResearchTab,
        openMaterial,
        clearFocusedMaterial,
        clearFocusedReview,
        navigateToSearchTarget,
        clearSearchAnchor,
        confirmArtifactReviewed,
        setMaterialEditor,
        saveMaterial: artifacts.saveMaterial,
        setBacklogFilters: planning.setBacklogFilters,
        createBacklogItem,
        updateBacklogItem,
        deleteBacklogItem,
        reorderBacklog,
        loadAgentBrief: planning.loadAgentBrief,
        setActiveSprintId: planning.setActiveSprintId,
        setSprintsTab: planning.setSprintsTab,
        createSprint: planning.createSprint,
        startSprint: planning.startSprint,
        completeSprint: planning.completeSprint,
        addSprintItem: planning.addSprintItem,
        removeSprintItem: planning.removeSprintItem,
        saveTeamReview: planning.saveTeamReview,
        addMember: planning.addMember,
        removeMember: planning.removeMember,
        selectDialog: trainer.selectDialog,
        setDraft: trainer.setDraft,
        setMaterialIds: trainer.setMaterialIds,
        send: trainer.send,
        retryLastSend: trainer.retryLastSend,
        applyDraft: trainer.applyDraft,
        dismissDraft: trainer.dismissDraft,
        rebuildDraft: trainer.rebuildDraft,
      },
      meta: {
        tabTransferType: layoutState.tabTransferType,
        tabLabel: layoutState.tabLabel,
        panelArea: layoutState.panelArea,
        slotRefs: layoutState.slotRefs,
        trainerChat: layoutState.trainerChat,
        historyHandle: layoutState.historyHandle,
        historyClose: layoutState.historyClose,
        mobileNavTriggerRef: layoutState.mobileNavTriggerRef,
        mobileNavCloseRef: layoutState.mobileNavCloseRef,
        menuRef: layoutState.menuRef,
      },
    }),
    [
      activeField,
      assembleCanvasWithAi,
      assemblingCanvas,
      setActiveField,
      trainerReviewTargetId,
      trainerStyle,
      artifacts.analysisEditor,
      artifactHistoryModule,
      artifacts.canvasEditor,
      closeArtifactHistory,
      artifacts.flushArtifact,
      artifacts.ikrEditor,
      artifacts.materials,
      focusedMaterialId,
      focusedReviewId,
      searchAnchor,
      materialEditor,
      openMaterial,
      clearFocusedMaterial,
      clearFocusedReview,
      navigateToSearchTarget,
      clearSearchAnchor,
      confirmArtifactReviewed,
      artifacts.researchEditor,
      artifacts.researchTab,
      artifacts.reloadArtifact,
      artifacts.saveMaterial,
      artifacts.setResearchTab,
      artifacts.smarterEditor,
      artifacts.storyMapEditor,
      createBacklogItem,
      deleteBacklogItem,
      layoutState,
      onAccountDeleted,
      onCreateProject,
      onLogout,
      onProfileChange,
      onProjects,
      onSelectProject,
      openArtifactHistory,
      overview,
      planning,
      profile,
      project,
      projectId,
      refreshOverview,
      reorderBacklog,
      setTeamModalOpen,
      teamModalOpen,
      trainer,
      updateBacklogItem,
      updateProject,
      workspaceError,
    ],
  )

  return <WorkspaceContext value={value}>{children}</WorkspaceContext>
}
