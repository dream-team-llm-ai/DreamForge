import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type DragEvent, type PointerEvent } from 'react'
import type { Profile } from '../api/account'
import {
  getArtifact,
  ikrApi,
  ikrDocument,
  ikrView,
  materialsApi,
  putArtifact,
  researchAnalysisApi,
  researchApi,
  researchDocument,
  researchView,
  smarterApi,
  canvasApi,
  storyMapApi,
  type Ikr as IkrValue,
  type NormalizedArtifactOut,
  type ResearchPlan,
  type SmarterDraft,
} from '../api/artifacts'
import { backlogApi } from '../api/backlog'
import { ApiError, errorMessage } from '../api/client'
import { MAX_PROJECT_MEMBERS, membersApi } from '../api/members'
import { normalizeSmarter } from '../api/normalizers'
import { projectApi, type Project } from '../api/projects'
import { computeSprintCapacity, sprintsApi } from '../api/sprints'
import { teamReviewsApi } from '../api/teamReviews'
import {
  dialogDetailToView,
  pollDialogUntilSettled,
  sendTurnWithRecovery,
  trainerApi,
  type Dialog,
  type Message,
} from '../api/trainer'
import type {
  ArtifactDataMap,
  ArtifactModule,
  ArtifactPutRequest,
  AuthTokenResponse,
  BacklogListResponse,
  CanvasData,
  DialogDetailOut,
  DialogModule,
  DialogOut,
  DraftOut,
  FirstMessageRequest,
  MaterialCreate,
  MaterialOut,
  MaterialUpdate,
  ProjectMemberOut,
  ProjectOut,
  ProjectOverviewOut,
  ResearchAnalysisData,
  SendMessageRequest,
  SprintDetailOut,
  StoryMapData,
  TeamReviewOut,
  TrainerMode,
  UserPreferencesOut,
  WorkspaceOut,
} from '../api/types'
import { AppHeader, SkipLink } from '../ui'
import { Backlog } from './Backlog'
import { Canvas } from './Canvas'
import { Icon, IconButton } from './Icon'
import { Ikr } from './Ikr'
import {
  isTheoryTab,
  stageIds,
  tabCount,
  tabLimit,
  theorySection,
  theoryTab,
  updateLayout,
  type PanelId,
  type StageId,
  type ToolId,
} from './panels'
import { ProjectOverview } from './ProjectOverview'
import { ProjectSwitcher } from './ProjectSwitcher'
import { Research, type ResearchSubtab } from './Research'
import { Smarter } from './Smarter'
import { Sprints, type SprintsSubtab } from './Sprints'
import { StoryMap } from './StoryMap'
import { TeamMembersModal } from './TeamMembersModal'
import { Theory } from './Theory'
import { groups, pickerToolIds, toolIds, tools } from './tools'
import { Trainer, type PromptId } from './Trainer'
import { useSaveQueue, useVersionedEditor } from './useSaveQueue'
import './workspace.css'
import {
  dialogModuleToScope,
  loadUserPreferences,
  loadWorkspace,
  mergeMonotonicTools,
  restoreWorkspace,
  saveUserPreferences,
  saveWorkspace,
  workspaceDocument,
  type DialogSelection,
} from './workspaceStorage'

const tabTransferType = 'application/x-dreamforge-tab'
const stackedPanels = '(max-width: 760px)'

const STAGE_TO_MODULE_KEY: Partial<Record<StageId, string>> = {
  research: 'research_plan',
  stories: 'story_map',
  sprints: 'sprint',
}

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

function stageMatchesModule(stage: StageId | undefined, moduleType: DialogModule | null): boolean {
  if (!stage) return moduleType === null
  switch (stage) {
    case 'research':
      return moduleType === 'research_plan' || moduleType === 'research_analysis'
    case 'stories':
      return moduleType === 'story_map'
    case 'sprints':
      return moduleType === 'sprint' || moduleType === 'team_review'
    default:
      return moduleType === stage
  }
}

function sortDialogsByActivity(dialogs: readonly DialogOut[]): DialogOut[] {
  return [...dialogs].sort((a, b) => b.last_activity_at.localeCompare(a.last_activity_at))
}

function updateDraftInDialog(
  dialog: Dialog,
  draftId: string,
  status: DraftOut['status'],
  rationale?: string | null,
): Dialog {
  let changed = false
  const messages = dialog.messages.map(msg => {
    if (msg.draft?.id !== draftId) return msg
    changed = true
    return {
      ...msg,
      draft: { ...msg.draft, status },
      ...(rationale !== undefined ? { applied_rationale: rationale } : {}),
    }
  })
  return changed ? { ...dialog, messages } : dialog
}

function useArtifact<M extends ArtifactModule, View>(params: {
  projectId: string
  module: M
  initialArtifact: NormalizedArtifactOut<M>
  saveArtifact?: (projectId: string, payload: ArtifactPutRequest<M>) => Promise<NormalizedArtifactOut<M>>
  toView: (data: ArtifactDataMap[M], previous?: View) => View
  toDocument: (value: View) => ArtifactDataMap[M]
  onSaved?: () => void
  onUnauthorized?: () => void
}) {
  const {
    projectId,
    module,
    initialArtifact,
    saveArtifact,
    toView,
    toDocument,
    onSaved,
    onUnauthorized,
  } = params
  type Snapshot = { artifact: NormalizedArtifactOut<M>; view: View }

  return useVersionedEditor<View, Snapshot>({
    initial: { artifact: initialArtifact, view: toView(initialArtifact.data) },
    load: async signal => {
      const artifact = await getArtifact(projectId, module, signal)
      return { artifact, view: toView(artifact.data) }
    },
    toView: (saved, previous) => toView(saved.artifact.data, previous),
    persist: async (confirmed, next) => {
      const data = toDocument(next)
      if (JSON.stringify(data) === JSON.stringify(confirmed.artifact.data)) {
        return {
          artifact: confirmed.artifact,
          view: toView(confirmed.artifact.data, next),
        }
      }
      const saveFn = saveArtifact ?? ((id: string, payload: ArtifactPutRequest<M>) => putArtifact(id, module, payload))
      const artifact = await saveFn(projectId, {
        expected_version: confirmed.artifact.version,
        data,
      })
      onSaved?.()
      return {
        artifact,
        view: toView(artifact.data, next),
      }
    },
    debounceMs: 450,
    onUnauthorized,
  })
}

function conflictActions(
  editor: {
    conflict: boolean
    overwriteConflict: () => Promise<void>
    reloadFromLatest: () => Promise<void> | void
  },
  label?: string,
) {
  if (!editor.conflict) return null
  return (
    <div className="workspace-conflict-bar" role="status">
      <span>
        {label ? `${label}: ` : ''}Обнаружен конфликт версий. Вы можете сохранить свои изменения поверх новой версии или загрузить данные с сервера.
      </span>
      <div className="workspace-conflict-actions">
        <button
          type="button"
          className="text-button"
          onClick={() => {
            void editor.overwriteConflict().catch(() => undefined)
          }}
        >
          Сохранить мои поверх
        </button>
        <button
          type="button"
          className="text-button"
          onClick={() => {
            void editor.reloadFromLatest()
          }}
        >
          Загрузить с сервера
        </button>
      </div>
    </div>
  )
}

function sprintMetadataFingerprint(sprint: SprintDetailOut): string {
  return JSON.stringify({
    title: sprint.title,
    goal: sprint.goal,
    start_date: sprint.start_date,
    end_date: sprint.end_date,
    team_availability: sprint.team_availability,
    capacity_unit: sprint.capacity_unit,
    capacity_limit: sprint.capacity_limit,
    implementation_plan: sprint.implementation_plan,
    definition_of_done: sprint.definition_of_done,
  })
}

function sprintEditableFingerprint(sprint: SprintDetailOut): string {
  return JSON.stringify({
    meta: sprintMetadataFingerprint(sprint),
    status: sprint.status,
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
    if (!local || !prev || sprintEditableFingerprint(local) === sprintEditableFingerprint(prev)) {
      return latest
    }
    return { ...local, version: latest.version }
  })
  for (const local of localSprints) {
    if (!prevById.has(local.id) && !latestById.has(local.id)) merged.push(local)
  }
  return merged
}

function draftPanelModule(draftItem: DraftOut): string {
  if (draftItem.target_kind === 'artifact') {
    if (draftItem.artifact_type === 'research_analysis' || draftItem.artifact_type === 'research_plan') {
      return 'research'
    }
    if (draftItem.artifact_type === 'story_map') return 'stories'
    return draftItem.artifact_type
  }
  if (draftItem.target_kind === 'sprint' || draftItem.target_kind === 'team_review') return 'sprints'
  return draftItem.target_kind
}

interface WorkspaceInitialData {
  workspace: WorkspaceOut
  preferences: UserPreferencesOut
  overview: ProjectOverviewOut
  members: ProjectMemberOut[]
  ikr: NormalizedArtifactOut<'ikr'>
  researchPlan: NormalizedArtifactOut<'research_plan'>
  researchAnalysis: NormalizedArtifactOut<'research_analysis'>
  smarter: NormalizedArtifactOut<'smarter'>
  canvas: NormalizedArtifactOut<'canvas'>
  storyMap: NormalizedArtifactOut<'story_map'>
  materials: MaterialOut[]
  backlog: BacklogListResponse
  sprints: SprintDetailOut[]
  reviews: TeamReviewOut[]
  dialogs: DialogOut[]
  activeDialog: DialogDetailOut | null
}

async function fetchInitialWorkspaceData(
  projectId: string,
  signal: AbortSignal,
): Promise<WorkspaceInitialData> {
  const [
    workspace,
    preferences,
    overview,
    members,
    ikr,
    researchPlan,
    researchAnalysis,
    smarter,
    canvas,
    storyMap,
    materials,
    backlog,
    sprints,
    reviews,
    rawDialogs,
  ] = await Promise.all([
    loadWorkspace(projectId, signal),
    loadUserPreferences(signal),
    projectApi.getOverview(projectId, signal),
    membersApi.list(projectId, signal),
    getArtifact(projectId, 'ikr', signal),
    getArtifact(projectId, 'research_plan', signal),
    getArtifact(projectId, 'research_analysis', signal),
    getArtifact(projectId, 'smarter', signal),
    getArtifact(projectId, 'canvas', signal),
    getArtifact(projectId, 'story_map', signal),
    materialsApi.list(projectId, signal),
    backlogApi.list(projectId, signal),
    sprintsApi.listDetails(projectId, signal),
    teamReviewsApi.list(projectId, signal),
    trainerApi.listDialogs(projectId, signal),
  ])

  const dialogs = sortDialogsByActivity(rawDialogs)
  const savedDialogId = workspace.state.active_dialog_id
  let activeDialog: DialogDetailOut | null = null
  if (savedDialogId && dialogs.some(dialog => dialog.id === savedDialogId)) {
    try {
      activeDialog = await trainerApi.getDialog(projectId, savedDialogId, signal)
    } catch (error) {
      if (signal.aborted) throw error
      if (!(error instanceof ApiError && error.status === 404)) throw error
    }
  }

  return {
    workspace,
    preferences,
    overview,
    members,
    ikr,
    researchPlan,
    researchAnalysis,
    smarter,
    canvas,
    storyMap,
    materials,
    backlog,
    sprints,
    reviews,
    dialogs,
    activeDialog,
  }
}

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

export function Workspace(props: WorkspaceProps) {
  const { profile, project, onProjects, onLogout, onUnauthorized, onProfileChange, onAccountDeleted } = props
  const projectId = project.id
  const [initialData, setInitialData] = useState<WorkspaceInitialData | null>(null)
  const [loadError, setLoadError] = useState('')
  const [reloadNonce, setReloadNonce] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setInitialData(null)
    setLoadError('')

    void fetchInitialWorkspaceData(projectId, controller.signal)
      .then(data => {
        if (controller.signal.aborted) return
        setInitialData(data)
      })
      .catch(error => {
        if (controller.signal.aborted) return
        if (error instanceof ApiError && error.status === 401) {
          onUnauthorized?.()
          return
        }
        setLoadError(errorMessage(error, 'Не удалось загрузить рабочее пространство проекта.'))
      })

    return () => controller.abort()
  }, [projectId, reloadNonce, onUnauthorized])

  if (loadError) {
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
            <p className="field-error" role="alert">{loadError}</p>
            <div className="projects-actions">
              <button
                type="button"
                className="primary-button"
                onClick={() => setReloadNonce(n => n + 1)}
              >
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

  if (!initialData) {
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

  return (
    <WorkspaceLoaded
      key={`${profile.id}:${project.id}:${reloadNonce}`}
      {...props}
      initialData={initialData}
    />
  )
}

function WorkspaceLoaded({
  profile,
  project: initialProject,
  initialData,
  onProjects,
  onLogout,
  onUnauthorized,
  onProfileChange,
  onAccountDeleted,
  onSelectProject,
  onCreateProject,
  onProjectUpdated,
}: WorkspaceProps & { initialData: WorkspaceInitialData }) {
  const [project, setProject] = useState(initialProject)
  const projectId = project.id
  const handleUnauthorized = onUnauthorized
  const enqueue = useSaveQueue(handleUnauthorized)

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

  const ikrEditor = useArtifact({
    projectId,
    module: 'ikr',
    initialArtifact: initialData.ikr,
    saveArtifact: ikrApi.save,
    toView: (data, previous?: IkrValue) => {
      const next = ikrView(data)
      if (previous) {
        next.funnel = next.funnel.map((row, index) => ({ ...row, id: previous.funnel[index]?.id ?? row.id }))
      }
      return next
    },
    toDocument: ikrDocument,
    onSaved: () => {
      void refreshOverview()
    },
    onUnauthorized: handleUnauthorized,
  })

  const smarterEditor = useArtifact({
    projectId,
    module: 'smarter',
    initialArtifact: initialData.smarter,
    saveArtifact: smarterApi.save,
    toView: (criteria, previous?: SmarterDraft): SmarterDraft => ({
      criteria,
      expanded: previous ? previous.expanded : 'measurable',
    }),
    toDocument: view => normalizeSmarter(view.criteria as unknown as Record<string, unknown>),
    onSaved: () => {
      void refreshOverview()
    },
    onUnauthorized: handleUnauthorized,
  })

  const researchEditor = useArtifact({
    projectId,
    module: 'research_plan',
    initialArtifact: initialData.researchPlan,
    saveArtifact: researchApi.save,
    toView: (data, previous?: ResearchPlan) => {
      const next = researchView(data)
      if (!previous) return next
      return {
        ...next,
        expanded: previous.expanded,
        goals: next.goals.map((row, i) => ({ ...row, id: previous.goals[i]?.id ?? row.id })),
        questions: next.questions.map((row, i) => ({ ...row, id: previous.questions[i]?.id ?? row.id })),
        hypotheses: next.hypotheses.map((row, i) => ({ ...row, id: previous.hypotheses[i]?.id ?? row.id })),
        tasks: next.tasks.map((row, i) => ({ ...row, id: previous.tasks[i]?.id ?? row.id })),
      }
    },
    toDocument: researchDocument,
    onSaved: () => {
      void refreshOverview()
    },
    onUnauthorized: handleUnauthorized,
  })

  const analysisEditor = useArtifact({
    projectId,
    module: 'research_analysis',
    initialArtifact: initialData.researchAnalysis,
    saveArtifact: researchAnalysisApi.save,
    toView: (data): ResearchAnalysisData => data,
    toDocument: data => data,
    onSaved: () => {
      void refreshOverview()
    },
    onUnauthorized: handleUnauthorized,
  })

  const canvasEditor = useArtifact({
    projectId,
    module: 'canvas',
    initialArtifact: initialData.canvas,
    saveArtifact: canvasApi.save,
    toView: (data): CanvasData => data,
    toDocument: data => data,
    onSaved: () => {
      void refreshOverview()
    },
    onUnauthorized: handleUnauthorized,
  })

  const storyMapEditor = useArtifact({
    projectId,
    module: 'story_map',
    initialArtifact: initialData.storyMap,
    saveArtifact: storyMapApi.save,
    toView: (data): StoryMapData => data,
    toDocument: data => data,
    onSaved: () => {
      void refreshOverview()
    },
    onUnauthorized: handleUnauthorized,
  })

  const [materials, setMaterials] = useState<MaterialOut[]>(initialData.materials)
  const [researchTab, setResearchTab] = useState<ResearchSubtab>('plan')

  const [backlogState, setBacklogState] = useState<BacklogListResponse>(initialData.backlog)
  const backlog = backlogState.items
  const [backlogError, setBacklogError] = useState('')

  const [members, setMembers] = useState<ProjectMemberOut[]>(initialData.members)
  const [teamModalOpen, setTeamModalOpen] = useState(false)

  const [initialWorkspace] = useState(() =>
    restoreWorkspace(
      initialData.workspace,
      initialData.preferences.theory_seen_tools,
      initialData.activeDialog?.module_type ??
        initialData.dialogs.find(d => d.id === initialData.workspace.state.active_dialog_id)?.module_type,
    ),
  )
  const workspaceRevision = useRef(initialWorkspace.revision)
  const knownTrainerSeenRef = useRef(
    mergeMonotonicTools([], initialData.workspace.state.trainer_seen_tools ?? []),
  )
  const confirmedTheorySeenRef = useRef(
    mergeMonotonicTools([], initialData.preferences.theory_seen_tools ?? []),
  )
  const lastWorkspace = useRef('')
  const workspaceTimerRef = useRef<number | null>(null)
  const [workspaceError, setWorkspaceError] = useState('')

  const sprintEditor = useVersionedEditor<SprintDetailOut[], SprintDetailOut[]>({
    initial: initialData.sprints,
    load: signal => sprintsApi.listDetails(projectId, signal),
    toView: saved => saved,
    persist: async (confirmed, next) => {
      const confirmedById = new Map(confirmed.map(sprint => [sprint.id, sprint]))
      const result: SprintDetailOut[] = []
      let mutated = false

      for (const candidate of next) {
        const prev = confirmedById.get(candidate.id)
        if (!prev) {
          mutated = true
          const created = await sprintsApi.create(projectId, {
            title: candidate.title,
            goal: candidate.goal,
            start_date: candidate.start_date,
            end_date: candidate.end_date,
            team_availability: candidate.team_availability,
            capacity_unit: candidate.capacity_unit,
            capacity_limit: candidate.capacity_limit,
            implementation_plan: candidate.implementation_plan,
            definition_of_done: candidate.definition_of_done,
            backlog_item_ids: candidate.items.map(item => item.id),
          })
          result.push(created)
          continue
        }

        let current = prev
        const metaChanged = sprintMetadataFingerprint(candidate) !== sprintMetadataFingerprint(prev)
        if (metaChanged) {
          mutated = true
          current = await sprintsApi.update(projectId, candidate.id, {
            expected_version: current.version,
            title: candidate.title,
            goal: candidate.goal,
            start_date: candidate.start_date,
            end_date: candidate.end_date,
            team_availability: candidate.team_availability,
            capacity_unit: candidate.capacity_unit,
            capacity_limit: candidate.capacity_limit,
            implementation_plan: candidate.implementation_plan,
            definition_of_done: candidate.definition_of_done,
          })
        }

        const prevItemIds = prev.items.map(item => item.id)
        const nextItemIds = candidate.items.map(item => item.id)
        if (JSON.stringify(prevItemIds) !== JSON.stringify(nextItemIds)) {
          mutated = true
          current = await sprintsApi.replaceItems(projectId, candidate.id, {
            expected_version: current.version,
            backlog_item_ids: nextItemIds,
          })
        }

        result.push(current)
      }

      if (mutated) void refreshOverview()
      return result
    },
    debounceMs: 450,
    onUnauthorized: handleUnauthorized,
    mergeOnConflict: mergeSprintConflict,
  })

  const sprints = useMemo(() => {
    const backlogById = new Map(backlog.map(item => [item.id, item]))
    return sprintEditor.value.map(sprint => {
      const items = sprint.items.flatMap(row => {
        const item = backlogById.get(row.id)
        return item ? [item] : []
      })
      return { ...sprint, items, capacity_summary: computeSprintCapacity({ ...sprint, items }) }
    })
  }, [sprintEditor.value, backlog])

  const [teamReviews, setTeamReviews] = useState<TeamReviewOut[]>(initialData.reviews)
  const [reviewEdits, setReviewEdits] = useState<Record<string, TeamReviewOut>>({})
  const reviewsConfirmed = useRef<TeamReviewOut[]>(initialData.reviews)
  const reviewTimersRef = useRef(new Map<string, number>())
  const reviewPendingEditsRef = useRef(new Map<string, TeamReviewOut>())
  const [reviewConflict, setReviewConflict] = useState<{ id: string; pending: TeamReviewOut } | null>(null)
  const [teamReviewsError, setTeamReviewsError] = useState('')

  useEffect(() => {
    const timers = reviewTimersRef.current
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer)
      timers.clear()
      if (workspaceTimerRef.current !== null) {
        window.clearTimeout(workspaceTimerRef.current)
        workspaceTimerRef.current = null
      }
    }
  }, [])

  const [sprintsTab, setSprintsTab] = useState<SprintsSubtab>('plan')
  const [activeSprintId, setActiveSprintId] = useState<string | null>(() => {
    const savedId = initialWorkspace.activeSprintId
    return savedId && initialData.sprints.some(sprint => sprint.id === savedId)
      ? savedId
      : initialData.sprints[0]?.id ?? null
  })

  const [layout, dispatch] = useReducer(updateLayout, initialWorkspace.layout)
  const [stacked, setStacked] = useState(() => matchMedia(stackedPanels).matches)
  const [collapsed, setCollapsed] = useState(() =>
    initialData.workspace.revision === 0
      ? matchMedia(stackedPanels).matches
      : Boolean(initialWorkspace.collapsed),
  )
  const projectExpanded = true
  const [split, setSplit] = useState(initialWorkspace.split)
  const [menu, setMenu] = useState<PanelId | null>(null)
  const [menuPos, setMenuPos] = useState({ left: 8, originX: 18 })
  const [historyOpen, setHistoryOpen] = useState(initialWorkspace.historyOpen)
  const [tabLimitNotice, setTabLimitNotice] = useState(false)
  const [draggedTab, setDraggedTab] = useState<ToolId | null>(null)

  const [dialogs, setDialogs] = useState<DialogOut[]>(initialData.dialogs)
  const [dialogCache, setDialogCache] = useState<Record<string, Dialog>>(() =>
    initialData.activeDialog
      ? { [initialData.activeDialog.id]: dialogDetailToView(initialData.activeDialog) }
      : {},
  )
  const persistedDialogIdsRef = useRef(new Set(initialData.dialogs.map(dialog => dialog.id)))
  const pendingNewDialogIdRef = useRef<string | null>(null)
  const [activeDialogs, setActiveDialogs] = useState<DialogSelection>(initialWorkspace.activeDialogs)
  const [draft, setDraft] = useState('')
  const [materialIds, setMaterialIds] = useState<string[]>([])
  const [draftErrors, setDraftErrors] = useState<Record<string, string>>({})
  const [applyingDrafts, setApplyingDrafts] = useState<ReadonlySet<string>>(new Set())
  const [applyingModules, setApplyingModules] = useState<ReadonlySet<string>>(new Set())
  const draftLocks = useRef(new Set<string>())
  const moduleLocks = useRef(new Set<string>())
  const sendLock = useRef(false)
  const sendAbortRef = useRef<AbortController | null>(null)
  const [pendingDialog, setPendingDialog] = useState<string>()
  const [chatError, setChatError] = useState('')
  const [chatStatusNotice, setChatStatusNotice] = useState('')

  useEffect(() => {
    return () => {
      sendAbortRef.current?.abort()
    }
  }, [])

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
  const dialogScope = scope ?? 'general'
  const historyDialogs = dialogs
  const savedSelection = activeDialogs[dialogScope]
  const trainerDialogSummary =
    savedSelection === null
      ? undefined
      : dialogs.find(dialog => dialog.id === savedSelection) ??
        dialogs.find(dialog => stageMatchesModule(scope, dialog.module_type))
  const displayedDialogId = pendingDialog ?? trainerDialogSummary?.id
  const trainerDialog = displayedDialogId ? dialogCache[displayedDialogId] : undefined

  const selectedTool = layout.panels.find(panel => panel.id === layout.focused)?.active
  const tabsAtLimit = tabCount(layout) >= tabLimit

  const overviewVisible = visiblePanels.some(panel => panel.active === 'overview')
  const didMountOverviewRef = useRef(false)
  useEffect(() => {
    if (!didMountOverviewRef.current) {
      didMountOverviewRef.current = true
      return
    }
    if (overviewVisible) void refreshOverview()
  }, [overviewVisible, refreshOverview])

  // Ленивая догрузка выбранного диалога и дожимание run_status === 'running'
  const hasCachedActiveDialog = Boolean(displayedDialogId && dialogCache[displayedDialogId])
  useEffect(() => {
    const targetId = trainerDialogSummary?.id
    if (!targetId || hasCachedActiveDialog || !persistedDialogIdsRef.current.has(targetId)) return

    const controller = new AbortController()
    void (async () => {
      try {
        let detail = await trainerApi.getDialog(projectId, targetId, controller.signal)
        if (controller.signal.aborted) return
        setDialogCache(current => ({ ...current, [detail.id]: dialogDetailToView(detail) }))

        const lastTurn = detail.turns.at(-1)
        if (lastTurn?.run_status === 'running') {
          setChatStatusNotice('ИИ-тренер завершает ответ…')
          detail = await pollDialogUntilSettled(
            projectId,
            targetId,
            lastTurn.user_message.client_message_id,
            { signal: controller.signal },
          )
          if (controller.signal.aborted) return
          setDialogCache(current => ({ ...current, [detail.id]: dialogDetailToView(detail) }))
          setChatStatusNotice('')
        }
      } catch (error) {
        if (controller.signal.aborted) return
        setChatStatusNotice('')
        if (error instanceof ApiError && error.status === 401) return
        setChatError(errorMessage(error, 'Не удалось загрузить историю диалога.'))
      }
    })()

    return () => controller.abort()
  }, [projectId, trainerDialogSummary?.id, hasCachedActiveDialog])

  const enqueueRef = useRef(enqueue)
  enqueueRef.current = enqueue

  // Монотонная синхронизация просмотренных разделов теории (PUT /users/me/preferences)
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

  // Дебаунс-синхронизация раскладки рабочего пространства 320:3 (PUT /projects/{id}/workspace)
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
      void enqueueRef.current('workspace', async () => {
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
                details?.current_state && typeof details.current_state === 'object' && !Array.isArray(details.current_state)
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

              knownTrainerSeenRef.current = mergeMonotonicTools(
                knownTrainerSeenRef.current,
                freshSeen,
              )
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
              setWorkspaceError(errorMessage(retryError, 'Не удалось сохранить раскладку рабочего пространства.'))
              return
            }
          }
          if (error instanceof ApiError && error.status === 401) throw error
          setWorkspaceError(errorMessage(error, 'Не удалось сохранить раскладку рабочего пространства.'))
        }
      }).catch(() => undefined)
    }, 450)

    return () => {
      if (workspaceTimerRef.current !== null) {
        window.clearTimeout(workspaceTimerRef.current)
        workspaceTimerRef.current = null
      }
    }
  }, [projectId, layout, split, collapsed, projectExpanded, historyOpen, activeDialogs, activeSprintId, dialogScope])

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
    const alreadyOpen = layout.panels.some(item =>
      item.tabs.some(
        tab => tab === tool || (section && isTheoryTab(tab) && theorySection(layout, tab) === section),
      ),
    )
    setTabLimitNotice(tabsAtLimit && !alreadyOpen)
    dispatch({ type: 'open', tool, panel, section })
    setMenu(null)
  }

  function openTheory(panel?: PanelId) {
    const active = layout.panels.find(item => item.id === (panel ?? layout.focused))?.active
    const open =
      active && isTheoryTab(active)
        ? active
        : layout.panels.flatMap(item => item.tabs).find(isTheoryTab)
    openTool(open ?? 'theory-ikr', panel)
  }

  function tabLabel(tool: ToolId) {
    return isTheoryTab(tool) ? tools[theoryTab(theorySection(layout, tool))].label : tools[tool].label
  }

  async function saveMaterial(id: string | null, payload: MaterialCreate & MaterialUpdate) {
    if (id && Object.keys(payload).length === 0) return
    await enqueue('materials', async () => {
      const saved = id
        ? await materialsApi.updateMaterial(projectId, id, payload)
        : await materialsApi.createMaterial(projectId, payload)
      setMaterials(current => (id ? current.map(item => (item.id === id ? saved : item)) : [...current, saved]))
    })
  }

  async function addMember(email: string) {
    await enqueue('members', async () => {
      const member = await membersApi.addMember(projectId, { email })
      setMembers(current => [...current, member])
    })
  }

  async function removeMember(id: string) {
    await enqueue('members', async () => {
      await membersApi.removeMember(projectId, id)
      setMembers(current => current.filter(member => member.user_id !== id))
      if (id === profile.id) onProjects?.()
    })
  }

  async function persistTeamReview(next: TeamReviewOut, refreshConfirmed = false): Promise<TeamReviewOut> {
    try {
      return await enqueue('reviews', async () => {
        const baseList = refreshConfirmed
          ? await teamReviewsApi.list(projectId, unmountAbortRef.current?.signal)
          : reviewsConfirmed.current
        const existing = baseList.find(review => review.id === next.id)
        const payload = {
          kind: next.kind,
          sprint_id: next.sprint_id,
          review_date: next.review_date,
          summary: next.summary,
          items: next.items,
        }
        const saved = existing
          ? await teamReviewsApi.update(projectId, next.id, { ...payload, expected_version: existing.version })
          : await teamReviewsApi.create(projectId, payload)
        const latestBase = refreshConfirmed ? baseList : reviewsConfirmed.current
        reviewsConfirmed.current = latestBase.some(review => review.id === saved.id)
          ? latestBase.map(review => (review.id === saved.id ? saved : review))
          : [saved, ...latestBase]
        if (!mountedRef.current) return saved
        setTeamReviews(reviewsConfirmed.current)
        setReviewEdits(current => {
          if (current[next.id] !== next) return current
          const cleaned = { ...current }
          delete cleaned[next.id]
          return cleaned
        })
        setReviewConflict(prev => (prev?.id === next.id ? null : prev))
        setTeamReviewsError('')
        return saved
      })
    } catch (error) {
      if (mountedRef.current) {
        if (error instanceof ApiError && error.code === 'REVIEW_VERSION_CONFLICT') {
          setReviewConflict({ id: next.id, pending: next })
        }
        setTeamReviewsError(errorMessage(error, 'Не удалось сохранить встречу.'))
      }
      throw error
    }
  }

  function saveTeamReview(
    next: TeamReviewOut,
    optimistic = false,
    refreshConfirmed = false,
  ): Promise<TeamReviewOut> {
    if (!optimistic) {
      const timer = reviewTimersRef.current.get(next.id)
      if (timer !== undefined) {
        window.clearTimeout(timer)
        reviewTimersRef.current.delete(next.id)
      }
      reviewPendingEditsRef.current.delete(next.id)
      return persistTeamReview(next, refreshConfirmed)
    }

    setReviewEdits(current => ({ ...current, [next.id]: next }))
    reviewPendingEditsRef.current.set(next.id, next)
    const prevTimer = reviewTimersRef.current.get(next.id)
    if (prevTimer !== undefined) window.clearTimeout(prevTimer)

    const timer = window.setTimeout(() => {
      reviewTimersRef.current.delete(next.id)
      const pending = reviewPendingEditsRef.current.get(next.id)
      reviewPendingEditsRef.current.delete(next.id)
      if (!pending) return
      void persistTeamReview(pending, refreshConfirmed).catch(() => undefined)
    }, 450)
    reviewTimersRef.current.set(next.id, timer)
    return Promise.resolve(next)
  }

  async function flushReviews(): Promise<void> {
    const pendingEntries = Array.from(reviewPendingEditsRef.current.entries())
    for (const [id, timer] of reviewTimersRef.current.entries()) {
      window.clearTimeout(timer)
      reviewTimersRef.current.delete(id)
    }
    reviewPendingEditsRef.current.clear()
    await Promise.all(pendingEntries.map(([, review]) => persistTeamReview(review)))
  }

  const reviewConflictController = {
    conflict: reviewConflict !== null,
    reloadFromLatest: async () => {
      for (const timer of reviewTimersRef.current.values()) window.clearTimeout(timer)
      reviewTimersRef.current.clear()
      reviewPendingEditsRef.current.clear()
      try {
        await enqueue('reviews', async () => {
          const fresh = await teamReviewsApi.list(projectId, unmountAbortRef.current?.signal)
          reviewsConfirmed.current = fresh
          if (!mountedRef.current) return
          setTeamReviews(fresh)
          setReviewEdits({})
          setReviewConflict(null)
          setTeamReviewsError('')
        })
      } catch (error) {
        if (mountedRef.current) {
          setTeamReviewsError(errorMessage(error, 'Не удалось загрузить встречи команды.'))
        }
      }
    },
    overwriteConflict: async () => {
      const pending = reviewConflict?.pending
      if (!pending) return
      setReviewConflict(null)
      await saveTeamReview(pending, false, true)
    },
  }

  function updateBacklog(saved: BacklogListResponse) {
    setBacklogState(saved)
    setProject(previous => ({ ...previous, backlog_version: saved.backlog_version }))
    setBacklogError('')
  }

  async function mutateBacklog<T>(mutation: () => Promise<T>, listAfter?: (res: T) => BacklogListResponse | null): Promise<T> {
    try {
      return await enqueue('backlog', async () => {
        const result = await mutation()
        const nextList = listAfter?.(result) ?? (await backlogApi.list(projectId))
        updateBacklog(nextList)
        void refreshOverview()
        return result
      })
    } catch (error) {
      if (error instanceof ApiError && error.code === 'BACKLOG_VERSION_CONFLICT') {
        try {
          updateBacklog(await backlogApi.list(projectId))
        } catch {
          // Игнорируем вторичную ошибку обновления.
        }
      }
      setBacklogError(errorMessage(error, 'Не удалось сохранить бэклог.'))
      throw error
    }
  }

  async function createSprint() {
    await sprintEditor.flush()
    const current = sprintEditor.confirmed.current
    const number = Math.max(0, ...current.map(sprint => sprint.number)) + 1
    const created = await sprintsApi.create(projectId, {
      title: `Спринт ${number}`,
      team_availability: {
        members: members.map(member => ({ user_id: member.user_id, hours: 0 })),
        reserve_hours: 0,
        notes: '',
      },
      capacity_unit: 'hours',
      capacity_limit: 0,
    })
    sprintEditor.syncFromServer([...current, created])
    setActiveSprintId(created.id)
    void refreshOverview()
  }

  async function startSprint(sprintId: string) {
    await sprintEditor.flush()
    const updated = await sprintsApi.start(projectId, sprintId)
    sprintEditor.syncFromServer(
      sprintEditor.confirmed.current.map(sprint => (sprint.id === updated.id ? updated : sprint)),
    )
    void refreshOverview()
  }

  async function completeSprint(sprintId: string) {
    await sprintEditor.flush()
    const updated = await sprintsApi.complete(projectId, sprintId)
    sprintEditor.syncFromServer(
      sprintEditor.confirmed.current.map(sprint => (sprint.id === updated.id ? updated : sprint)),
    )
    void refreshOverview()
  }

  async function flushTargetBeforeDraft(draftItem: DraftOut): Promise<void> {
    switch (draftItem.target_kind) {
      case 'sprint':
        await sprintEditor.flush()
        return
      case 'team_review':
        await flushReviews()
        return
      case 'artifact':
        switch (draftItem.artifact_type) {
          case 'ikr':
            await ikrEditor.flush()
            return
          case 'smarter':
            await smarterEditor.flush()
            return
          case 'research_plan':
            await researchEditor.flush()
            return
          case 'research_analysis':
            await analysisEditor.flush()
            return
          case 'canvas':
            await canvasEditor.flush()
            return
          case 'story_map':
            await storyMapEditor.flush()
            return
        }
    }
  }

  async function syncTargetAfterDraft(draftItem: DraftOut): Promise<void> {
    switch (draftItem.target_kind) {
      case 'backlog': {
        updateBacklog(await backlogApi.list(projectId))
        return
      }
      case 'sprint': {
        await sprintEditor.reloadFromLatest()
        const freshSprints = sprintEditor.confirmed.current
        if (draftItem.target_id && freshSprints.some(sprint => sprint.id === draftItem.target_id)) {
          setActiveSprintId(draftItem.target_id)
        } else if (freshSprints.length > 0) {
          setActiveSprintId(freshSprints[freshSprints.length - 1].id)
        }
        return
      }
      case 'team_review': {
        await enqueue('reviews', async () => {
          const freshReviews = await teamReviewsApi.list(projectId, unmountAbortRef.current?.signal)
          reviewsConfirmed.current = freshReviews
          if (!mountedRef.current) return
          setTeamReviews(freshReviews)
          setReviewEdits({})
          setReviewConflict(null)
          setTeamReviewsError('')
          setSprintsTab('reviews')
        })
        return
      }
      case 'artifact':
        switch (draftItem.artifact_type) {
          case 'ikr':
            await ikrEditor.reloadFromLatest()
            return
          case 'smarter':
            await smarterEditor.reloadFromLatest()
            return
          case 'research_plan':
            await researchEditor.reloadFromLatest()
            return
          case 'research_analysis':
            await analysisEditor.reloadFromLatest()
            setResearchTab('analysis')
            return
          case 'canvas':
            await canvasEditor.reloadFromLatest()
            return
          case 'story_map':
            await storyMapEditor.reloadFromLatest()
            return
        }
    }
  }

  async function refreshDialogSilently(dialogId: string): Promise<void> {
    try {
      const fresh = await trainerApi.getDialog(projectId, dialogId, unmountAbortRef.current?.signal)
      if (!mountedRef.current) return
      setDialogCache(current => ({ ...current, [fresh.id]: dialogDetailToView(fresh) }))
    } catch {
      // Игнорируем ошибку фонового обновления диалога.
    }
  }

  async function applyDraft(dialogId: string, draftItem: DraftOut, rationale?: string) {
    const mod = draftPanelModule(draftItem)
    if (draftItem.status !== 'pending' || draftLocks.current.has(draftItem.id) || moduleLocks.current.has(mod)) {
      return
    }
    draftLocks.current.add(draftItem.id)
    moduleLocks.current.add(mod)
    setApplyingDrafts(new Set(draftLocks.current))
    setApplyingModules(new Set(moduleLocks.current))
    setDraftErrors(current => ({ ...current, [draftItem.id]: '' }))

    try {
      await flushTargetBeforeDraft(draftItem)
      const applied = await trainerApi.applyDraft(projectId, draftItem.id, rationale)
      setDialogCache(current => {
        const existing = current[dialogId]
        if (!existing) return current
        return {
          ...current,
          [dialogId]: updateDraftInDialog(existing, draftItem.id, 'applied', applied.rationale ?? null),
        }
      })
      await syncTargetAfterDraft(draftItem)
      void refreshOverview()
    } catch (error) {
      setDraftErrors(current => ({
        ...current,
        [draftItem.id]: errorMessage(error, 'Не удалось применить черновик. Попробуйте ещё раз.'),
      }))
      void refreshDialogSilently(dialogId)
    } finally {
      draftLocks.current.delete(draftItem.id)
      moduleLocks.current.delete(mod)
      setApplyingDrafts(new Set(draftLocks.current))
      setApplyingModules(new Set(moduleLocks.current))
    }
  }

  async function dismissDraft(dialogId: string, draftItem: DraftOut) {
    const mod = draftPanelModule(draftItem)
    if (draftItem.status !== 'pending' || draftLocks.current.has(draftItem.id) || moduleLocks.current.has(mod)) {
      return
    }
    draftLocks.current.add(draftItem.id)
    moduleLocks.current.add(mod)
    setApplyingDrafts(new Set(draftLocks.current))
    setApplyingModules(new Set(moduleLocks.current))
    setDraftErrors(current => ({ ...current, [draftItem.id]: '' }))

    try {
      await trainerApi.dismissDraft(projectId, draftItem.id)
      setDialogCache(current => {
        const existing = current[dialogId]
        if (!existing) return current
        return {
          ...current,
          [dialogId]: updateDraftInDialog(existing, draftItem.id, 'dismissed'),
        }
      })
    } catch (error) {
      setDraftErrors(current => ({
        ...current,
        [draftItem.id]: errorMessage(error, 'Не удалось отклонить черновик. Попробуйте ещё раз.'),
      }))
      void refreshDialogSilently(dialogId)
    } finally {
      draftLocks.current.delete(draftItem.id)
      moduleLocks.current.delete(mod)
      setApplyingDrafts(new Set(draftLocks.current))
      setApplyingModules(new Set(moduleLocks.current))
    }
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
    setMenu(current => (current === panel ? null : panel))
  }

  function selectDialog(id?: string) {
    if (sendLock.current) {
      sendAbortRef.current?.abort()
      sendAbortRef.current = null
      sendLock.current = false
      setPendingDialog(undefined)
    }
    pendingNewDialogIdRef.current = null
    setActiveDialogs(current => ({ ...current, [dialogScope]: id ?? null }))
    setDraft('')
    setMaterialIds([])
    setChatError('')
    setChatStatusNotice('')
    if (trainerChat.current && getComputedStyle(trainerChat.current).display === 'none') {
      setHistoryOpen(false)
      requestAnimationFrame(() =>
        trainerChat.current?.querySelector<HTMLTextAreaElement>('.trainer-input')?.focus(),
      )
    }
  }

  function closeHistory() {
    setHistoryOpen(false)
    requestAnimationFrame(() => historyHandle.current?.focus())
  }

  async function send(text: string, _topic?: PromptId) {
    const content = text.trim()
    if (sendLock.current || content.length < 1 || content.length > 4000 || materialIds.length > 20) return

    const isFirst =
      !trainerDialogSummary || !persistedDialogIdsRef.current.has(trainerDialogSummary.id)
    const targetDialogId =
      !isFirst && trainerDialogSummary
        ? trainerDialogSummary.id
        : (pendingNewDialogIdRef.current ??= crypto.randomUUID())

    const confirmedSprints = sprintEditor.confirmed.current
    const targetSprint =
      confirmedSprints.find(sprint => sprint.id === activeSprintId) ?? confirmedSprints[0]
    const sentMaterialIds = [...materialIds]
    const clientMessageId = crypto.randomUUID()

    const basePayload: SendMessageRequest = {
      client_message_id: clientMessageId,
      content,
      mode: trainerMode,
      active_field: trainerMode === 'smarter' ? smarterEditor.value.expanded : null,
      target_id: trainerMode === 'sprint' ? targetSprint?.id ?? null : null,
      material_ids: sentMaterialIds,
    }
    const payload: SendMessageRequest | FirstMessageRequest = isFirst
      ? {
          ...basePayload,
          dialog_id: targetDialogId,
          title: content.slice(0, 80),
          module_type: trainerMode === 'general' ? null : trainerMode,
        }
      : basePayload

    const optimisticMessage: Message = {
      id: clientMessageId,
      role: 'user',
      author_name: profile.name,
      mode: basePayload.mode,
      text: basePayload.content,
      material_ids: sentMaterialIds,
      client_message_id: clientMessageId,
    }

    setDialogCache(current => {
      const existing = current[targetDialogId] ?? {
        id: targetDialogId,
        title: content.slice(0, 80),
        scope,
        module_type: trainerMode === 'general' ? null : trainerMode,
        messages: [],
      }
      return {
        ...current,
        [targetDialogId]: {
          ...existing,
          messages: [...existing.messages, optimisticMessage],
        },
      }
    })

    const controller = new AbortController()
    sendAbortRef.current?.abort()
    sendAbortRef.current = controller

    sendLock.current = true
    setPendingDialog(targetDialogId)
    setChatError('')
    setChatStatusNotice('')

    try {
      const detail = await enqueue('send', () =>
        sendTurnWithRecovery({
          projectId,
          dialogId: targetDialogId,
          isFirst,
          payload,
          signal: controller.signal,
          onStatus: message => {
            if (!controller.signal.aborted) setChatStatusNotice(message)
          },
        }),
      )
      if (controller.signal.aborted) return

      const view = dialogDetailToView(detail)
      setDialogCache(current => ({ ...current, [detail.id]: view }))
      persistedDialogIdsRef.current.add(detail.id)
      if (isFirst) pendingNewDialogIdRef.current = null

      const nowIso = new Date().toISOString()
      setDialogs(current => {
        const existingSummary = current.find(dialog => dialog.id === detail.id)
        const summary: DialogOut = existingSummary
          ? {
              ...existingSummary,
              title: detail.title,
              module_type: detail.module_type,
              last_activity_at: nowIso,
              updated_at: nowIso,
            }
          : {
              id: detail.id,
              project_id: projectId,
              title: detail.title,
              module_type: detail.module_type,
              last_activity_at: nowIso,
              created_at: nowIso,
              updated_at: nowIso,
            }
        return [summary, ...current.filter(dialog => dialog.id !== detail.id)]
      })

      setActiveDialogs(previous => {
        const resolvedScope = dialogModuleToScope(detail.module_type)
        if (resolvedScope === dialogScope) {
          return previous[dialogScope] === savedSelection ? { ...previous, [dialogScope]: detail.id } : previous
        }
        return { ...previous, [resolvedScope]: detail.id }
      })
      setDraft(previous => (previous === text ? '' : previous))
      setMaterialIds(previous =>
        previous.length === sentMaterialIds.length &&
        previous.every((code, index) => code === sentMaterialIds[index])
          ? []
          : previous,
      )

      const matchingTurn =
        detail.turns.find(turn => turn.user_message.client_message_id === clientMessageId) ??
        detail.turns.at(-1)
      if (matchingTurn?.run_status === 'failed') {
        setChatError('ИИ-тренер не смог завершить ответ. Попробуйте отправить сообщение ещё раз.')
      }
    } catch (error) {
      if (controller.signal.aborted) return
      setDialogCache(current => {
        const existing = current[targetDialogId]
        if (!existing) return current
        const remaining = existing.messages.filter(msg => msg.id !== clientMessageId)
        if (remaining.length === 0 && !persistedDialogIdsRef.current.has(targetDialogId)) {
          const next = { ...current }
          delete next[targetDialogId]
          return next
        }
        return { ...current, [targetDialogId]: { ...existing, messages: remaining } }
      })
      setChatError(
        error instanceof ApiError && error.code === 'LLM_CONTEXT_TOO_LARGE'
          ? 'Контекст слишком велик для модели. Уменьшите текст сообщения или открепите часть материалов.'
          : errorMessage(error, 'Не удалось получить ответ. Отправьте сообщение ещё раз.'),
      )
    } finally {
      sendLock.current = false
      if (sendAbortRef.current === controller) sendAbortRef.current = null
      setPendingDialog(undefined)
      setChatStatusNotice('')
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
        onClick={() => (theory ? openTheory() : openTool(tool))}
      >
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
        <button
          type="button"
          className="workspace-sidebar-handle"
          aria-label={collapsed ? 'Развернуть меню' : 'Свернуть меню'}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(current => !current)}
        >
          {collapsed ? '›' : '‹'}
        </button>
        <div className="workspace-project-bar">
          <ProjectSwitcher
            currentProject={project}
            collapsed={collapsed}
            onLoadProjects={() => projectApi.listProjects()}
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
              <div
                className="workspace-panel-slot"
                key={panel.id}
                ref={node => {
                  slotRefs.current[index] = node
                }}
                style={visiblePanels.length === 2 ? { flex: index === 0 ? split : 100 - split } : undefined}
              >
                {index === 1 && (
                  <div
                    className="workspace-divider"
                    role="separator"
                    tabIndex={0}
                    aria-label="Размер панелей"
                    aria-orientation={stacked ? 'horizontal' : 'vertical'}
                    aria-valuemin={25}
                    aria-valuemax={75}
                    aria-valuenow={Math.round(split)}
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
                    }}
                  />
                )}
                <section
                  className={draggedTab ? 'workspace-panel workspace-panel--drop' : 'workspace-panel'}
                  aria-label={panel.id === 'left' ? 'Первая панель' : 'Вторая панель'}
                  onPointerDown={() => dispatch({ type: 'focus', panel: panel.id })}
                  onFocusCapture={() => dispatch({ type: 'focus', panel: panel.id })}
                  onDragOver={allowDrop}
                  onDrop={event => dropTab(event, panel.id)}
                >
                  <div className="workspace-toolbar">
                    <div className="workspace-tab-strip">
                      <div className="workspace-tabs" role="tablist" aria-label="Вкладки панели">
                        {panel.tabs.map(tool => (
                          <div
                            key={tool}
                            title={tabLabel(tool)}
                            className={[
                              'workspace-tab',
                              panel.active === tool ? 'workspace-tab--active' : '',
                              draggedTab === tool ? 'workspace-tab--dragging' : '',
                            ]
                              .filter(Boolean)
                              .join(' ')}
                            draggable
                            onDragStart={event => {
                              event.dataTransfer.setData(tabTransferType, tool)
                              event.dataTransfer.effectAllowed = 'move'
                              setDraggedTab(tool)
                            }}
                            onDragEnd={() => setDraggedTab(null)}
                            onDragOver={allowDrop}
                            onDrop={event => dropTab(event, panel.id, tool)}
                          >
                            <button
                              type="button"
                              role="tab"
                              id={`tab-${panel.id}-${tool}`}
                              aria-selected={panel.active === tool}
                              aria-controls={`panel-${panel.id}`}
                              onClick={() => openTool(tool, panel.id)}
                              aria-keyshortcuts={
                                other ? (panel.id === 'left' ? 'Alt+ArrowRight' : 'Alt+ArrowLeft') : undefined
                              }
                              onKeyDown={event => {
                                const direction = panel.id === 'left' ? 'ArrowRight' : 'ArrowLeft'
                                if (other && event.altKey && event.key === direction) {
                                  event.preventDefault()
                                  dispatch({ type: 'move', panel: other.id, tool })
                                }
                              }}
                            >
                              <Icon
                                name={!isTheoryTab(tool) && tool !== 'trainer' ? `${tool}-tab` : tools[tool].icon}
                              />
                              <span>{tabLabel(tool)}</span>
                            </button>
                            <IconButton
                              icon="close"
                              label={`Закрыть вкладку «${tabLabel(tool)}»`}
                              onClick={() => dispatch({ type: 'close-tab', panel: panel.id, tool })}
                            />
                          </div>
                        ))}
                      </div>
                      <div className="workspace-add-tab">
                        <IconButton
                          icon="plus"
                          label="Новая вкладка"
                          aria-haspopup="menu"
                          aria-expanded={menu === panel.id}
                          onClick={event => toggleMenu(panel.id, event.currentTarget)}
                        />
                      </div>
                    </div>
                    <div className="workspace-toolbar-actions">
                      {other ? (
                        <>
                          <IconButton
                            icon={layout.maximized ? 'minimize' : 'maximize'}
                            label={layout.maximized ? 'Восстановить панели' : 'Развернуть панель'}
                            onClick={() => dispatch({ type: 'maximize', panel: panel.id })}
                          />
                          <IconButton
                            icon="panel-close"
                            label="Закрыть панель"
                            onClick={() => {
                              setMenu(null)
                              dispatch({ type: 'close-panel', panel: panel.id })
                            }}
                          />
                        </>
                      ) : (
                        <IconButton
                          icon="split"
                          label="Разделить рабочую область"
                          onClick={() => {
                            setMenu(null)
                            dispatch({ type: 'split', panel: panel.id })
                          }}
                        />
                      )}
                    </div>
                  </div>
                  {menu === panel.id && (
                    <div
                      ref={menuRef}
                      className="workspace-menu"
                      role="menu"
                      aria-label="Открыть инструмент"
                      style={{ left: `${menuPos.left}px`, transformOrigin: `${menuPos.originX}px top` }}
                    >
                      {pickerToolIds.map(tool => (
                        <button
                          key={tool}
                          type="button"
                          role="menuitem"
                          onClick={() =>
                            isTheoryTab(tool) ? openTheory(panel.id) : openTool(tool, panel.id)
                          }
                        >
                          <span aria-hidden="true">
                            <Icon name={`picker-${isTheoryTab(tool) ? 'materials' : tool}`} />
                          </span>
                          {isTheoryTab(tool) ? 'Теория' : tools[tool].label}
                        </button>
                      ))}
                    </div>
                  )}
                  <div
                    className="workspace-panel-content"
                    id={`panel-${panel.id}`}
                    inert={Boolean(panel.active && applyingModules.has(panel.active))}
                    role={panel.active ? 'tabpanel' : undefined}
                    aria-labelledby={panel.active ? `tab-${panel.id}-${panel.active}` : undefined}
                    onPointerDown={() => setMenu(null)}
                  >
                    {panel.active === 'trainer' ? (
                      <div className={historyOpen ? 'trainer-region trainer-region--with-history' : 'trainer-region'}>
                        {historyOpen ? (
                          <button
                            ref={historyClose}
                            type="button"
                            className="trainer-history-handle trainer-history-handle--close"
                            aria-label="Закрыть историю"
                            aria-expanded="true"
                            aria-controls="trainer-history"
                            onClick={closeHistory}
                          >
                            ‹
                          </button>
                        ) : (
                          <button
                            ref={historyHandle}
                            type="button"
                            className="trainer-history-handle"
                            aria-label="Открыть историю диалогов"
                            aria-expanded="false"
                            aria-controls="trainer-history"
                            onClick={() => {
                              setHistoryOpen(true)
                              requestAnimationFrame(() => historyClose.current?.focus())
                            }}
                          >
                            ›
                          </button>
                        )}
                        <div className="trainer-history-drawer" inert={!historyOpen}>
                          <aside
                            className="trainer-history"
                            id="trainer-history"
                            aria-labelledby="trainer-history-title"
                            onKeyDown={event => {
                              if (event.key === 'Escape') closeHistory()
                            }}
                          >
                            <header className="trainer-history-header">
                              <h2 id="trainer-history-title">Диалоги</h2>
                              <IconButton
                                icon="new-dialog"
                                label="Новый диалог"
                                onClick={() => selectDialog()}
                              />
                            </header>
                            <ul className="trainer-history-list">
                              {historyDialogs.map(dialog => (
                                <li key={dialog.id}>
                                  <button
                                    type="button"
                                    title={dialog.title}
                                    aria-current={trainerDialogSummary?.id === dialog.id ? 'true' : undefined}
                                    onClick={() => selectDialog(dialog.id)}
                                  >
                                    {dialog.title}
                                  </button>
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
                            statusNotice={chatStatusNotice}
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
                    ) : panel.active === 'overview' ? (
                      <ProjectOverview
                        project={project}
                        members={members}
                        overview={overview}
                        onOpenTeam={() => setTeamModalOpen(true)}
                        onOpen={tool => openTool(tool, panel.id)}
                        onOpenTrainer={() => openTool('trainer', panel.id)}
                        onSave={async next => {
                          await enqueue('project', async () => {
                            const updated = await projectApi.updateProject(projectId, next)
                            setProject(updated)
                            onProjectUpdated?.(updated)
                            void refreshOverview()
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
                        <Smarter
                          value={smarterEditor.value}
                          onChange={smarterEditor.change}
                          error={smarterEditor.error}
                        />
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
                        <Canvas
                          value={canvasEditor.value}
                          onChange={canvasEditor.change}
                          error={canvasEditor.error}
                        />
                      </>
                    ) : panel.active === 'stories' ? (
                      <>
                        {conflictActions(storyMapEditor)}
                        <StoryMap
                          value={storyMapEditor.value}
                          onChange={storyMapEditor.change}
                          error={storyMapEditor.error}
                        />
                      </>
                    ) : panel.active === 'backlog' ? (
                      <Backlog
                        items={backlog}
                        members={members}
                        backlogVersion={backlogState.backlog_version}
                        onCreate={data => mutateBacklog(() => backlogApi.create(projectId, data))}
                        onUpdate={(id, data) => mutateBacklog(() => backlogApi.update(projectId, id, data))}
                        onDelete={id => mutateBacklog(() => backlogApi.remove(projectId, id))}
                        onReorder={async request => {
                          await mutateBacklog(
                            () => backlogApi.reorder(projectId, request),
                            list => list,
                          )
                        }}
                        onLoadAgentBrief={itemId => backlogApi.agentBrief(projectId, itemId)}
                        error={backlogError}
                      />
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
                          onStartSprint={startSprint}
                          onCompleteSprint={completeSprint}
                          error={sprintEditor.error}
                          activeTab={sprintsTab}
                          onTabChange={setSprintsTab}
                          reviews={teamReviews.map(review => reviewEdits[review.id] ?? review)}
                          onChangeReviews={saveTeamReview}
                          reviewsError={teamReviewsError}
                        />
                      </>
                    ) : panel.active && isTheoryTab(panel.active) ? (
                      <Theory
                        key={panel.active}
                        section={theorySection(layout, panel.active)}
                        scrollTop={layout.theoryScroll[panel.active]}
                        onPosition={(section, scrollTop) => {
                          const tool = panel.active
                          if (tool && isTheoryTab(tool)) {
                            dispatch({ type: 'theory-section', tool, section, scrollTop })
                          }
                        }}
                        onOpenTab={section => openTool(theoryTab(section), panel.id, section)}
                      />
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
        {tabLimitNotice && tabsAtLimit && (
          <p className="workspace-tab-limit" role="status">
            Открыто 10 вкладок. Закройте одну, чтобы открыть новую.
          </p>
        )}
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
