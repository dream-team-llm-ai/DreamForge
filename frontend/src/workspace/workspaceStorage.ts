import { apiRequest } from '../api/client'
import type {
  DialogModule,
  TrainerStyle,
  UserPreferencesOut,
  WorkspaceOut,
  WorkspacePanel,
  WorkspacePutRequest,
  WorkspaceState as WorkspaceDocument,
  WorkspaceTab,
} from '../api/types'
import { initialLayout, isTheoryTab, stageIds, tabLimit, theoryTab, trainerScope, type Layout, type Panel, type StageId, type ToolId } from './panels'
import { toolIds } from './tools'

export type DialogSelection = Partial<Record<'general' | StageId, string | null>>

export type WorkspaceState = {
  revision: number
  layout: Layout
  split: number
  collapsed?: boolean
  projectExpanded: boolean
  historyOpen: boolean
  activeDialogs: DialogSelection
  activeSprintId?: string | null
  trainerStyle: TrainerStyle
}

type WorkspaceView = Omit<WorkspaceState, 'revision' | 'trainerStyle'> & {
  trainerStyle?: TrainerStyle
}

/** Приводит стиль работы ИИ-тренера к допустимому значению (по умолчанию 'coach'). */
export function normalizeTrainerStyle(value: unknown): TrainerStyle {
  return value === 'autonomous' || value === 'coach' || value === 'consultant' ? value : 'coach'
}

const MAX_SEEN_TOOLS = 32
const moduleKeys: Partial<Record<StageId, string>> = { research: 'research_plan', stories: 'story_map', sprints: 'sprint' }

function moduleKey(stage: StageId): string {
  return moduleKeys[stage] ?? stage
}

const stageByModuleKey = Object.fromEntries(
  stageIds.map(stage => [moduleKey(stage), stage] as const),
) as Record<string, StageId>

/** Монотонно объединяет списки посещённых инструментов без дубликатов с ограничением длины. */
export function mergeMonotonicTools(
  existing: readonly string[],
  incoming: readonly string[],
): string[] {
  const seen = new Set<string>()
  const merged: string[] = []
  for (const raw of [...existing, ...incoming]) {
    if (typeof raw !== 'string') continue
    const trimmed = raw.trim()
    if (!trimmed || trimmed.length > 64 || seen.has(trimmed)) continue
    seen.add(trimmed)
    merged.push(trimmed)
    if (merged.length >= MAX_SEEN_TOOLS) break
  }
  return merged
}

/** Собирает строго валидный DTO WorkspaceState по OpenAPI (<= 10 вкладок, уникальные ключи). */
export function workspaceDocument(
  value: WorkspaceView,
  activeDialogId: string | null,
  knownTrainerSeen: readonly string[] = [],
): WorkspaceDocument {
  const { layout } = value
  const theory_positions: WorkspaceDocument['theory_positions'] = {}
  const seenTabIds = new Set<string>()
  const seenNonTrainer = new Set<string>()
  let totalTabs = 0

  const panels: WorkspacePanel[] = layout.panels.slice(0, 2).map((panel, index) => {
    const tabs: WorkspaceTab[] = []
    for (const tool of panel.tabs) {
      if (totalTabs >= tabLimit) break
      if (seenTabIds.has(tool)) continue

      let tabDto: WorkspaceTab
      if (tool === 'trainer' || tool === 'overview') {
        tabDto = { id: tool, kind: tool, module_key: null }
      } else if (!isTheoryTab(tool)) {
        tabDto = { id: tool, kind: 'tool', module_key: moduleKey(tool) }
      } else {
        const baseStage = tool.slice('theory-'.length) as StageId
        const section = layout.theory[tool] ?? baseStage
        if (Object.keys(theory_positions).length < 20) {
          theory_positions[tool] = {
            section_id: moduleKey(section),
            scroll_y: Math.max(0, Math.min(1_000_000, Math.round(layout.theoryScroll[tool] ?? 0))),
          }
        }
        tabDto = { id: tool, kind: 'theory', module_key: moduleKey(baseStage) }
      }

      if (tabDto.kind !== 'trainer') {
        const dedupKey = `${tabDto.kind}:${tabDto.module_key ?? ''}`
        if (seenNonTrainer.has(dedupKey)) continue
        seenNonTrainer.add(dedupKey)
      }

      seenTabIds.add(tool)
      totalTabs += 1
      tabs.push(tabDto)
    }

    const active_tab_id = panel.active && tabs.some(t => t.id === panel.active) ? panel.active : null
    const clampedRatio = layout.panels.length === 1
      ? 1
      : Math.max(0.1, Math.min(1, (index === 0 ? value.split : 100 - value.split) / 100))

    return {
      id: panel.id,
      width_ratio: clampedRatio,
      active_tab_id,
      tabs,
    }
  })

  const panelIds = new Set(panels.map(p => p.id))
  const normalizedDialogId = activeDialogId && activeDialogId.trim()
    ? activeDialogId.trim().slice(0, 64)
    : null

  return {
    panels,
    active_panel_id: panelIds.has(layout.focused) ? layout.focused : panels[0]?.id ?? null,
    maximized_panel_id: layout.maximized && panelIds.has(layout.maximized) ? layout.maximized : null,
    sidebar_collapsed: Boolean(value.collapsed),
    active_dialog_id: normalizedDialogId,
    trainer_style: normalizeTrainerStyle(value.trainerStyle),
    theory_positions,
    trainer_seen_tools: mergeMonotonicTools(knownTrainerSeen, layout.visited.map(moduleKey)),
  }
}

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

/** Преобразует модуль диалога ИИ-тренера в область вкладок активных диалогов. */
export function dialogModuleToScope(moduleType?: DialogModule | null): 'general' | StageId {
  switch (moduleType) {
    case 'ikr':
      return 'ikr'
    case 'research_plan':
    case 'research_analysis':
      return 'research'
    case 'smarter':
      return 'smarter'
    case 'canvas':
      return 'canvas'
    case 'story_map':
      return 'stories'
    case 'backlog':
      return 'backlog'
    case 'sprint':
    case 'team_review':
      return 'sprints'
    default:
      return 'general'
  }
}

/** Восстанавливает клиентское состояние workspace из ответа сервера и предпочтений пользователя. */
export function restoreWorkspace(
  saved: WorkspaceOut,
  theorySeenTools: readonly string[],
  activeDialogModule?: DialogModule | null,
): WorkspaceState {
  const { state } = saved
  const visited = stageIds.filter(stage => (state.trainer_seen_tools ?? []).includes(moduleKey(stage)))
  const theorySeen = stageIds.filter(stage => theorySeenTools.includes(moduleKey(stage)))
  const activeDialogScope = dialogModuleToScope(activeDialogModule)
  const activeDialogs: DialogSelection = state.active_dialog_id
    ? { [activeDialogScope]: state.active_dialog_id }
    : {}

  const trainerStyle = normalizeTrainerStyle(state.trainer_style)

  if (saved.revision === 0 && (!Array.isArray(state.panels) || state.panels.length === 0)) {
    return {
      revision: 0,
      layout: {
        ...initialLayout,
        panels: initialLayout.panels.map(panel => ({ ...panel, tabs: [...panel.tabs] })),
        visited,
        theorySeen,
        theory: {},
        theoryScroll: {},
      },
      split: 62,
      collapsed: Boolean(state.sidebar_collapsed),
      projectExpanded: true,
      historyOpen: false,
      activeDialogs: state.active_dialog_id ? { ...activeDialogs, general: state.active_dialog_id } : activeDialogs,
      trainerStyle,
    }
  }

  const rawPanels = Array.isArray(state.panels) ? state.panels.slice(0, 2) : []
  const panelSlotById = new Map<string, 'left' | 'right'>()
  const seenTools = new Set<ToolId>()

  const panels: Panel[] = rawPanels.map((panel, index) => {
    const slotId: 'left' | 'right' = index === 0 ? 'left' : 'right'
    panelSlotById.set(panel.id, slotId)

    const tabs: ToolId[] = []
    if (Array.isArray(panel.tabs)) {
      for (const rawTab of panel.tabs) {
        if (seenTools.size >= tabLimit) break
        const tool = resolveTabTool(rawTab)
        if (!tool || seenTools.has(tool)) continue
        seenTools.add(tool)
        tabs.push(tool)
      }
    }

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

  const normalizedPanels = panels.length ? panels : [{ id: 'left' as const, tabs: [], active: null }]
  const focused = state.active_panel_id ? panelSlotById.get(state.active_panel_id) ?? 'left' : 'left'
  const maximized = normalizedPanels.length === 2 && state.maximized_panel_id
    ? panelSlotById.get(state.maximized_panel_id) ?? null
    : null
  const rawSplit = rawPanels.length > 1 ? rawPanels[0].width_ratio * 100 : 62
  const split = Number.isFinite(rawSplit) ? Math.max(25, Math.min(75, rawSplit)) : 62
  const layout = { panels: normalizedPanels, focused, maximized, visited, theorySeen, theory, theoryScroll }

  return {
    revision: saved.revision,
    layout,
    split,
    collapsed: state.sidebar_collapsed,
    projectExpanded: true,
    historyOpen: false,
    activeDialogs: state.active_dialog_id
      ? { ...activeDialogs, [trainerScope(layout)]: state.active_dialog_id }
      : activeDialogs,
    trainerStyle,
  }
}

/** Загружает серверное состояние рабочего пространства проекта. */
export function loadWorkspace(projectId: string, signal?: AbortSignal): Promise<WorkspaceOut> {
  return apiRequest<WorkspaceOut>(`/projects/${projectId}/workspace`, { signal })
}

/** Сохраняет рабочее пространство проекта с оптимистичной блокировкой по revision. */
export function saveWorkspace(
  projectId: string,
  payload: WorkspacePutRequest,
): Promise<WorkspaceOut> {
  return apiRequest<WorkspaceOut>(`/projects/${projectId}/workspace`, {
    method: 'PUT',
    body: payload,
  })
}

/** Загружает глобальные предпочтения пользователя (просмотренные разделы теории). */
export function loadUserPreferences(signal?: AbortSignal): Promise<UserPreferencesOut> {
  return apiRequest<UserPreferencesOut>('/users/me/preferences', { signal })
}

/** Сохраняет глобальные предпочтения пользователя (список просмотренной теории). */
export function saveUserPreferences(theorySeen: readonly StageId[]): Promise<UserPreferencesOut> {
  return apiRequest<UserPreferencesOut>('/users/me/preferences', {
    method: 'PUT',
    body: {
      theory_seen_tools: mergeMonotonicTools([], theorySeen.map(moduleKey)),
    },
  })
}
