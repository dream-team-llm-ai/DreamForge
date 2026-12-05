import { initialLayout, isTheoryTab, stageIds, tabLimit, type Layout, type Panel, type ToolId } from './panels'
import { toolIds } from './tools'

type WorkspaceState = {
  layout: Layout
  split: number
  collapsed?: boolean
  projectExpanded: boolean
  historyOpen: boolean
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
  for (const tab of seen) {
    if (!isTheoryTab(tab)) continue
    const section = saved.theory?.[tab]
    if (section && stageIds.includes(section)) theory[tab] = section
  }
  return {
    panels,
    focused: panels.some(panel => panel.id === saved.focused) ? saved.focused : panels[0]?.id ?? 'left',
    maximized: panels.length === 2 && panels.some(panel => panel.id === saved.maximized) ? saved.maximized : null,
    visited: Array.isArray(saved.visited) ? stageIds.filter(stage => saved.visited.includes(stage)) : [],
    theory,
  }
}

export function readWorkspace(email: string): WorkspaceState {
  const defaults: WorkspaceState = { layout: initialLayout, split: 62, projectExpanded: true, historyOpen: false }
  try {
    const saved = JSON.parse(localStorage.getItem(key(email)) ?? 'null')
    if (!saved) return defaults
    return {
      layout: restoreLayout(saved.layout),
      split: typeof saved.split === 'number' && saved.split >= 25 && saved.split <= 75 ? saved.split : defaults.split,
      collapsed: typeof saved.collapsed === 'boolean' ? saved.collapsed : undefined,
      projectExpanded: saved.projectExpanded !== false,
      historyOpen: saved.historyOpen === true,
    }
  } catch {
    return defaults
  }
}

export function saveWorkspace(email: string, value: WorkspaceState) {
  localStorage.setItem(key(email), JSON.stringify(value))
}
