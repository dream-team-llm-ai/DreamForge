export const stageIds = ['ikr', 'research', 'smarter', 'canvas', 'stories', 'backlog', 'sprints'] as const
export type StageId = typeof stageIds[number]
export type TheoryTab = `theory-${StageId}`
export type ToolId = 'trainer' | 'overview' | StageId | TheoryTab

export const tabLimit = 10
export const theoryTab = (section: StageId): TheoryTab => `theory-${section}`
export const isTheoryTab = (tool: ToolId): tool is TheoryTab => tool.startsWith('theory-')
const isStage = (tool: ToolId): tool is StageId => stageIds.some(stage => stage === tool)
export const tabCount = (layout: Layout) => layout.panels.reduce((count, panel) => count + panel.tabs.length, 0)

export function theorySection(layout: Layout, tool: TheoryTab): StageId {
  return layout.theory[tool] ?? tool.slice('theory-'.length) as StageId
}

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
  visited: StageId[]
  theorySeen: StageId[]
  theory: Partial<Record<TheoryTab, StageId>>
  theoryScroll: Partial<Record<TheoryTab, number>>
  trainerStage?: StageId
}

export const initialLayout: Layout = {
  panels: [{ id: 'left', tabs: ['trainer'], active: 'trainer' }],
  focused: 'left',
  maximized: null,
  visited: [],
  theorySeen: [],
  theory: {},
  theoryScroll: {},
}

export type LayoutAction =
  | { type: 'focus' | 'split' | 'maximize' | 'close-panel'; panel: PanelId }
  | { type: 'open'; tool: ToolId; panel?: PanelId; section?: StageId }
  | { type: 'theory-section'; tool: TheoryTab; section: StageId; scrollTop: number }
  | { type: 'close-tab'; panel: PanelId; tool: ToolId }
  | { type: 'move'; panel: PanelId; tool: ToolId; before?: ToolId }

function withoutTab(panel: Panel, tool: ToolId): Panel {
  const index = panel.tabs.indexOf(tool)
  const tabs = panel.tabs.filter(tab => tab !== tool)
  return { ...panel, tabs, active: panel.active === tool ? tabs[index] ?? tabs[index - 1] ?? null : panel.active }
}

function showPanel(layout: Layout, panel: PanelId): Layout {
  if (layout.focused === panel && (!layout.maximized || layout.maximized === panel)) return layout
  return { ...layout, focused: panel, maximized: layout.maximized === panel ? panel : null }
}

function openTab(layout: Layout, tool: ToolId, requested?: PanelId, section?: StageId): Layout {
  const existingTheory = section && layout.panels.flatMap(panel => panel.tabs)
    .find(tab => isTheoryTab(tab) && theorySection(layout, tab) === section)
  const tab = existingTheory ?? tool
  const owner = layout.panels.find(panel => panel.tabs.includes(tab))
  if (!owner && tabCount(layout) >= tabLimit) return layout

  const target = owner ?? layout.panels.find(panel => panel.id === (requested ?? layout.focused))
    ?? layout.panels[0] ?? { id: 'left', tabs: [], active: null }
  let panels = layout.panels.length ? layout.panels : [target]
  panels = panels.map(panel => panel.id === target.id
    ? { ...panel, tabs: owner ? panel.tabs : [...panel.tabs, tab], active: tab }
    : panel)
  let next = { ...showPanel(layout, target.id), panels }

  if (section && isTheoryTab(tab) && theorySection(layout, tab) !== section) {
    next = { ...next, theory: { ...next.theory, [tab]: section }, theoryScroll: { ...next.theoryScroll, [tab]: undefined } }
  }
  if (!isStage(tool)) return next
  next = { ...next, trainerStage: tool }
  const needTrainer = !layout.visited.includes(tool)
  const needTheory = !layout.theorySeen.includes(tool)
  if (!needTrainer && !needTheory) return next

  if (needTrainer) {
    next = { ...next, visited: [...next.visited, tool] }
    const trainerPanel = panels.find(panel => panel.tabs.includes('trainer'))
    const otherId = target.id === 'left' ? 'right' : 'left'
    if (trainerPanel || tabCount(next) < tabLimit) {
      if (panels.length === 1) {
        const empty: Panel = { id: otherId, tabs: [], active: null }
        panels = otherId === 'right' ? [...panels, empty] : [empty, ...panels]
      }
      panels = panels.map(panel => {
        if (panel.id === otherId) return {
          ...panel, tabs: panel.tabs.includes('trainer') ? panel.tabs : [...panel.tabs, 'trainer'],
          active: 'trainer',
        }
        return panel.tabs.includes('trainer') ? withoutTab(panel, 'trainer') : panel
      })
      next = { ...next, panels }
    }
  }

  if (needTheory) {
    next = { ...next, theorySeen: [...next.theorySeen, tool] }
    const companion = theoryTab(tool)
    if (tabCount(next) < tabLimit && !panels.some(panel => panel.tabs.some(tab =>
      tab === companion || (isTheoryTab(tab) && theorySection(next, tab) === tool)))) {
      next = { ...next, panels: panels.map(panel => panel.id === target.id
        ? { ...panel, tabs: [...panel.tabs, companion] }
        : panel) }
    }
  }
  return next
}

export function updateLayout(layout: Layout, action: LayoutAction): Layout {
  switch (action.type) {
    case 'focus':
      return showPanel(layout, action.panel)
    case 'open':
      return openTab(layout, action.tool, action.panel, action.section)
    case 'theory-section':
      return theorySection(layout, action.tool) === action.section && layout.theoryScroll[action.tool] === action.scrollTop
        ? layout
        : {
          ...layout,
          theory: { ...layout.theory, [action.tool]: action.section },
          theoryScroll: { ...layout.theoryScroll, [action.tool]: action.scrollTop },
        }
    case 'close-tab': {
      const current = layout.panels.find(panel => panel.id === action.panel)
      if (!current?.tabs.includes(action.tool)) return layout
      const updated = withoutTab(current, action.tool)
      if (updated.tabs.length || layout.panels.length === 1) {
        return { ...showPanel(layout, action.panel), panels: layout.panels.map(panel => panel.id === updated.id ? updated : panel) }
      }
      const panels = layout.panels.filter(panel => panel.id !== action.panel)
      return { ...layout, panels, focused: panels[0]?.id ?? 'left', maximized: null }
    }
    case 'split': {
      if (layout.panels.length === 2) return layout
      const id = action.panel === 'left' ? 'right' : 'left'
      const empty: Panel = { id, tabs: [], active: null }
      return { ...layout, panels: id === 'right' ? [...layout.panels, empty] : [empty, ...layout.panels], focused: id, maximized: null }
    }
    case 'maximize':
      return { ...layout, focused: action.panel, maximized: layout.maximized === action.panel ? null : action.panel }
    case 'close-panel': {
      const closed = layout.panels.find(panel => panel.id === action.panel)
      const remaining = layout.panels.find(panel => panel.id !== action.panel)
      if (!closed || !remaining) return layout
      return {
        ...layout,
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
      const focused = showPanel(layout, destination.id)
      return {
        ...focused,
        panels: layout.panels.flatMap(panel => {
          if (panel.id === destination.id) return { ...panel, tabs, active: action.tool }
          if (panel.id !== source.id) return panel
          const updated = withoutTab(panel, action.tool)
          return updated.tabs.length ? [updated] : []
        }),
        maximized: source.id !== destination.id && source.tabs.length === 1
          ? null : focused.maximized,
      }
    }
  }
}
