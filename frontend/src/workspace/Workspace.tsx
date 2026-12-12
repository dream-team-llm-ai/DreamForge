import { useEffect, useReducer, useRef, useState, type DragEvent, type PointerEvent } from 'react'
import type { Profile } from '../api/mockAccount'
import { projectApi, requireProjectAccess, type Project } from '../api/mockProject'
import { trainerApi, type Dialog, type Message } from '../api/mockTrainer'
import { AppHeader, SkipLink } from '../ui'
import { Icon, IconButton } from './Icon'
import { isTheoryTab, stageIds, tabCount, tabLimit, theorySection, theoryTab, updateLayout,
  type PanelId, type StageId, type ToolId } from './panels'
import { groups, pickerToolIds, toolIds, tools } from './tools'
import { Trainer, type PromptId } from './Trainer'
import { ProjectOverview } from './ProjectOverview'
import { Ikr } from './Ikr'
import { ikrApi, ikrDocument, ikrView, type Ikr as IkrValue } from '../api/mockIkr'
import { smarterApi, type SmarterDraft } from '../api/mockSmarter'
import { Smarter } from './Smarter'
import { Research, type ResearchSubtab } from './Research'
import { researchApi, researchDocument, researchView, type ResearchPlan } from '../api/mockResearch'
import { materialsApi, researchAnalysisApi } from '../api/mockResearchMaterials'
import { Theory } from './Theory'
import { Canvas } from './Canvas'
import { canvasApi } from '../api/mockCanvas'
import { StoryMap } from './StoryMap'
import { storyMapApi } from '../api/mockStoryMap'
import { Backlog } from './Backlog'
import { backlogApi } from '../api/mockBacklog'
import { MAX_PROJECT_MEMBERS, membersApi } from '../api/mockMembers'
import { Sprints, type SprintsSubtab } from './Sprints'
import { computeSprintCapacity, createSprintDraft, sprintsApi } from '../api/mockSprints'
import { teamReviewsApi } from '../api/mockTeamReviews'
import { TeamMembersModal } from './TeamMembersModal'
import { ProjectSwitcher } from './ProjectSwitcher'
import { readArtifactMeta } from '../api/mockArtifact'
import { computeProjectOverview } from '../api/mockOverview'
import type {
  AuthTokenResponse,
  BacklogDraftPatch,
  BacklogItemOut,
  BacklogListResponse,
  CanvasData,
  ArtifactDataMap,
  ArtifactModule,
  ArtifactOut,
  ArtifactPutRequest,
  MaterialCreate,
  MaterialUpdate,
  SendMessageRequest,
  DraftOut,
  MaterialOut,
  ProjectMemberOut,
  ProjectOut,
  ResearchAnalysisData,
  SprintDetailOut,
  SprintDraftPatch,
  StoryMapData,
  TeamAvailability,
  TeamReviewDraftPatch,
  TeamReviewOut,
  TrainerMode,
} from '../api/types'
import { readWorkspace, saveWorkspace, workspaceDocument, type DialogSelection } from './workspaceStorage'
import { checkVersion, errorMessage, MockApiError, restoreProjectTargets, snapshotProjectTargets, type TargetResource } from '../api/mockStorage'
import { normalizeArtifact, normalizeCanvas, normalizeIkr, normalizeResearchAnalysis, normalizeResearchPlan, normalizeSmarter, normalizeStoryMap, record } from '../api/normalizers'
import { useSaveQueue, useVersionedEditor } from './useSaveQueue'
import './workspace.css'

const tabTransferType = 'application/x-dreamforge-tab'
const stackedPanels = '(max-width: 760px)'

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

function useArtifact<M extends ArtifactModule, View>(
  projectId: string,
  userId: string,
  api: { read(id: string): ArtifactOut<M>; save(id: string, request: ArtifactPutRequest<M>): Promise<ArtifactOut<M>> },
  toView: (data: ArtifactDataMap[M], previous?: View) => View,
  toDocument: (value: View) => ArtifactDataMap[M],
  onUnauthorized?: () => void,
) {
  type Snapshot = { artifact: ReturnType<typeof normalizeArtifact<M>>; view: View }
  return useVersionedEditor<View, Snapshot>(
    () => {
      const artifact = normalizeArtifact(api.read(projectId))
      return { artifact, view: toView(artifact.data) }
    },
    saved => saved.view,
    async (confirmed, next) => {
      requireProjectAccess(userId, projectId)
      const data = toDocument(next)
      if (JSON.stringify(data) === JSON.stringify(confirmed.artifact.data)) {
        return { artifact: confirmed.artifact, view: toView(confirmed.artifact.data as ArtifactDataMap[M], next) }
      }
      checkVersion(confirmed.artifact.version, api.read(projectId).version, 'ARTIFACT_VERSION_CONFLICT')
      const artifact = await api.save(projectId, { expected_version: confirmed.artifact.version, data })
      return { artifact: artifact as ReturnType<typeof normalizeArtifact<M>>, view: toView(artifact.data as ArtifactDataMap[M], next) }
    },
    onUnauthorized,
  )
}

function conflictActions(editor: {
  conflict: boolean
  overwriteConflict: () => Promise<void>
  reloadFromLatest: () => void
}, label?: string) {
  if (!editor.conflict) return null
  return (
    <div className="workspace-conflict-bar" role="status">
      <span>
        {label ? `${label}: ` : ''}Обнаружен конфликт версий. Вы можете сохранить свои изменения поверх новой версии или загрузить данные с сервера.
      </span>
      <div className="workspace-conflict-actions">
        <button type="button" className="text-button" onClick={() => { void editor.overwriteConflict().catch(() => undefined) }}>
          Сохранить мои поверх
        </button>
        <button type="button" className="text-button" onClick={editor.reloadFromLatest}>
          Загрузить с сервера
        </button>
      </div>
    </div>
  )
}

function sprintEditableFingerprint(sprint: SprintDetailOut): string {
  return JSON.stringify({
    title: sprint.title,
    status: sprint.status,
    goal: sprint.goal,
    start_date: sprint.start_date,
    end_date: sprint.end_date,
    team_availability: sprint.team_availability,
    capacity_unit: sprint.capacity_unit,
    capacity_limit: sprint.capacity_limit,
    implementation_plan: sprint.implementation_plan,
    definition_of_done: sprint.definition_of_done,
    item_ids: sprint.items.map(item => item.id),
  })
}

function mergeSprintConflict(
  latestSprints: SprintDetailOut[],
  localSprints: SprintDetailOut[],
  prevConfirmed: SprintDetailOut[],
): SprintDetailOut[] {
  const prevById = new Map(prevConfirmed.map(sprint => [sprint.id, sprint]))
  const localById = new Map(localSprints.map(sprint => [sprint.id, sprint]))
  const latestById = new Map(latestSprints.map(sprint => [sprint.id, sprint]))
  const merged = latestSprints.map(latest => {
    const local = localById.get(latest.id)
    const prev = prevById.get(latest.id)
    if (!local || !prev || sprintEditableFingerprint(local) === sprintEditableFingerprint(prev)) return latest
    return { ...local, version: latest.version }
  })
  for (const local of localSprints) {
    if (!prevById.has(local.id) && !latestById.has(local.id)) merged.push(local)
  }
  return merged
}

export function Workspace({
  profile,
  project: initialProject,
  onProjects,
  onLogout,
  onUnauthorized,
  onProfileChange,
  onAccountDeleted,
  onSelectProject,
  onCreateProject,
}: {
  profile: Profile
  project: Project
  onProjects?: () => void
  onLogout?: () => void
  onUnauthorized?: () => void
  onProfileChange?: (next: AuthTokenResponse) => void
  onAccountDeleted?: () => void
  onSelectProject?: (project: ProjectOut) => void
  onCreateProject?: () => void
}) {
  const [project, setProject] = useState(initialProject)
  const projectId = project.id
  const scopeKey = profile.id + ':' + projectId
  const handleUnauthorized = onUnauthorized ?? onLogout
  const enqueue = useSaveQueue(handleUnauthorized)
  const ikrEditor = useArtifact(projectId, profile.id, ikrApi, (data, previous?: IkrValue) => {
    const next = ikrView(data)
    if (previous) next.funnel = next.funnel.map((row, index) => ({ ...row, id: previous.funnel[index]?.id ?? row.id }))
    return next
  }, ikrDocument, handleUnauthorized)
  const smarterEditor = useArtifact(projectId, profile.id, smarterApi, (criteria, previous?: SmarterDraft): SmarterDraft =>
    ({ criteria, expanded: previous ? previous.expanded : 'measurable' }), view => view.criteria, handleUnauthorized)
  const researchEditor = useArtifact(projectId, profile.id, researchApi, (data, previous?: ResearchPlan) => {
    const next = researchView(data)
    if (!previous) return next
    return {
      ...next, expanded: previous.expanded,
      goals: next.goals.map((row, i) => ({ ...row, id: previous.goals[i]?.id ?? row.id })),
      questions: next.questions.map((row, i) => ({ ...row, id: previous.questions[i]?.id ?? row.id })),
      hypotheses: next.hypotheses.map((row, i) => ({ ...row, id: previous.hypotheses[i]?.id ?? row.id })),
      tasks: next.tasks.map((row, i) => ({ ...row, id: previous.tasks[i]?.id ?? row.id })),
    }
  }, researchDocument, handleUnauthorized)
  const analysisEditor = useArtifact(projectId, profile.id, researchAnalysisApi, (data): ResearchAnalysisData => data, data => data, handleUnauthorized)
  const canvasEditor = useArtifact(projectId, profile.id, canvasApi, (data): CanvasData => data, data => data, handleUnauthorized)
  const storyMapEditor = useArtifact(projectId, profile.id, storyMapApi, (data): StoryMapData => data, data => data, handleUnauthorized)
  const [materials, setMaterials] = useState<MaterialOut[]>(() => materialsApi.read(projectId))
  const [researchTab, setResearchTab] = useState<ResearchSubtab>('plan')
  const [backlogState, setBacklogState] = useState(() => backlogApi.read(projectId))
  const backlog = backlogState.items
  const backlogConfirmed = useRef(backlogState)
  const [backlogError, setBacklogError] = useState('')
  const [members, setMembers] = useState<ProjectMemberOut[]>(() => membersApi.read(projectId))
  const [teamModalOpen, setTeamModalOpen] = useState(false)
  const [initialWorkspace] = useState(() => readWorkspace(scopeKey))
  const workspaceRevision = useRef(initialWorkspace.revision)
  const lastWorkspace = useRef('')
  const [workspaceError, setWorkspaceError] = useState('')
  const sprintEditor = useVersionedEditor(
    () => sprintsApi.read(projectId), saved => saved,
    async (confirmed, next: SprintDetailOut[]) => {
      requireProjectAccess(profile.id, projectId)
      return await sprintsApi.save(projectId, confirmed.map(row => ({ id: row.id, expected_version: row.version })), next)
    },
    handleUnauthorized,
    mergeSprintConflict,
  )
  const sprints = sprintEditor.value.map(sprint => {
    const items = sprint.items.flatMap(row => {
      const item = backlog.find(candidate => candidate.id === row.id)
      return item ? [item] : []
    })
    return { ...sprint, items, capacity_summary: computeSprintCapacity({ ...sprint, items }) }
  })
  const [teamReviews, setTeamReviews] = useState<TeamReviewOut[]>(() => teamReviewsApi.read(projectId))
  const [reviewEdits, setReviewEdits] = useState<Record<string, TeamReviewOut>>({})
  const reviewsConfirmed = useRef(teamReviews)
  const [reviewConflict, setReviewConflict] = useState<{ id: string; pending: TeamReviewOut } | null>(null)
  const [teamReviewsError, setTeamReviewsError] = useState('')
  const [sprintsTab, setSprintsTab] = useState<SprintsSubtab>('plan')
  const [activeSprintId, setActiveSprintId] = useState<string | null>(() => {
    const savedId = initialWorkspace.activeSprintId
    return savedId && sprints.some(sprint => sprint.id === savedId) ? savedId : sprints[0]?.id ?? null
  })
  const [layout, dispatch] = useReducer(updateLayout, initialWorkspace.layout)
  const [stacked, setStacked] = useState(() => matchMedia(stackedPanels).matches)
  const [collapsed, setCollapsed] = useState(() => initialWorkspace.collapsed ?? matchMedia(stackedPanels).matches)
  const projectExpanded = true
  const [split, setSplit] = useState(initialWorkspace.split)
  const [menu, setMenu] = useState<PanelId | null>(null)
  const [menuPos, setMenuPos] = useState({ left: 8, originX: 18 })
  const [historyOpen, setHistoryOpen] = useState(initialWorkspace.historyOpen)
  const [tabLimitNotice, setTabLimitNotice] = useState(false)
  const [draggedTab, setDraggedTab] = useState<ToolId | null>(null)
  const [dialogs, setDialogs] = useState(() => trainerApi.readDialogs(projectId))
  const dialogsRef = useRef(dialogs)
  const [initialDialogRevision] = useState(() => trainerApi.revision(projectId))
  const dialogRevision = useRef(initialDialogRevision)
  const [activeDialogs, setActiveDialogs] = useState<DialogSelection>(initialWorkspace.activeDialogs)
  const [draft, setDraft] = useState('')
  const [materialIds, setMaterialIds] = useState<string[]>([])
  const [draftErrors, setDraftErrors] = useState<Record<string, string>>({})
  const [applyingDrafts, setApplyingDrafts] = useState<ReadonlySet<string>>(new Set())
  const [applyingModules, setApplyingModules] = useState<ReadonlySet<string>>(new Set())
  const draftLocks = useRef(new Set<string>())
  const moduleLocks = useRef(new Set<string>())
  const sendLock = useRef(false)
  const [pendingDialog, setPendingDialog] = useState<string>()
  const [chatError, setChatError] = useState('')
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
  const scope = layout.panels.length === 1 && trainerPanel ? layout.trainerStage : stageIds.find(stage => stage === context)
  const trainerMode = scopeToTrainerMode(scope, researchTab, sprintsTab)
  const dialogScope = scope ?? 'general'
  const historyDialogs = dialogs
  const savedSelection = activeDialogs[dialogScope]
  const trainerDialog = savedSelection === null ? undefined
    : historyDialogs.find(dialog => dialog.id === savedSelection) ?? historyDialogs.find(dialog => dialog.scope === scope)
  const selectedTool = layout.panels.find(panel => panel.id === layout.focused)?.active
  const tabsAtLimit = tabCount(layout) >= tabLimit

  const prevProfileNameRef = useRef(profile.name)
  useEffect(() => {
    if (prevProfileNameRef.current === profile.name) return
    prevProfileNameRef.current = profile.name
    setMembers(membersApi.read(projectId))
  }, [profile.name, projectId])

  const overview = visiblePanels.some(panel => panel.active === 'overview')
    ? computeProjectOverview({
        project_id: project.id,
        title: project.title,
        onboarding_completed: project.onboarding_completed,
        onboarding: project.onboarding,
        snapshots: [
          readArtifactMeta(projectId, 'ikr'),
          readArtifactMeta(projectId, 'research_plan'),
          readArtifactMeta(projectId, 'research_analysis'),
          readArtifactMeta(projectId, 'smarter'),
          readArtifactMeta(projectId, 'canvas'),
          readArtifactMeta(projectId, 'story_map'),
        ],
        backlog_items: backlog,
        sprints,
      })
    : null

  const enqueueRef = useRef(enqueue)
  enqueueRef.current = enqueue
  useEffect(() => {
    const snapshot = { layout, split, collapsed, projectExpanded, historyOpen, activeDialogs, activeSprintId }
    const activeDialog = activeDialogs[dialogScope] ?? null
    const fingerprint = JSON.stringify([snapshot, activeDialog])
    if (lastWorkspace.current === fingerprint) return
    const initial = lastWorkspace.current === ''
    lastWorkspace.current = fingerprint
    if (initial) return
    void enqueueRef.current('workspace', async () => {
      const payload = {
        expected_revision: workspaceRevision.current,
        state: workspaceDocument(snapshot, activeDialog),
      }
      const view = { projectExpanded, historyOpen, activeDialogs, activeSprintId, trainerStage: layout.trainerStage }
      try {
        requireProjectAccess(profile.id, projectId)
        const saved = await saveWorkspace(profile.id, projectId, payload, view)
        workspaceRevision.current = saved.revision
        setWorkspaceError('')
      } catch (error) {
        if (error instanceof MockApiError && error.code === 'WORKSPACE_VERSION_CONFLICT') {
          try {
            const freshRevision = readWorkspace(scopeKey).revision
            const retried = await saveWorkspace(profile.id, projectId, { ...payload, expected_revision: freshRevision }, view)
            workspaceRevision.current = retried.revision
            setWorkspaceError('')
            return
          } catch (retryError) {
            if (retryError instanceof MockApiError && retryError.status === 401) throw retryError
            setWorkspaceError(errorMessage(retryError, 'Не удалось сохранить раскладку рабочего пространства.'))
            return
          }
        }
        if (error instanceof MockApiError && error.status === 401) throw error
        setWorkspaceError(errorMessage(error, 'Не удалось сохранить раскладку рабочего пространства.'))
      }
    }).catch(() => undefined)
  }, [profile.id, projectId, scopeKey, layout, split, collapsed, projectExpanded, historyOpen, activeDialogs, activeSprintId, dialogScope])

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

  async function saveMaterial(id: string | null, payload: MaterialCreate & MaterialUpdate) {
    if (id && Object.keys(payload).length === 0) return
    await enqueue('materials', async () => {
      requireProjectAccess(profile.id, projectId)
      const saved = id ? await materialsApi.updateMaterial(projectId, id, payload)
        : await materialsApi.createMaterial(projectId, profile.id, payload)
      setMaterials(current => id ? current.map(item => item.id === id ? saved : item) : [...current, saved])
    })
  }

  async function addMember(email: string) {
    await enqueue('members', async () => {
      const member = await membersApi.addMember(projectId, profile.id, { email })
      setMembers(current => [...current, member])
    })
  }

  async function removeMember(id: string) {
    await enqueue('members', async () => {
      await membersApi.removeMember(projectId, profile.id, id)
      setMembers(current => current.filter(member => member.user_id !== id))
      if (id === profile.id) onProjects?.()
    })
  }

  async function saveTeamReview(next: TeamReviewOut, optimistic = false, refreshConfirmed = false) {
    if (optimistic) setReviewEdits(current => ({ ...current, [next.id]: next }))
    try {
      return await enqueue('review:' + next.id, async () => {
        requireProjectAccess(profile.id, projectId)
        const baseList = refreshConfirmed ? teamReviewsApi.read(projectId) : reviewsConfirmed.current
        const existing = baseList.find(review => review.id === next.id)
        const payload = { kind: next.kind, sprint_id: next.sprint_id, review_date: next.review_date,
          summary: next.summary, items: next.items }
        const saved = existing
          ? await teamReviewsApi.update(projectId, next.id, { ...payload, expected_version: existing.version })
          : await teamReviewsApi.create(projectId, profile.id, payload)
        reviewsConfirmed.current = existing
          ? baseList.map(review => review.id === saved.id ? saved : review)
          : [saved, ...baseList]
        setTeamReviews(reviewsConfirmed.current)
        setReviewEdits(current => {
          if (current[next.id] !== next) return current
          const cleaned = { ...current }
          delete cleaned[next.id]
          return cleaned
        })
        setReviewConflict(prev => prev?.id === next.id ? null : prev)
        setTeamReviewsError('')
        return saved
      })
    } catch (error) {
      if (error instanceof MockApiError && error.code === 'REVIEW_VERSION_CONFLICT') {
        setReviewConflict({ id: next.id, pending: next })
      }
      setTeamReviewsError(errorMessage(error, 'Не удалось сохранить встречу.'))
      throw error
    }
  }

  const reviewConflictController = {
    conflict: reviewConflict !== null,
    reloadFromLatest: () => {
      const fresh = teamReviewsApi.read(projectId)
      reviewsConfirmed.current = fresh
      setTeamReviews(fresh)
      setReviewEdits({})
      setReviewConflict(null)
      setTeamReviewsError('')
    },
    overwriteConflict: async () => {
      const pending = reviewConflict?.pending
      if (!pending) return
      setReviewConflict(null)
      await saveTeamReview(pending, true, true)
    },
  }

  function updateBacklog(saved: BacklogListResponse) {
    backlogConfirmed.current = saved
    setBacklogState(saved)
    setProject(previous => ({ ...previous, backlog_version: saved.backlog_version }))
    setBacklogError('')
  }

  async function mutateBacklog<T>(mutation: () => Promise<T>): Promise<T> {
    try {
      return await enqueue('backlog', async () => {
        requireProjectAccess(profile.id, projectId)
        const result = await mutation()
        updateBacklog(backlogApi.read(projectId))
        return result
      })
    } catch (error) {
      if (error instanceof MockApiError && error.code === 'BACKLOG_VERSION_CONFLICT') {
        updateBacklog(backlogApi.read(projectId))
      }
      setBacklogError(errorMessage(error, 'Не удалось сохранить бэклог.'))
      throw error
    }
  }

  async function syncDialogs(
    action: (current: Dialog[]) => Promise<{ revision: number; dialogs: Dialog[] }>,
  ) {
    await enqueue('dialogs', async () => {
      requireProjectAccess(profile.id, projectId)
      const saved = await action(dialogsRef.current)
      dialogRevision.current = saved.revision
      dialogsRef.current = saved.dialogs
      setDialogs(saved.dialogs)
    })
  }

  async function saveDialogs(update: (current: Dialog[]) => Promise<Dialog[]> | Dialog[]) {
    try {
      await syncDialogs(async current => {
        checkVersion(dialogRevision.current, trainerApi.revision(projectId), 'WORKSPACE_VERSION_CONFLICT')
        const next = await update(current)
        return trainerApi.saveDialogs(projectId, dialogRevision.current, next)
      })
    } catch (error) {
      if (error instanceof MockApiError && error.code === 'WORKSPACE_VERSION_CONFLICT') {
        dialogRevision.current = trainerApi.revision(projectId)
        dialogsRef.current = trainerApi.readDialogs(projectId)
        setDialogs(dialogsRef.current)
      }
      throw error
    }
  }

  function checkDraftVersion(draftItem: DraftOut, key: string, version: number) {
    const rawExpected = key === draftItem.artifact_type && draftItem.target_kind === 'artifact'
      ? draftItem.base_revisions.artifact ?? draftItem.base_revisions[key]
      : draftItem.base_revisions[key]
    const expected = rawExpected === undefined || rawExpected === null ? 0 : Number(rawExpected)
    if (Number.isFinite(expected) && expected !== version) {
      throw new MockApiError(409, 'DRAFT_STALE', 'Черновик устарел. Запросите новый вариант у тренера.')
    }
  }

  async function applyArtifactDraft(draftItem: DraftOut) {
    const patch = draftItem.patch
    switch (draftItem.artifact_type) {
      case 'ikr':
        await ikrEditor.save(({ artifact }) => {
          checkDraftVersion(draftItem, 'ikr', artifact.version)
          return ikrView(normalizeIkr({ ...artifact.data, ...patch }))
        }, false, false, true)
        break
      case 'smarter':
        await smarterEditor.save(({ artifact, view }) => {
          checkDraftVersion(draftItem, 'smarter', artifact.version)
          return { ...view, criteria: normalizeSmarter({ ...artifact.data, ...patch }) }
        }, false, false, true)
        break
      case 'research_plan':
        await researchEditor.save(({ artifact }) => {
          checkDraftVersion(draftItem, 'research_plan', artifact.version)
          return researchView(normalizeResearchPlan({ ...artifact.data, ...patch }))
        }, false, false, true)
        break
      case 'research_analysis':
        await analysisEditor.save(({ artifact }) => {
          checkDraftVersion(draftItem, 'research_analysis', artifact.version)
          return normalizeResearchAnalysis({ ...artifact.data, ...patch })
        }, false, false, true)
        setResearchTab('analysis')
        break
      case 'canvas':
        await canvasEditor.save(({ artifact }) => {
          checkDraftVersion(draftItem, 'canvas', artifact.version)
          return normalizeCanvas({ ...artifact.data, ...patch })
        }, false, false, true)
        break
      case 'story_map':
        await storyMapEditor.save(({ artifact }) => {
          checkDraftVersion(draftItem, 'story_map', artifact.version)
          return normalizeStoryMap({ ...artifact.data, ...patch })
        }, false, false, true)
        break
      default:
        throw new MockApiError(422, 'VALIDATION_ERROR', 'Этот черновик нельзя применить к артефакту.')
    }
  }

  async function applyBacklogDraft(draftItem: DraftOut) {
    const patch = draftItem.patch as unknown as BacklogDraftPatch
    if (!Array.isArray(patch.items) || !patch.items.length) {
      throw new MockApiError(422, 'VALIDATION_ERROR', 'В черновике нет задач.')
    }
    const memberIds = new Set(membersApi.read(projectId).map(member => member.user_id))
    for (const entry of patch.items) {
      if (entry.assignee_user_id && !memberIds.has(entry.assignee_user_id)) {
        throw new MockApiError(422, 'VALIDATION_ERROR', 'Назначенный исполнитель не входит в команду проекта.')
      }
    }
    const baseItemsRaw = draftItem.base_revisions.items
    const baseItemsMap = baseItemsRaw && typeof baseItemsRaw === 'object' && !Array.isArray(baseItemsRaw)
      ? baseItemsRaw
      : undefined
    await mutateBacklog(async () => {
      const base = backlogConfirmed.current.backlog_version
      checkDraftVersion(draftItem, 'backlog_version', base)
      const items = [...backlogConfirmed.current.items]
      const newCount = patch.items.filter(entry => !entry.id).length
      if (newCount > 0 && items.length + newCount > 200) {
        throw new MockApiError(409, 'QUOTA_EXCEEDED', 'Превышен лимит количества задач в бэклоге проекта.')
      }
      for (const entry of patch.items) {
        const index = entry.id ? items.findIndex(item => item.id === entry.id) : -1
        const existing = items[index]
        if (entry.id) {
          if (!existing) {
            throw new MockApiError(409, 'DRAFT_STALE', 'Задача из черновика бэклога была удалена.')
          }
          for (const expectedVer of [baseItemsMap?.[entry.id], patch.base_item_versions?.[entry.id]]) {
            if (typeof expectedVer === 'number' && expectedVer !== existing.version) {
              throw new MockApiError(409, 'DRAFT_STALE', 'Задача из черновика изменилась или больше недоступна.')
            }
          }
        }
        const updated: BacklogItemOut = {
          id: existing?.id ?? crypto.randomUUID(), project_id: projectId, title: entry.title,
          item_type: entry.item_type ?? existing?.item_type ?? 'story',
          priority: entry.priority ?? existing?.priority ?? 'medium', status: entry.status ?? existing?.status ?? 'todo',
          epic: entry.epic ?? existing?.epic ?? '', executor: entry.executor ?? existing?.executor ?? 'human',
          executor_reason: entry.executor_reason ?? existing?.executor_reason ?? '',
          assignee_user_id: entry.assignee_user_id ?? existing?.assignee_user_id ?? null,
          estimate_hours: entry.estimate_hours === undefined ? existing?.estimate_hours ?? null : entry.estimate_hours,
          story_points: entry.story_points === undefined ? existing?.story_points ?? null : entry.story_points,
          acceptance_criteria: entry.acceptance_criteria ?? existing?.acceptance_criteria ?? [],
          position: existing?.position ?? items.length, version: existing?.version ?? 0,
          created_at: existing?.created_at ?? '', updated_at: existing?.updated_at ?? '',
        }
        if (existing) items[index] = updated
        else items.push(updated)
      }
      await backlogApi.save(projectId, { backlog_version: base, items })
    })
  }

  async function createSprint() {
    let sprintId: string | null = null
    await sprintEditor.save(current => {
      const number = Math.max(0, ...current.map(sprint => sprint.number)) + 1
      const sprint = createSprintDraft(number, members, projectId)
      sprintId = sprint.id
      return [...current, sprint]
    }, false)
    setActiveSprintId(sprintId)
  }

  async function applySprintDraft(draftItem: DraftOut) {
    const patch = draftItem.patch as unknown as SprintDraftPatch
    const memberIds = new Set(membersApi.read(projectId).map(member => member.user_id))
    for (const avail of patch.team_availability?.members ?? []) {
      if (!memberIds.has(avail.user_id)) {
        throw new MockApiError(422, 'VALIDATION_ERROR', 'Участник доступности спринта не входит в команду проекта.')
      }
    }
    for (const step of patch.implementation_plan ?? []) {
      if (step.assignee_user_id && !memberIds.has(step.assignee_user_id)) {
        throw new MockApiError(422, 'VALIDATION_ERROR', 'Ответственный в плане спринта не входит в команду проекта.')
      }
    }
    let selectedId = ''
    await sprintEditor.save(current => {
      const target = current.find(sprint => sprint.id === draftItem.target_id)
      if (!target && (draftItem.target_id || Number(draftItem.base_revisions.sprint ?? 0) > 0)) {
        throw new MockApiError(409, 'DRAFT_STALE', 'Спринт из черновика не найден. Запросите новый черновик.')
      }
      if (target && target.status === 'completed') {
        throw new MockApiError(409, 'SPRINT_INVALID_STATE', 'Завершённый спринт нельзя изменять через черновик.')
      }
      if (!target) {
        if (current.some(sprint => sprint.status === 'draft' || sprint.status === 'active')) {
          throw new MockApiError(409, 'DRAFT_STALE', 'В проекте уже появился новый или активный спринт после создания черновика.')
        }
        if (current.length >= 50) {
          throw new MockApiError(409, 'QUOTA_EXCEEDED', 'Превышен лимит количества спринтов в одном проекте.')
        }
      }
      checkDraftVersion(draftItem, 'sprint', target?.version ?? 0)
      const currentBacklog = backlogApi.read(projectId)
      checkDraftVersion(draftItem, 'backlog_version', currentBacklog.backlog_version)
      const base = target ?? createSprintDraft(Math.max(0, ...current.map(sprint => sprint.number)) + 1, members, projectId)
      const items = Array.isArray(patch.backlog_item_ids)
        ? patch.backlog_item_ids.map(id => {
          const item = currentBacklog.items.find(candidate => candidate.id === id)
          if (!item) throw new MockApiError(409, 'DRAFT_STALE', 'Задача спринта больше недоступна.')
          return item
        }) : base.items
      const patchAvail = patch.team_availability
      const team_availability: TeamAvailability = target
        ? patchAvail ? {
            members: patchAvail.members?.length ? patchAvail.members : target.team_availability.members,
            reserve_hours: patchAvail.reserve_hours > 0 ? patchAvail.reserve_hours : target.team_availability.reserve_hours,
            notes: patchAvail.notes ? patchAvail.notes : target.team_availability.notes,
          } : target.team_availability
        : patchAvail ?? { members: [], reserve_hours: 0, notes: '' }
      const capacity_unit = patch.capacity_unit ?? base.capacity_unit
      let effectiveLimit = patch.capacity_limit ?? null
      if (
        target &&
        capacity_unit === 'hours' &&
        effectiveLimit === null &&
        team_availability.members.length === 0 &&
        target.capacity_unit === 'hours' &&
        target.capacity_limit > 0
      ) {
        effectiveLimit = Number(target.capacity_limit.toFixed(2))
      }
      const next = {
        ...base, title: patch.sprint_title || base.title, goal: patch.goal ?? base.goal,
        start_date: patch.start_date === undefined ? base.start_date : patch.start_date,
        end_date: patch.end_date === undefined ? base.end_date : patch.end_date,
        team_availability,
        capacity_unit,
        capacity_limit: effectiveLimit,
        implementation_plan: patch.implementation_plan ?? base.implementation_plan,
        definition_of_done: patch.definition_of_done ?? base.definition_of_done, items,
      }
      if (next.start_date && next.end_date && next.end_date < next.start_date) {
        throw new MockApiError(422, 'VALIDATION_ERROR', 'Дата окончания спринта не может быть раньше даты начала.')
      }
      const capacity_summary = computeSprintCapacity({
        capacity_unit: next.capacity_unit,
        capacity_limit: effectiveLimit,
        team_availability: next.team_availability,
        items: next.items,
      })
      if (capacity_summary.over_capacity) {
        throw new MockApiError(409, 'SPRINT_CAPACITY_EXCEEDED', 'Суммарная оценка задач превышает доступную ёмкость спринта.')
      }
      const updated = { ...next, capacity_limit: capacity_summary.capacity_limit, capacity_summary }
      selectedId = updated.id
      return target ? current.map(sprint => sprint.id === target.id ? updated : sprint) : [...current, updated]
    }, false, false, true)
    setActiveSprintId(selectedId)
  }

  function draftTargetResources(draftItem: DraftOut): TargetResource[] {
    if (draftItem.target_kind === 'backlog') return ['backlog']
    if (draftItem.target_kind === 'sprint') return ['sprints']
    if (draftItem.target_kind === 'team_review') return ['teamReviews']
    switch (draftItem.artifact_type) {
      case 'ikr': return ['ikr']
      case 'smarter': return ['smarter']
      case 'research_plan': return ['research']
      case 'research_analysis': return ['researchAnalysis']
      case 'canvas': return ['canvas']
      case 'story_map': return ['story_map']
      default: return []
    }
  }

  function draftPanelModule(draftItem: DraftOut): string {
    if (draftItem.target_kind === 'artifact') return draftItem.artifact_type === 'research_analysis' ? 'research' : draftItem.artifact_type === 'research_plan' ? 'research' : draftItem.artifact_type === 'story_map' ? 'stories' : draftItem.artifact_type
    if (draftItem.target_kind === 'sprint' || draftItem.target_kind === 'team_review') return 'sprints'
    return draftItem.target_kind
  }

  function reloadTargetAfterRollback(draftItem: DraftOut) {
    switch (draftItem.target_kind) {
      case 'backlog':
        updateBacklog(backlogApi.read(projectId))
        return
      case 'sprint':
        sprintEditor.reloadFromLatest()
        return
      case 'team_review': {
        const fresh = teamReviewsApi.read(projectId)
        reviewsConfirmed.current = fresh
        setTeamReviews(fresh)
        if (draftItem.target_id) {
          const targetId = draftItem.target_id
          setReviewEdits(current => {
            if (!(targetId in current)) return current
            const cleaned = { ...current }
            delete cleaned[targetId]
            return cleaned
          })
          setReviewConflict(prev => prev?.id === targetId ? null : prev)
        }
        return
      }
      case 'artifact':
        if (draftItem.artifact_type === 'ikr') ikrEditor.reloadFromLatest()
        else if (draftItem.artifact_type === 'smarter') smarterEditor.reloadFromLatest()
        else if (draftItem.artifact_type === 'research_plan') researchEditor.reloadFromLatest()
        else if (draftItem.artifact_type === 'research_analysis') analysisEditor.reloadFromLatest()
        else if (draftItem.artifact_type === 'canvas') canvasEditor.reloadFromLatest()
        else if (draftItem.artifact_type === 'story_map') storyMapEditor.reloadFromLatest()
    }
  }

  async function resolveDraft(dialogId: string, draftItem: DraftOut, action: () => Promise<void>,
    status: 'applied' | 'dismissed', rationale?: string) {
    const mod = draftPanelModule(draftItem)
    if (draftItem.status !== 'pending' || draftLocks.current.has(draftItem.id) || moduleLocks.current.has(mod)) return
    draftLocks.current.add(draftItem.id)
    moduleLocks.current.add(mod)
    setApplyingDrafts(new Set(draftLocks.current))
    setApplyingModules(new Set(moduleLocks.current))
    setDraftErrors(current => ({ ...current, [draftItem.id]: '' }))
    try {
      requireProjectAccess(profile.id, projectId)
      const fresh = trainerApi.readDialogs(projectId)
      const dialog = fresh.find(item => item.id === dialogId)
      const currentStatus = dialog?.messages.find(message => message.draft?.id === draftItem.id)?.draft?.status
      if (currentStatus !== 'pending') {
        throw new MockApiError(409, 'DRAFT_STALE', 'Состояние черновика уже изменилось.')
      }
      const targetSnapshot = status === 'applied' ? snapshotProjectTargets(projectId, draftTargetResources(draftItem)) : null
      if (status !== 'applied' || !trainerApi.hasAppliedDraft(projectId, draftItem.id)) {
        await action()
      }
      try {
        await syncDialogs(() => trainerApi.commitDraftResolution(projectId, dialogId, draftItem.id, status, rationale))
      } catch (commitError) {
        if (targetSnapshot && !trainerApi.hasAppliedDraft(projectId, draftItem.id)) {
          restoreProjectTargets(targetSnapshot)
          reloadTargetAfterRollback(draftItem)
        }
        throw commitError
      }
    } catch (error) {
      setDraftErrors(current => ({
        ...current, [draftItem.id]: errorMessage(error, 'Не удалось сохранить решение по черновику. Попробуйте ещё раз.'),
      }))
    } finally {
      draftLocks.current.delete(draftItem.id)
      moduleLocks.current.delete(mod)
      setApplyingDrafts(new Set(draftLocks.current))
      setApplyingModules(new Set(moduleLocks.current))
    }
  }

  async function applyDraft(dialogId: string, draftItem: DraftOut, rationale?: string) {
    await resolveDraft(dialogId, draftItem, async () => {
      switch (draftItem.target_kind) {
        case 'backlog': return applyBacklogDraft(draftItem)
        case 'sprint': return applySprintDraft(draftItem)
        case 'team_review': {
          await enqueue('review:' + (draftItem.target_id ?? 'create'), async () => {
            const patch = draftItem.patch as unknown as TeamReviewDraftPatch
            const memberIds = new Set(membersApi.read(projectId).map(member => member.user_id))
            for (const imp of patch.items?.improvements ?? []) {
              if (imp.owner_user_id && !memberIds.has(imp.owner_user_id)) {
                throw new MockApiError(422, 'VALIDATION_ERROR', 'Ответственный за улучшение не входит в команду проекта.')
              }
            }
            if (patch.sprint_id && !sprintsApi.read(projectId).some(sprint => sprint.id === patch.sprint_id)) {
              throw new MockApiError(409, 'DRAFT_STALE', 'Указанный в черновике спринт не найден в проекте.')
            }
            if (draftItem.target_id !== null) {
              const existing = reviewsConfirmed.current.find(review => review.id === draftItem.target_id)
              if (!existing) {
                throw new MockApiError(409, 'DRAFT_STALE', 'Запись встречи команды была изменена или удалена.')
              }
              checkDraftVersion(draftItem, 'team_review', existing.version)
              const updated = await teamReviewsApi.update(projectId, existing.id, {
                kind: patch.kind,
                sprint_id: patch.sprint_id,
                review_date: patch.review_date ?? undefined,
                summary: patch.summary,
                items: patch.items,
                expected_version: existing.version,
              })
              reviewsConfirmed.current = reviewsConfirmed.current.map(review => review.id === updated.id ? updated : review)
              setTeamReviews(reviewsConfirmed.current)
              setReviewEdits(current => {
                if (!(existing.id in current)) return current
                const cleaned = { ...current }
                delete cleaned[existing.id]
                return cleaned
              })
              setReviewConflict(prev => prev?.id === existing.id ? null : prev)
            } else {
              if (reviewsConfirmed.current.length >= 100) {
                throw new MockApiError(409, 'QUOTA_EXCEEDED', 'Превышен лимит количества встреч команды в проекте.')
              }
              const saved = await teamReviewsApi.create(projectId, profile.id, patch)
              reviewsConfirmed.current = [saved, ...reviewsConfirmed.current]
              setTeamReviews(reviewsConfirmed.current)
            }
            setTeamReviewsError('')
            setSprintsTab('reviews')
          })
          return
        }
        case 'artifact': return applyArtifactDraft(draftItem)
      }
    }, 'applied', rationale)
  }

  async function dismissDraft(dialogId: string, draftItem: DraftOut) {
    await resolveDraft(dialogId, draftItem, async () => undefined, 'dismissed')
  }

  function toggleMenu(panel: PanelId, anchor?: HTMLButtonElement) {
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
    setMenu(current => current === panel ? null : panel)
  }

  function selectDialog(id?: string) {
    setActiveDialogs(current => ({ ...current, [dialogScope]: id ?? null }))
    setDraft('')
    setMaterialIds([])
    if (trainerChat.current && getComputedStyle(trainerChat.current).display === 'none') {
      setHistoryOpen(false)
      requestAnimationFrame(() => trainerChat.current?.querySelector<HTMLTextAreaElement>('.trainer-input')?.focus())
    }
  }

  function closeHistory() {
    setHistoryOpen(false)
    requestAnimationFrame(() => historyHandle.current?.focus())
  }

  async function send(text: string, topic?: PromptId) {
    const content = text.trim()
    if (sendLock.current || content.length < 1 || content.length > 4000 || materialIds.length > 20) return
    const confirmedSprints = sprintEditor.confirmed.current
    const targetSprint = confirmedSprints.find(sprint => sprint.id === activeSprintId) ?? confirmedSprints[0]
    const request: SendMessageRequest = {
      client_message_id: crypto.randomUUID(), content, mode: trainerMode,
      active_field: trainerMode === 'smarter' ? smarterEditor.value.expanded : null,
      target_id: trainerMode === 'sprint' ? targetSprint?.id ?? null : null,
      material_ids: materialIds,
    }
    const revisions = {
      ikr: ikrEditor.confirmed.current.artifact.version, smarter: smarterEditor.confirmed.current.artifact.version,
      research_plan: researchEditor.confirmed.current.artifact.version, research_analysis: analysisEditor.confirmed.current.artifact.version,
      canvas: canvasEditor.confirmed.current.artifact.version, story_map: storyMapEditor.confirmed.current.artifact.version,
      backlog_version: backlogConfirmed.current.backlog_version, sprint: targetSprint?.version ?? 0,
      team_review: reviewsConfirmed.current.find(review => review.id === request.target_id)?.version ?? 0,
    }
    const current: Dialog = trainerDialog ?? {
      id: crypto.randomUUID(), title: content.slice(0, 80), scope,
      module_type: trainerMode === 'general' ? null : trainerMode, messages: [],
    }
    const message: Message = {
      id: request.client_message_id, role: 'user', author_name: profile.name,
      mode: request.mode, text: request.content, material_ids: materialIds,
    }

    sendLock.current = true
    setPendingDialog(current.id)
    setChatError('')
    try {
      const reply = await enqueue('send', async () => {
        requireProjectAccess(profile.id, projectId)
        return trainerApi.reply({
          request, projectName: project.title, topic, materials: materialsApi.read(projectId), revisions,
          sprintId: targetSprint?.id ?? null, memberIds: membersApi.read(projectId).map(member => member.user_id),
          researchPlan: researchEditor.confirmed.current.artifact.data,
          researchAnalysis: analysisEditor.confirmed.current.artifact.data,
          canvas: canvasEditor.confirmed.current.artifact.data,
          storyMap: storyMapEditor.confirmed.current.artifact.data,
        })
      })
      await saveDialogs(existing => {
        const latest = existing.find(dialog => dialog.id === current.id) ?? current
        return [{ ...latest, messages: [...latest.messages, message, reply] },
          ...existing.filter(dialog => dialog.id !== current.id)]
      })
      setActiveDialogs(previous => previous[dialogScope] === savedSelection
        ? { ...previous, [dialogScope]: current.id } : previous)
      setDraft(previous => previous === text ? '' : previous)
      setMaterialIds(previous => previous === materialIds ? [] : previous)
    } catch (error) {
      setChatError(
        error instanceof MockApiError && error.code === 'LLM_CONTEXT_TOO_LARGE'
          ? 'Контекст слишком велик для модели. Уменьшите текст сообщения или открепите часть материалов.'
          : errorMessage(error, 'Не удалось получить ответ. Отправьте сообщение ещё раз.'),
      )
    } finally {
      sendLock.current = false
      setPendingDialog(undefined)
    }
  }

  function resizePanels(event: PointerEvent<HTMLDivElement>) {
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
  }

  function finishResize() {
    panelArea.current?.removeAttribute('data-resizing')
    if (dragSplitRef.current === null) return
    const finalSplit = dragSplitRef.current
    dragSplitRef.current = null
    setSplit(finalSplit)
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
      <SkipLink />
      <aside className="workspace-sidebar">
        <div className="workspace-brand">
          <strong>AI PDLC-тренер</strong>
        </div>
        <button type="button" className="workspace-sidebar-handle"
          aria-label={collapsed ? 'Развернуть меню' : 'Свернуть меню'} aria-expanded={!collapsed}
          onClick={() => {
            setCollapsed(current => !current)
          }}>{collapsed ? '›' : '‹'}</button>
        <div className="workspace-project-bar">
          <ProjectSwitcher
            currentProject={project}
            collapsed={collapsed}
            onLoadProjects={async () => {
              try {
                return await projectApi.listProjects(profile.id)
              } catch (error) {
                if (error instanceof MockApiError && error.status === 401) {
                  handleUnauthorized?.()
                }
                throw error
              }
            }}
            onSelectProject={item => {
              if (item.id === project.id) return
              onSelectProject?.(item)
            }}
            onCreateProject={() => onCreateProject?.()}
            onOpenProjects={() => onProjects?.()}
          />
          <button
            type="button"
            className="workspace-team-button"
            title={`Команда проекта (${members.length} / ${MAX_PROJECT_MEMBERS})`}
            aria-label={`Команда проекта (${members.length} из ${MAX_PROJECT_MEMBERS})`}
            onClick={() => setTeamModalOpen(true)}
          >
            <Icon name="team" />
            <span>{members.length}/{MAX_PROJECT_MEMBERS}</span>
          </button>
        </div>
        <nav className="workspace-nav" id="workspace-project-navigation" aria-label="Инструменты проекта">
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
      <main className="workspace-main" id="main-content" tabIndex={-1}>
        <AppHeader
          profile={profile}
          workspace
          onProjects={onProjects}
          onLogout={onLogout}
          onProfileChange={onProfileChange}
          onAccountDeleted={onAccountDeleted}
        />
        {workspaceError && <p className="field-error" role="alert">{workspaceError}</p>}
        <div className="workspace-panels" ref={panelArea}>
          {visiblePanels.map((panel, index) => {
            const other = layout.panels.find(candidate => candidate.id !== panel.id)
            return (
              <div className="workspace-panel-slot" key={panel.id}
                ref={node => { slotRefs.current[index] = node }}
                style={visiblePanels.length === 2 ? { flex: index === 0 ? split : 100 - split } : undefined}>
                {index === 1 && <div className="workspace-divider" role="separator" tabIndex={0}
                  aria-label="Размер панелей" aria-orientation={stacked ? 'horizontal' : 'vertical'}
                  aria-valuemin={25} aria-valuemax={75} aria-valuenow={Math.round(split)}
                  onPointerDown={event => {
                    if (event.button !== 0) return
                    event.preventDefault()
                    dragSplitRef.current = split
                    panelArea.current?.setAttribute('data-resizing', 'true')
                    event.currentTarget.setPointerCapture(event.pointerId)
                  }}
                  onPointerMove={resizePanels}
                  onPointerUp={finishResize}
                  onPointerCancel={finishResize}
                  onLostPointerCapture={finishResize}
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
                            className={[
                              'workspace-tab',
                              panel.active === tool ? 'workspace-tab--active' : '',
                              draggedTab === tool ? 'workspace-tab--dragging' : '',
                            ].filter(Boolean).join(' ')}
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
                        <IconButton icon="plus" label="Новая вкладка" aria-haspopup="menu" aria-expanded={menu === panel.id}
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
                    <div ref={menuRef} className="workspace-menu" role="menu" aria-label="Открыть инструмент"
                      style={{ left: `${menuPos.left}px`, transformOrigin: `${menuPos.originX}px top` }}>
                      {pickerToolIds.map(tool => (
                        <button key={tool} type="button" role="menuitem" onClick={() => isTheoryTab(tool) ? openTheory(panel.id) : openTool(tool, panel.id)}>
                          <span aria-hidden="true"><Icon name={`picker-${isTheoryTab(tool) ? 'materials' : tool}`} /></span>
                          {isTheoryTab(tool) ? 'Теория' : tools[tool].label}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="workspace-panel-content" id={`panel-${panel.id}`}
                    inert={Boolean(panel.active && applyingModules.has(panel.active))}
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
                          <Trainer
                            dialog={trainerDialog}
                            draft={draft}
                            materials={materials}
                            materialIds={materialIds}
                            draftErrors={draftErrors}
                            applyingDrafts={applyingDrafts}
                            busy={Boolean(pendingDialog)}
                            mode={trainerMode}
                            onDraft={setDraft}
                            onMaterialIds={setMaterialIds}
                            onSend={send}
                            onApplyDraft={applyDraft}
                            onDismissDraft={dismissDraft}
                          />
                          {chatError && <p className="workspace-chat-error" role="alert">{chatError}</p>}
                        </div>
                      </div>
                    ) : panel.active === 'overview' && overview ? (
                      <ProjectOverview
                        project={project}
                        members={members}
                        overview={overview}
                        onOpenTeam={() => setTeamModalOpen(true)}
                        onOpen={tool => openTool(tool, panel.id)}
                        onOpenTrainer={() => openTool('trainer', panel.id)}
                        onSave={async next => {
                          await enqueue('project', async () => {
                            setProject(await projectApi.updateProject(profile.id, projectId, next))
                          })
                        }}
                      />
                    ) : panel.active === 'ikr' ? (
                      <>
                        {conflictActions(ikrEditor)}
                        <Ikr value={ikrEditor.value} onChange={ikrEditor.change} error={ikrEditor.error} />
                      </>
                    ) : panel.active === 'smarter' ? (
                      <>
                        {conflictActions(smarterEditor)}
                        <Smarter value={smarterEditor.value} onChange={smarterEditor.change} error={smarterEditor.error} />
                      </>
                    ) : panel.active === 'research' ? (
                      <>
                        {conflictActions(researchEditor, 'План исследования')}
                        {conflictActions(analysisEditor, 'Анализ исследований')}
                        <Research
                          plan={researchEditor.value}
                          onChange={researchEditor.change}
                          error={researchEditor.error}
                          activeTab={researchTab}
                          onTabChange={setResearchTab}
                          materials={materials}
                          onSaveMaterial={saveMaterial}
                          analysis={analysisEditor.value}
                          onChangeAnalysis={analysisEditor.change}
                          analysisError={analysisEditor.error}
                        />
                      </>
                    ) : panel.active === 'canvas' ? (
                      <>
                        {conflictActions(canvasEditor)}
                        <Canvas value={canvasEditor.value} onChange={canvasEditor.change} error={canvasEditor.error} />
                      </>
                    ) : panel.active === 'stories' ? (
                      <>
                        {conflictActions(storyMapEditor)}
                        <StoryMap value={storyMapEditor.value} onChange={storyMapEditor.change} error={storyMapEditor.error} />
                      </>
                    ) : panel.active === 'backlog' ? (
                      <Backlog items={backlog} members={members} backlogVersion={backlogState.backlog_version}
                        onCreate={data => mutateBacklog(() => backlogApi.create(projectId, data))}
                        onUpdate={(id, data) => mutateBacklog(() => backlogApi.update(projectId, id, data))}
                        onDelete={id => mutateBacklog(() => backlogApi.remove(projectId, id))}
                        onReorder={async request => {
                          await mutateBacklog(() => backlogApi.reorder(projectId, request))
                        }}
                        error={backlogError} />
                    ) : panel.active === 'sprints' ? (
                      <>
                        {conflictActions(sprintEditor, 'Спринты')}
                        {conflictActions(reviewConflictController, 'Встречи команды')}
                        <Sprints
                          sprints={sprints}
                          activeSprintId={activeSprintId}
                          backlogItems={backlog}
                          members={members}
                          onSelectSprint={setActiveSprintId}
                          onChangeSprints={sprintEditor.change}
                          onCreateSprint={createSprint}
                          error={sprintEditor.error}
                          activeTab={sprintsTab}
                          onTabChange={setSprintsTab}
                          reviews={teamReviews.map(review => reviewEdits[review.id] ?? review)}
                          onChangeReviews={saveTeamReview}
                          reviewsError={teamReviewsError}
                        />
                      </>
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
      <TeamMembersModal
        open={teamModalOpen}
        projectName={project.title}
        members={members}
        currentUserId={profile.id}
        onAddMember={addMember}
        onRemoveMember={removeMember}
        onClose={() => setTeamModalOpen(false)}
      />
    </div>
  )
}
