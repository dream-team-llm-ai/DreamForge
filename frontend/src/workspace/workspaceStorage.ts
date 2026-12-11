import { initialLayout, isTheoryTab, stageIds, tabLimit, type Layout, type Panel, type StageId, type ToolId } from './panels'
import { toolIds } from './tools'

export type DialogSelection = Partial<Record<'general' | StageId, string | null>>

type WorkspaceState = {
  layout: Layout
  split: number
  collapsed?: boolean
  projectExpanded: boolean
  historyOpen: boolean
  activeDialogs: DialogSelection
  activeSprintId?: string | null
}

function key(email: string) {
  return `dreamforge.workspace.v1:${email.trim().toLowerCase()}`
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

export function readWorkspace(email: string): WorkspaceState {
  const defaults: WorkspaceState = { layout: initialLayout, split: 62, projectExpanded: true, historyOpen: false, activeDialogs: {} }
  try {
    const saved = JSON.parse(localStorage.getItem(key(email)) ?? 'null')
    if (!saved) return defaults
    const activeDialogs: DialogSelection = {}
    for (const scope of ['general', ...stageIds] as const) {
      const dialog = saved.activeDialogs?.[scope]
      if (typeof dialog === 'string' || dialog === null) activeDialogs[scope] = dialog
    }
    return {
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

export function saveWorkspace(email: string, value: WorkspaceState) {
  localStorage.setItem(key(email), JSON.stringify(value))
}
