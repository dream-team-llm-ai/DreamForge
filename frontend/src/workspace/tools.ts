import { isTheoryTab, type StageId, type ToolId } from './panels'

export const tools: Record<ToolId, { label: string; icon: string }> = {
  overview: { label: 'Обзор проекта', icon: 'overview' },
  ikr: { label: 'ИКР', icon: 'idea' },
  research: { label: 'План исследования', icon: 'search' },
  smarter: { label: 'SMARTER', icon: 'target' },
  canvas: { label: 'Canvas', icon: 'canvas' },
  stories: { label: 'User Story Map', icon: 'layers' },
  backlog: { label: 'Бэклог', icon: 'backlog' },
  sprints: { label: 'Спринты', icon: 'calendar' },
  'theory-ikr': { label: 'Теория: ИКР', icon: 'theory-tab' },
  trainer: { label: 'ИИ-тренер', icon: 'trainer' },
  'theory-smarter': { label: 'Теория: SMARTER', icon: 'theory-tab' },
  'theory-research': { label: 'Теория: План исследования', icon: 'theory-tab' },
  'theory-canvas': { label: 'Теория: Canvas', icon: 'theory-tab' },
  'theory-stories': { label: 'Теория: User Story Map', icon: 'theory-tab' },
  'theory-backlog': { label: 'Теория: Бэклог', icon: 'theory-tab' },
  'theory-sprints': { label: 'Теория: Спринты', icon: 'theory-tab' },
}

export const toolIds = Object.keys(tools) as ToolId[]
export const pickerToolIds = toolIds.filter(tool => !isTheoryTab(tool) || tool === 'theory-ikr')

export const groups: { label: string; items: StageId[] }[] = [
  { label: 'Исследование', items: ['ikr', 'research'] },
  { label: 'Проектирование', items: ['smarter', 'canvas', 'stories'] },
  { label: 'Разработка', items: ['backlog', 'sprints'] },
]
