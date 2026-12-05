import type { ToolId } from './panels'

export const tools: Record<ToolId, { label: string; icon: string }> = {
  overview: { label: 'Обзор проекта', icon: 'overview' },
  ikr: { label: 'ИКР', icon: 'idea' },
  research: { label: 'План исследования', icon: 'search' },
  smarter: { label: 'SMARTER', icon: 'target' },
  canvas: { label: 'Canvas', icon: 'canvas' },
  stories: { label: 'User Story Map', icon: 'layers' },
  backlog: { label: 'Бэклог', icon: 'backlog' },
  sprints: { label: 'Спринты', icon: 'calendar' },
  materials: { label: 'Материалы', icon: 'materials' },
  trainer: { label: 'ИИ-тренер', icon: 'trainer' },
  'theory-ikr': { label: 'Теория: ИКР', icon: 'theory-tab' },
  'theory-smarter': { label: 'Теория: SMARTER', icon: 'theory-tab' },
  'theory-research': { label: 'Теория: исследование', icon: 'theory-tab' },
}

export const toolIds = Object.keys(tools) as ToolId[]
export const pickerToolIds = toolIds.filter(tool => !tool.startsWith('theory-'))

export const groups: { label: string; items: ToolId[] }[] = [
  { label: 'Исследование', items: ['ikr', 'research'] },
  { label: 'Проектирование', items: ['smarter', 'canvas', 'stories'] },
  { label: 'Разработка', items: ['backlog', 'sprints'] },
]
