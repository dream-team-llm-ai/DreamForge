export const stageIds = ['ikr', 'research', 'smarter', 'canvas', 'stories', 'backlog', 'sprints'] as const
export type StageId = typeof stageIds[number]
export type TheoryTab = `theory-${StageId}`
export type ToolId = 'trainer' | 'overview' | StageId | TheoryTab

export const tabLimit = 10
export const theoryTab = (section: StageId): TheoryTab => `theory-${section}`
export const isTheoryTab = (tool: ToolId): tool is TheoryTab => tool.startsWith('theory-')
const isStage = (tool: ToolId): tool is StageId => stageIds.some(stage => stage === tool)
export const tabCount = (layout: Layout) => layout.panels.reduce((count, panel) => count + panel.tabs.length, 0)
export const isTabLimitReached = (layout: Layout) => tabCount(layout) >= tabLimit
  && !layout.panels.some(panel => panel.tabs.some(isTheoryTab))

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

export function trainerScope(layout: Layout): StageId | 'general' {
  const trainerPanel = layout.panels.find(panel => panel.active === 'trainer')
  if (layout.panels.length === 1 && trainerPanel) return layout.trainerStage ?? 'general'
  const active = layout.panels.find(panel => panel.id !== trainerPanel?.id)?.active
  if (active && isTheoryTab(active)) return theorySection(layout, active)
  return stageIds.find(stage => stage === active) ?? 'general'
}

export type LayoutAction =
  | { type: 'focus' | 'split' | 'maximize' | 'close-panel'; panel: PanelId }
  | { type: 'open'; tool: ToolId; panel?: PanelId; section?: StageId }
  | { type: 'open-trainer-beside'; stage: StageId }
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
  const theory = isTheoryTab(tool) ? section ?? theorySection(layout, tool) : undefined
  const tab = existingTheory ?? (
    theory && !layout.panels.some(panel => panel.tabs.includes(tool))
      ? layout.panels.flatMap(panel => panel.tabs).find(isTheoryTab) ?? tool
      : tool
  )
  const owner = layout.panels.find(panel => panel.tabs.includes(tab))
  if (!owner && tabCount(layout) >= tabLimit) {
    const panel = layout.panels.find(item => item.tabs.some(isTheoryTab))
    const oldTheory = panel?.tabs.find(isTheoryTab)
    if (!panel || !oldTheory) return layout
    // В прежних раскладках теория могла занять несколько вкладок.
    return openTab({ ...layout, panels: layout.panels.map(item =>
      item.id === panel.id ? withoutTab(item, oldTheory) : item) }, tool, requested, section)
  }

  const target = owner ?? layout.panels.find(panel => panel.id === (requested ?? layout.focused))
    ?? layout.panels[0] ?? { id: 'left', tabs: [], active: null }
  let panels = layout.panels.length ? layout.panels : [target]
  panels = panels.map(panel => panel.id === target.id
    ? { ...panel, tabs: owner ? panel.tabs : [...panel.tabs, tab], active: tab }
    : panel)
  let next = { ...showPanel(layout, target.id), panels }

  if (theory && isTheoryTab(tab)) {
    if (theorySection(layout, tab) !== theory) {
      next = { ...next, theory: { ...next.theory, [tab]: theory }, theoryScroll: { ...next.theoryScroll, [tab]: undefined } }
    }
    if (!next.theorySeen.includes(theory)) next = { ...next, theorySeen: [...next.theorySeen, theory] }
  }
  if (!isStage(tool)) return next
  next = { ...next, trainerStage: tool }
  if (layout.visited.includes(tool)) return next
  next = { ...next, visited: [...next.visited, tool] }
  const trainerPanel = panels.find(panel => panel.tabs.includes('trainer'))
  if (!trainerPanel && tabCount(next) >= tabLimit) return next
  const otherId = target.id === 'left' ? 'right' : 'left'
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
  return { ...next, panels }
}

function openTrainerBeside(layout: Layout, stage: StageId): Layout {
  const basePanels = layout.panels.length
    ? layout.panels
    : [{ id: 'left' as const, tabs: [stage] as ToolId[], active: stage }]
  const stagePanel =
    basePanels.find(panel => panel.tabs.includes(stage)) ??
    basePanels.find(panel => panel.id === layout.focused) ??
    basePanels[0]
  const otherId: PanelId = stagePanel.id === 'left' ? 'right' : 'left'
  const trainerOpen = basePanels.some(panel => panel.tabs.includes('trainer'))
  const stageOpen = stagePanel.tabs.includes(stage)
  const needed = (trainerOpen ? 0 : 1) + (stageOpen ? 0 : 1)

  if (tabCount({ ...layout, panels: basePanels }) + needed > tabLimit) {
    const theoryPanel = basePanels.find(item => item.tabs.some(isTheoryTab))
    const oldTheory = theoryPanel?.tabs.find(isTheoryTab)
    if (theoryPanel && oldTheory) {
      const cleanedPanels = basePanels.flatMap(item => {
        if (item.id !== theoryPanel.id) return item
        const next = withoutTab(item, oldTheory)
        return next.tabs.length || basePanels.length === 1 ? [next] : []
      })
      return openTrainerBeside({ ...layout, panels: cleanedPanels }, stage)
    }
    return {
      ...layout,
      panels: basePanels.map(panel =>
        panel.id === stagePanel.id && stageOpen ? { ...panel, active: stage } : panel,
      ),
      maximized: null,
      trainerStage: stage,
    }
  }

  let panels: Panel[] = basePanels
  if (panels.length === 1) {
    const empty: Panel = { id: otherId, tabs: [], active: null }
    panels = otherId === 'right' ? [...panels, empty] : [empty, ...panels]
  }

  panels = panels.map(panel => {
    if (panel.id === otherId) {
      return {
        ...panel,
        tabs: panel.tabs.includes('trainer') ? panel.tabs : [...panel.tabs, 'trainer'],
        active: 'trainer',
      }
    }
    const trimmed = panel.tabs.includes('trainer') ? withoutTab(panel, 'trainer') : panel
    return {
      ...trimmed,
      tabs: trimmed.tabs.includes(stage) ? trimmed.tabs : [...trimmed.tabs, stage],
      active: stage,
    }
  })

  return {
    ...layout,
    panels,
    focused: otherId,
    maximized: null,
    visited: layout.visited.includes(stage) ? layout.visited : [...layout.visited, stage],
    trainerStage: stage,
  }
}

export function updateLayout(layout: Layout, action: LayoutAction): Layout {
  switch (action.type) {
    case 'focus':
      return showPanel(layout, action.panel)
    case 'open':
      return openTab(layout, action.tool, action.panel, action.section)
    case 'open-trainer-beside':
      return openTrainerBeside(layout, action.stage)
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
