import { useEffect, useMemo, useReducer, useRef, useState, type DragEvent, type PointerEvent } from 'react'
import type { Profile } from '../api/mockAccount'
import { projectApi, type Project } from '../api/mockProject'
import { trainerApi, type Dialog, type Message } from '../api/mockTrainer'
import { AppHeader, SkipLink } from '../ui'
import { Icon, IconButton } from './Icon'
import { isTheoryTab, stageIds, tabCount, tabLimit, theorySection, theoryTab, updateLayout,
  type PanelId, type StageId, type ToolId } from './panels'
import { groups, pickerToolIds, toolIds, tools } from './tools'
import { Trainer, type PromptId } from './Trainer'
import { ProjectOverview } from './ProjectOverview'
import { Ikr } from './Ikr'
import { ikrApi, type Ikr as IkrValue } from '../api/mockIkr'
import { smarterApi, type CriterionId, type SmarterDraft } from '../api/mockSmarter'
import { Smarter } from './Smarter'
import { Research, type ResearchSubtab } from './Research'
import { researchApi, type Hypothesis, type ResearchPlan } from '../api/mockResearch'
import { materialsApi, researchAnalysisApi } from '../api/mockResearchMaterials'
import { Theory } from './Theory'
import { Canvas } from './Canvas'
import { canvasApi, CANVAS_BLOCK_KEYS } from '../api/mockCanvas'
import { StoryMap } from './StoryMap'
import { storyMapApi, isValidStoryMapData } from '../api/mockStoryMap'
import { Backlog } from './Backlog'
import { backlogApi } from '../api/mockBacklog'
import { MAX_PROJECT_MEMBERS, membersApi } from '../api/mockMembers'
import { Sprints, type SprintsSubtab } from './Sprints'
import { computeSprintCapacity, createSprintDraft, sprintsApi } from '../api/mockSprints'
import { createTeamReviewDraft, teamReviewsApi } from '../api/mockTeamReviews'
import { TeamMembersModal } from './TeamMembersModal'
import type {
  BacklogDraftPatch,
  BacklogItemOut,
  CanvasData,
  CanvasItem,
  DraftOut,
  MaterialOut,
  ProjectMemberOut,
  ResearchAnalysisData,
  SprintDetailOut,
  SprintDraftPatch,
  StoryMapData,
  TeamReviewDraftPatch,
  TeamReviewOut,
  TrainerMode,
} from '../api/types'
import { readWorkspace, saveWorkspace, type DialogSelection } from './workspaceStorage'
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
  const [materials, setMaterials] = useState<MaterialOut[]>(() => materialsApi.read(profile.email))
  const [materialsError, setMaterialsError] = useState(false)
  const [researchAnalysis, setResearchAnalysis] = useState<ResearchAnalysisData>(() =>
    researchAnalysisApi.read(profile.email),
  )
  const [researchAnalysisError, setResearchAnalysisError] = useState(false)
  const [researchTab, setResearchTab] = useState<ResearchSubtab>('plan')
  const [canvas, setCanvas] = useState(() => canvasApi.read(profile.email))
  const [canvasError, setCanvasError] = useState(false)
  const [storyMap, setStoryMap] = useState(() => storyMapApi.read(profile.email))
  const [storyMapError, setStoryMapError] = useState(false)
  const [backlog, setBacklog] = useState(() => backlogApi.read(profile.email))
  const [backlogError, setBacklogError] = useState(false)
  const [members, setMembers] = useState<ProjectMemberOut[]>(() => membersApi.read(profile.email))
  const [membersError, setMembersError] = useState(false)
  const [teamModalOpen, setTeamModalOpen] = useState(false)
  const [initialWorkspace] = useState(() => readWorkspace(profile.email))
  const [sprints, setSprints] = useState(() => sprintsApi.read(profile.email))
  const [sprintsError, setSprintsError] = useState(false)
  const [teamReviews, setTeamReviews] = useState<TeamReviewOut[]>(() =>
    teamReviewsApi.read(profile.email),
  )
  const [teamReviewsError, setTeamReviewsError] = useState(false)
  const [sprintsTab, setSprintsTab] = useState<SprintsSubtab>('plan')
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
  const [menuPos, setMenuPos] = useState({ left: 8, originX: 18 })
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
  const slotRefs = useRef<[HTMLDivElement | null, HTMLDivElement | null]>([null, null])
  const dragSplitRef = useRef<number | null>(null)
  const trainerChat = useRef<HTMLDivElement>(null)
  const historyHandle = useRef<HTMLButtonElement>(null)
  const historyClose = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null)
  const visiblePanels = layout.panels.filter(panel => !layout.maximized || panel.id === layout.maximized)
  const smarterDemo = useMemo(() => trainerApi.smarterDemo(project.name), [project.name])
  const researchDemo = useMemo(trainerApi.researchDemo, [])
  const trainerPanel = layout.panels.find(panel => panel.active === 'trainer')
  const editor = layout.panels.find(panel => panel.id !== trainerPanel?.id)?.active
  const context = editor && isTheoryTab(editor) ? theorySection(layout, editor) : editor
  const scope = layout.panels.length === 1 && trainerPanel ? layout.trainerStage : stageIds.find(stage => stage === context)
  const trainerMode = scopeToTrainerMode(scope, researchTab, sprintsTab)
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
    for (const panel of layout.panels) {
      if (!panel.active) continue
      const tabButton = document.getElementById(`tab-${panel.id}-${panel.active}`)
      tabButton?.closest('.workspace-tab')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
    }
  }, [layout.panels])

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

  function saveResearch(next: ResearchPlan) {
    setResearch(next)
    try {
      researchApi.save(profile.email, next)
      setResearchError(false)
    } catch {
      setResearchError(true)
    }
  }

  function saveMaterials(next: MaterialOut[]) {
    setMaterials(next)
    try {
      materialsApi.save(profile.email, next)
      setMaterialsError(false)
    } catch {
      setMaterialsError(true)
    }
  }

  function saveResearchAnalysis(next: ResearchAnalysisData) {
    setResearchAnalysis(next)
    try {
      researchAnalysisApi.save(profile.email, next)
      setResearchAnalysisError(false)
    } catch {
      setResearchAnalysisError(true)
    }
  }

  function saveMembers(next: ProjectMemberOut[]) {
    setMembers(next)
    try {
      membersApi.save(profile.email, next)
      setMembersError(false)
    } catch {
      setMembersError(true)
    }
  }

  function saveTeamReviews(next: TeamReviewOut[]) {
    setTeamReviews(next)
    try {
      teamReviewsApi.save(profile.email, next)
      setTeamReviewsError(false)
    } catch {
      setTeamReviewsError(true)
    }
  }

  function updateDialogDraftStatus(
    dialogId: string,
    draftId: string,
    status: 'applied' | 'dismissed',
    rationale?: string,
  ) {
    setDialogs(existing => {
      const targetDialog =
        existing.find(dialog => dialog.id === dialogId) ??
        historyDialogs.find(dialog => dialog.id === dialogId)
      if (!targetDialog) return existing
      const updatedDialog: Dialog = {
        ...targetDialog,
        messages: targetDialog.messages.map(msg =>
          msg.draft?.id === draftId
            ? {
                ...msg,
                draft: { ...msg.draft, status },
                applied_rationale:
                  status === 'applied' ? (rationale ?? msg.applied_rationale ?? null) : msg.applied_rationale,
              }
            : msg,
        ),
      }
      const existsInStored = existing.some(dialog => dialog.id === dialogId)
      return existsInStored
        ? existing.map(dialog => (dialog.id === dialogId ? updatedDialog : dialog))
        : [updatedDialog, ...existing]
    })
  }

  function applyResearch(proposal: Hypothesis) {
    const exists = research.hypotheses.some(row => row.id === proposal.id)
    const hypotheses = exists
      ? research.hypotheses.map(row => (row.id === proposal.id ? proposal : row))
      : [...research.hypotheses, proposal]
    saveResearch({ ...research, hypotheses, expanded: proposal.id })
  }

  function applyDraft(dialogId: string, draftItem: DraftOut, rationale?: string) {
    const patch = draftItem.patch as Record<string, unknown>

    if (draftItem.target_kind === 'backlog') {
      const backlogPatch = patch as unknown as BacklogDraftPatch
      if (Array.isArray(backlogPatch.items)) {
        const now = new Date().toISOString()
        let nextBacklog = [...backlog]
        for (const entry of backlogPatch.items) {
          if (entry.id && nextBacklog.some(existing => existing.id === entry.id)) {
            nextBacklog = nextBacklog.map(existing =>
              existing.id === entry.id
                ? {
                    ...existing,
                    title: entry.title,
                    item_type: entry.item_type ?? existing.item_type,
                    priority: entry.priority ?? existing.priority,
                    status: entry.status ?? existing.status,
                    epic: entry.epic ?? existing.epic,
                    assignee_user_id: entry.assignee_user_id ?? existing.assignee_user_id,
                    executor: entry.executor ?? existing.executor,
                    executor_reason: entry.executor_reason ?? existing.executor_reason,
                    estimate_hours:
                      entry.estimate_hours !== undefined ? entry.estimate_hours : existing.estimate_hours,
                    story_points:
                      entry.story_points !== undefined ? entry.story_points : existing.story_points,
                    acceptance_criteria: entry.acceptance_criteria ?? existing.acceptance_criteria,
                    version: existing.version + 1,
                    updated_at: now,
                  }
                : existing,
            )
          } else {
            const created: BacklogItemOut = {
              id: `bl-${crypto.randomUUID().slice(0, 8)}`,
              project_id: nextBacklog[0]?.project_id ?? 'demo-project',
              title: entry.title,
              item_type: entry.item_type ?? 'task',
              priority: entry.priority ?? 'medium',
              status: entry.status ?? 'todo',
              epic: entry.epic ?? '',
              assignee_user_id: entry.assignee_user_id ?? null,
              executor: entry.executor ?? 'human',
              executor_reason: entry.executor_reason ?? '',
              estimate_hours: entry.estimate_hours ?? null,
              story_points: entry.story_points ?? null,
              acceptance_criteria: Array.isArray(entry.acceptance_criteria)
                ? entry.acceptance_criteria
                : [],
              position: nextBacklog.length,
              version: 1,
              created_at: now,
              updated_at: now,
            }
            nextBacklog = [...nextBacklog, created]
          }
        }
        saveBacklog(nextBacklog)
      }
    } else if (draftItem.target_kind === 'sprint') {
      const sprintPatch = patch as unknown as SprintDraftPatch
      const itemMap = new Map(backlog.map(item => [item.id, item]))
      const targetSprint =
        sprints.find(sprint => sprint.id === (draftItem.target_id ?? activeSprintId)) ?? sprints[0]
      if (targetSprint) {
        const nextItems = Array.isArray(sprintPatch.backlog_item_ids) && sprintPatch.backlog_item_ids.length
          ? sprintPatch.backlog_item_ids
              .map(id => itemMap.get(id))
              .filter((item): item is BacklogItemOut => Boolean(item))
          : targetSprint.items
        const nextUnit = sprintPatch.capacity_unit ?? targetSprint.capacity_unit
        const nextAvailability = sprintPatch.team_availability ?? targetSprint.team_availability
        const nextLimit = sprintPatch.capacity_limit ?? targetSprint.capacity_limit
        saveSprints(
          sprints.map(sprint =>
            sprint.id === targetSprint.id
              ? {
                  ...sprint,
                  title: sprintPatch.sprint_title || sprint.title,
                  goal: sprintPatch.goal ?? sprint.goal,
                  start_date: sprintPatch.start_date ?? sprint.start_date,
                  end_date: sprintPatch.end_date ?? sprint.end_date,
                  team_availability: nextAvailability,
                  capacity_unit: nextUnit,
                  capacity_limit: nextLimit,
                  implementation_plan: sprintPatch.implementation_plan ?? sprint.implementation_plan,
                  definition_of_done: sprintPatch.definition_of_done ?? sprint.definition_of_done,
                  items: nextItems,
                  capacity_summary: computeSprintCapacity({
                    capacity_unit: nextUnit,
                    capacity_limit: nextLimit,
                    team_availability: nextAvailability,
                    items: nextItems,
                  }),
                  updated_at: new Date().toISOString(),
                }
              : sprint,
          ),
        )
      } else {
        const created = createSprintDraft(1, members)
        saveSprints([{ ...created, title: sprintPatch.sprint_title || created.title, goal: sprintPatch.goal || '' }])
        setActiveSprintId(created.id)
      }
    } else if (draftItem.target_kind === 'team_review') {
      const reviewPatch = patch as unknown as TeamReviewDraftPatch
      const base = createTeamReviewDraft(
        reviewPatch.kind ?? 'retro',
        reviewPatch.sprint_id ?? activeSprintId ?? sprints[0]?.id ?? null,
      )
      const created: TeamReviewOut = {
        ...base,
        review_date: reviewPatch.review_date || base.review_date,
        summary: reviewPatch.summary ?? '',
        items: reviewPatch.items ?? base.items,
      }
      saveTeamReviews([created, ...teamReviews])
      setSprintsTab('reviews')
    } else if (draftItem.artifact_type === 'smarter') {
      const nextCriteria = { ...smarter.criteria }
      let expanded = smarter.expanded
      const fieldMap: Array<[string, CriterionId]> = [
        ['specific', 'specific'],
        ['measurable', 'measurable'],
        ['achievable', 'achievable'],
        ['relevant', 'relevant'],
        ['time_bound', 'timeBound'],
        ['timeBound', 'timeBound'],
        ['evaluate', 'evaluate'],
        ['reevaluate', 'reevaluate'],
      ]
      for (const [patchKey, criterionKey] of fieldMap) {
        const val = patch[patchKey]
        if (typeof val === 'string') {
          nextCriteria[criterionKey] = val
          expanded = criterionKey
        }
      }
      saveSmarter({ expanded, criteria: nextCriteria })
    } else if (draftItem.artifact_type === 'research_plan') {
      if (typeof patch.statement === 'string') {
        applyResearch({
          id: typeof patch.hypothesis_id === 'string' ? patch.hypothesis_id : 'hypothesis-2',
          text: patch.statement,
          method: typeof patch.verification_method === 'string' ? patch.verification_method : '',
          criterion: typeof patch.success_criterion === 'string' ? patch.success_criterion : '',
        })
      } else if (Array.isArray(patch.hypotheses) && patch.hypotheses[0]) {
        const first = patch.hypotheses[0] as Record<string, unknown>
        if (typeof first.statement === 'string') {
          applyResearch({
            id: typeof first.id === 'string' ? first.id : 'hypothesis-2',
            text: first.statement,
            method: typeof first.verification_method === 'string' ? first.verification_method : '',
            criterion: typeof first.success_criterion === 'string' ? first.success_criterion : '',
          })
        }
      }
    } else if (draftItem.artifact_type === 'research_analysis') {
      const next: ResearchAnalysisData = {
        summary: typeof patch.summary === 'string' ? patch.summary : researchAnalysis.summary,
        findings: Array.isArray(patch.findings)
          ? (patch.findings as ResearchAnalysisData['findings'])
          : researchAnalysis.findings,
        hypothesis_verdicts: Array.isArray(patch.hypothesis_verdicts)
          ? (patch.hypothesis_verdicts as ResearchAnalysisData['hypothesis_verdicts'])
          : researchAnalysis.hypothesis_verdicts,
        next_actions: Array.isArray(patch.next_actions)
          ? (patch.next_actions as string[])
          : researchAnalysis.next_actions,
      }
      saveResearchAnalysis(next)
      setResearchTab('analysis')
    } else if (draftItem.artifact_type === 'ikr') {
      const levels: [string, string, string] = [
        typeof patch.level_1_self_service === 'string' ? patch.level_1_self_service : ikr.levels[0],
        typeof patch.level_2_no_system === 'string' ? patch.level_2_no_system : ikr.levels[1],
        typeof patch.level_3_no_need === 'string' ? patch.level_3_no_need : ikr.levels[2],
      ]
      saveIkr({ ...ikr, levels })
    } else if (draftItem.artifact_type === 'canvas') {
      const nextCanvas: CanvasData = { ...canvas }
      for (const block of CANVAS_BLOCK_KEYS) {
        const rawBlock = patch[block]
        if (Array.isArray(rawBlock)) {
          const parsed = rawBlock.filter(
            (item): item is CanvasItem =>
              Boolean(item) &&
              typeof item === 'object' &&
              typeof (item as CanvasItem).id === 'string' &&
              typeof (item as CanvasItem).text === 'string',
          )
          nextCanvas[block] = parsed
        }
      }
      saveCanvas(nextCanvas)
    } else if (draftItem.artifact_type === 'story_map') {
      if (isValidStoryMapData(patch)) {
        saveStoryMap(patch)
      }
    }

    updateDialogDraftStatus(dialogId, draftItem.id, 'applied', rationale)
  }

  function dismissDraft(dialogId: string, draftId: string) {
    updateDialogDraftStatus(dialogId, draftId, 'dismissed')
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

    const message: Message = {
      id: `u-${crypto.randomUUID().slice(0, 8)}`,
      role: 'user',
      author_name: profile.name,
      mode: trainerMode,
      text: text.trim(),
      attachment: attachment || undefined,
    }
    const current: Dialog = trainerDialog ?? {
      id: crypto.randomUUID(),
      title: (message.text || attachment).slice(0, 80),
      scope,
      module_type: trainerMode === 'general' ? null : trainerMode,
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
      const reply = await trainerApi.reply({
        question: message,
        projectName: project.name,
        mode: trainerMode,
        topic,
        selectedCriterion: smarter.expanded,
        materials,
      })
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
            setProjectExpanded(true)
          }}>{collapsed ? '›' : '‹'}</button>
        <div className="workspace-project-bar">
          <button className="workspace-project" type="button" title={project.name} aria-expanded={projectExpanded}
            aria-controls="workspace-project-navigation" onClick={() => setProjectExpanded(current => !current)}>
            <Icon name="folder" /><span>{project.name}</span><Icon name="chevron" />
          </button>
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
      <main className="workspace-main" id="main-content" tabIndex={-1}>
        <AppHeader profile={profile} workspace onProjects={onProjects} onLogout={onLogout} />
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
                            attachment={attachment}
                            busy={Boolean(pendingDialog)}
                            mode={trainerMode}
                            onDraft={setDraft}
                            onAttachment={setAttachment}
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
                        onOpenTeam={() => setTeamModalOpen(true)}
                        onOpen={tool => openTool(tool, panel.id)}
                        onSave={async next => setProject(await projectApi.saveProject(profile.email, next))}
                      />
                    ) : panel.active === 'ikr' ? (
                      <Ikr value={ikr} onChange={saveIkr} error={ikrError} />
                    ) : panel.active === 'smarter' ? (
                      <Smarter value={smarter} onChange={saveSmarter} error={smarterError} />
                    ) : panel.active === 'research' ? (
                      <Research
                        plan={research}
                        onChange={saveResearch}
                        error={researchError}
                        activeTab={researchTab}
                        onTabChange={setResearchTab}
                        materials={materials}
                        onChangeMaterials={saveMaterials}
                        materialsError={materialsError}
                        analysis={researchAnalysis}
                        onChangeAnalysis={saveResearchAnalysis}
                        analysisError={researchAnalysisError}
                      />
                    ) : panel.active === 'canvas' ? (
                      <Canvas value={canvas} onChange={saveCanvas} error={canvasError} />
                    ) : panel.active === 'stories' ? (
                      <StoryMap value={storyMap} onChange={saveStoryMap} error={storyMapError} />
                    ) : panel.active === 'backlog' ? (
                      <Backlog items={backlog} members={members} onChange={saveBacklog} error={backlogError} />
                    ) : panel.active === 'sprints' ? (
                      <Sprints
                        sprints={sprints}
                        activeSprintId={activeSprintId}
                        backlogItems={backlog}
                        members={members}
                        onSelectSprint={setActiveSprintId}
                        onChangeSprints={saveSprints}
                        error={sprintsError}
                        activeTab={sprintsTab}
                        onTabChange={setSprintsTab}
                        reviews={teamReviews}
                        onChangeReviews={saveTeamReviews}
                        reviewsError={teamReviewsError}
                      />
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
        projectName={project.name}
        members={members}
        onChangeMembers={saveMembers}
        onClose={() => setTeamModalOpen(false)}
        error={membersError}
      />
    </div>
  )
}
