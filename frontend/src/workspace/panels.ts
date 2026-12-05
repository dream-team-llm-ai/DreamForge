export type ToolId = 'trainer' | 'overview' | 'ikr' | 'research' | 'smarter' |
  'canvas' | 'stories' | 'backlog' | 'sprints' | 'materials' | 'theory-ikr' | 'theory-smarter' | 'theory-research'

export type PanelId = 'left' | 'right'

export type Panel = {
  id: PanelId
  tabs: ToolId[]
  active: ToolId | null
}

export type Layout = {
  panels: Panel[]
  focused: PanelId
  maximized: PanelId | null
}

export const initialLayout: Layout = {
  panels: [{ id: 'left', tabs: ['trainer'], active: 'trainer' }],
  focused: 'left',
  maximized: null,
}

export type LayoutAction =
  | { type: 'focus' | 'split' | 'maximize' | 'close-panel'; panel: PanelId }
  | { type: 'open'; tool: ToolId; panel?: PanelId; companion?: ToolId }
  | { type: 'close-tab'; panel: PanelId; tool: ToolId }
  | { type: 'move'; panel: PanelId; tool: ToolId; before?: ToolId }

function withoutTab(panel: Panel, tool: ToolId): Panel {
  const index = panel.tabs.indexOf(tool)
  const tabs = panel.tabs.filter(tab => tab !== tool)
  return { ...panel, tabs, active: panel.active === tool ? tabs[index] ?? tabs[index - 1] ?? null : panel.active }
}

function showPanel(layout: Layout, panel: PanelId): Layout {
  return { ...layout, focused: panel, maximized: layout.maximized ? panel : null }
}

export function updateLayout(layout: Layout, action: LayoutAction): Layout {
  switch (action.type) {
    case 'focus':
      return showPanel(layout, action.panel)
    case 'open': {
      const owner = layout.panels.find(panel => panel.tabs.includes(action.tool))
      const id = owner?.id ?? action.panel ?? layout.focused
      const companion = action.companion
      const extra = companion && !layout.panels.some(panel => panel.tabs.includes(companion)) ? [companion] : []
      return {
        ...showPanel(layout, id),
        panels: layout.panels.map(panel => panel.id === id
          ? { ...panel, tabs: owner ? panel.tabs : [...panel.tabs, action.tool, ...extra], active: action.tool }
          : panel),
      }
    }
    case 'close-tab':
      return {
        ...showPanel(layout, action.panel),
        panels: layout.panels.map(panel => panel.id === action.panel ? withoutTab(panel, action.tool) : panel),
      }
    case 'split': {
      if (layout.panels.length === 2) return layout
      const id = action.panel === 'left' ? 'right' : 'left'
      const empty: Panel = { id, tabs: [], active: null }
      return { panels: id === 'right' ? [...layout.panels, empty] : [empty, ...layout.panels], focused: id, maximized: null }
    }
    case 'maximize':
      return { ...layout, focused: action.panel, maximized: layout.maximized === action.panel ? null : action.panel }
    case 'close-panel': {
      const closed = layout.panels.find(panel => panel.id === action.panel)
      const remaining = layout.panels.find(panel => panel.id !== action.panel)
      if (!closed || !remaining) return layout
      return {
        panels: [{ ...remaining, tabs: [...remaining.tabs, ...closed.tabs], active: remaining.active ?? closed.active }],
        focused: remaining.id,
        maximized: null,
      }
    }
    case 'move': {
      const source = layout.panels.find(panel => panel.tabs.includes(action.tool))
      const destination = layout.panels.find(panel => panel.id === action.panel)
      if (!source || !destination || action.before === action.tool) return layout
      const tabs = destination.tabs.filter(tab => tab !== action.tool)
      const index = action.before ? tabs.indexOf(action.before) : -1
      tabs.splice(index < 0 ? tabs.length : index, 0, action.tool)
      return {
        ...showPanel(layout, destination.id),
        panels: layout.panels.map(panel => {
          if (panel.id === destination.id) return { ...panel, tabs, active: action.tool }
          return panel.id === source.id ? withoutTab(panel, action.tool) : panel
        }),
      }
    }
  }
}
