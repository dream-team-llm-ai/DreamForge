import type { WorkspaceOut, WorkspacePutRequest, WorkspaceState as WorkspaceDocument, WorkspaceTab } from '../api/types'
import { checkVersion, readStored, writeStored } from '../api/mockStorage'
import { initialLayout, isTheoryTab, stageIds, tabLimit, theoryTab, type Layout, type Panel, type StageId, type ToolId } from './panels'
import { toolIds } from './tools'

export type DialogSelection = Partial<Record<'general' | StageId, string | null>>

type WorkspaceState = {
  revision: number
  layout: Layout
  split: number
  collapsed?: boolean
  projectExpanded: boolean
  historyOpen: boolean
  activeDialogs: DialogSelection
  activeSprintId?: string | null
}

function key(scope: string) {
  return `dreamforge.workspace.v1:${scope}`
}

function restoreLayout(saved: Layout): Layout {
  if (!Array.isArray(saved?.panels)) return initialLayout
  const panels: Panel[] = []
  const seen = new Set<ToolId>()
  for (const panel of saved.panels) {
    if (!panel || (panel.id !== 'left' && panel.id !== 'right') ||
      panels.some(other => other.id === panel.id) || !Array.isArray(panel.tabs)) continue
    const tabs = panel.tabs.filter(tab => {
      if (!toolIds.includes(tab) || seen.has(tab) || seen.size >= tabLimit) return false
      seen.add(tab)
      return true
    })
    panels.push({ id: panel.id, tabs, active: panel.active && tabs.includes(panel.active) ? panel.active : tabs[0] ?? null })
  }
  const theory: Layout['theory'] = {}
  const theoryScroll: Layout['theoryScroll'] = {}
  for (const tab of seen) {
    if (!isTheoryTab(tab)) continue
    const section = saved.theory?.[tab]
    if (section && stageIds.includes(section)) theory[tab] = section
    const position = saved.theoryScroll?.[tab]
    if (typeof position === 'number' && Number.isFinite(position) && position >= 0) theoryScroll[tab] = position
  }
  return {
    panels: panels.length ? panels : [{ id: 'left', tabs: [], active: null }],
    focused: panels.some(panel => panel.id === saved.focused) ? saved.focused : panels[0]?.id ?? 'left',
    maximized: panels.length === 2 && panels.some(panel => panel.id === saved.maximized) ? saved.maximized : null,
    visited: Array.isArray(saved.visited) ? stageIds.filter(stage => saved.visited.includes(stage)) : [],
    theory,
    theoryScroll,
    trainerStage: saved.trainerStage && stageIds.includes(saved.trainerStage) ? saved.trainerStage : undefined,
  }
}

export function readWorkspace(scope: string): WorkspaceState {
  const defaults: WorkspaceState = { revision: 0, layout: initialLayout, split: 62, projectExpanded: true, historyOpen: false, activeDialogs: {} }
  try {
    const stored = readStored<WorkspaceState | StoredWorkspace | null>(key(scope), null)
    if (!stored) return defaults
    const saved = 'state' in stored ? restoreWorkspace(stored) : stored
    const activeDialogs: DialogSelection = {}
    for (const scope of ['general', ...stageIds] as const) {
      const dialog = saved.activeDialogs?.[scope]
      if (typeof dialog === 'string' || dialog === null) activeDialogs[scope] = dialog
    }
    return {
      revision: typeof saved.revision === 'number' ? saved.revision : 0,
      layout: restoreLayout(saved.layout),
      split: typeof saved.split === 'number' && saved.split >= 25 && saved.split <= 75 ? saved.split : defaults.split,
      collapsed: typeof saved.collapsed === 'boolean' ? saved.collapsed : undefined,
      projectExpanded: saved.projectExpanded !== false,
      historyOpen: saved.historyOpen === true,
      activeDialogs,
      activeSprintId: typeof saved.activeSprintId === 'string' || saved.activeSprintId === null
        ? saved.activeSprintId : undefined,
    }
  } catch {
    return defaults
  }
}

type WorkspaceView = Omit<WorkspaceState, 'revision'>
type LocalView = Pick<WorkspaceView, 'projectExpanded' | 'historyOpen' | 'activeDialogs' | 'activeSprintId'> & {
  trainerStage?: StageId
}
type StoredWorkspace = WorkspaceOut & { view?: LocalView }

const moduleKeys: Partial<Record<StageId, string>> = { research: 'research_plan', stories: 'story_map', sprints: 'sprint' }

function moduleKey(stage: StageId) {
  return moduleKeys[stage] ?? stage
}

export function workspaceDocument(value: WorkspaceView, activeDialog: string | null): WorkspaceDocument {
  const { layout } = value
  const theory_positions: WorkspaceDocument['theory_positions'] = {}
  const panels = layout.panels.map((panel, index) => ({
    id: panel.id,
    width_ratio: layout.panels.length === 1 ? 1 : (index === 0 ? value.split : 100 - value.split) / 100,
    active_tab_id: panel.active,
    tabs: panel.tabs.map((tool): WorkspaceTab => {
      if (tool === 'trainer' || tool === 'overview') return { id: tool, kind: tool, module_key: null }
      if (!isTheoryTab(tool)) return { id: tool, kind: 'tool', module_key: moduleKey(tool) }
      const section = layout.theory[tool] ?? tool.slice('theory-'.length) as StageId
      theory_positions[tool] = { section_id: moduleKey(section), scroll_y: Math.max(0, Math.min(1_000_000, Math.round(layout.theoryScroll[tool] ?? 0))) }
      return { id: tool, kind: 'theory', module_key: moduleKey(tool.slice('theory-'.length) as StageId) }
    }),
  }))
  return {
    panels, active_panel_id: layout.focused, maximized_panel_id: layout.maximized,
    sidebar_collapsed: Boolean(value.collapsed), active_dialog_id: activeDialog,
    theory_positions, trainer_seen_tools: layout.visited.map(moduleKey),
  }
}

const stageByModuleKey = Object.fromEntries(
  stageIds.map(stage => [moduleKey(stage), stage] as const),
) as Record<string, StageId>

function resolveTabTool(tab: WorkspaceTab): ToolId | null {
  if (tab.kind === 'trainer' || tab.kind === 'overview') return tab.kind
  if (tab.kind === 'materials') return 'research'
  if (tab.kind === 'tool') {
    const stage = tab.module_key ? stageByModuleKey[tab.module_key] : undefined
    if (stage && toolIds.includes(stage)) return stage
  }
  if (tab.kind === 'theory') {
    const stage = tab.module_key ? stageByModuleKey[tab.module_key] : undefined
    if (stage) return theoryTab(stage)
  }
  return toolIds.find(id => id === tab.id) ?? null
}

function restoreWorkspace(saved: StoredWorkspace): WorkspaceState {
  const { state, view } = saved
  const trainerStage = view?.trainerStage
  const rawPanels = Array.isArray(state.panels) ? state.panels.slice(0, 2) : []
  const panelSlotById = new Map<string, 'left' | 'right'>()
  const panels: Panel[] = rawPanels.map((panel, index) => {
    const slotId: 'left' | 'right' = index === 0 ? 'left' : 'right'
    panelSlotById.set(panel.id, slotId)
    const tabs = Array.isArray(panel.tabs)
      ? panel.tabs.map(resolveTabTool).filter((id): id is ToolId => Boolean(id))
      : []
    const activeTabObj = Array.isArray(panel.tabs)
      ? panel.tabs.find(tab => tab.id === panel.active_tab_id)
      : undefined
    const resolvedActive = (activeTabObj ? resolveTabTool(activeTabObj) : null)
      ?? (panel.active_tab_id ? toolIds.find(id => id === panel.active_tab_id) ?? null : null)
    return {
      id: slotId,
      tabs,
      active: resolvedActive && tabs.includes(resolvedActive) ? resolvedActive : tabs[0] ?? null,
    }
  })
  const theory: Layout['theory'] = {}
  const theoryScroll: Layout['theoryScroll'] = {}
  for (const [id, position] of Object.entries(state.theory_positions ?? {})) {
    if (!position || typeof position.scroll_y !== 'number') continue
    const stageFromSection = position.section_id ? stageByModuleKey[position.section_id] : undefined
    const fallbackTool = toolIds.find(t => t === id)
    const tool = fallbackTool && isTheoryTab(fallbackTool)
      ? fallbackTool
      : stageFromSection ? theoryTab(stageFromSection) : undefined
    if (!tool || !isTheoryTab(tool)) continue
    theory[tool] = stageFromSection ?? (tool.slice('theory-'.length) as StageId)
    theoryScroll[tool] = position.scroll_y
  }
  const focused = state.active_panel_id ? panelSlotById.get(state.active_panel_id) ?? 'left' : 'left'
  const maximized = state.maximized_panel_id ? panelSlotById.get(state.maximized_panel_id) ?? null : null
  return {
    revision: saved.revision,
    layout: {
      panels, focused, maximized,
      visited: stageIds.filter(stage => (state.trainer_seen_tools ?? []).includes(moduleKey(stage))),
      theory, theoryScroll, trainerStage,
    },
    split: panels.length > 1 ? rawPanels[0].width_ratio * 100 : 62,
    collapsed: state.sidebar_collapsed,
    projectExpanded: view?.projectExpanded ?? true,
    historyOpen: view?.historyOpen ?? false,
    activeDialogs: view?.activeDialogs ?? { [trainerStage ?? 'general']: state.active_dialog_id },
    activeSprintId: view?.activeSprintId,
  }
}

export async function saveWorkspace(
  userId: string, projectId: string, { expected_revision, schema_version = 1, state }: WorkspacePutRequest,
  view: LocalView,
): Promise<WorkspaceOut> {
  const storageKey = key(userId + ':' + projectId)
  const stored = readStored<Partial<WorkspaceOut> | null>(storageKey, null)
  const revision = stored?.revision ?? 0
  checkVersion(expected_revision, revision, 'WORKSPACE_VERSION_CONFLICT')
  const saved = { project_id: projectId, schema_version, state, revision: revision + 1, updated_at: new Date().toISOString() }
  writeStored(storageKey, { ...saved, view })
  return saved
}
