import type { CanvasBlockKey, CanvasData, CanvasItem } from './types'

function stringifyLikePython(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(stringifyLikePython).join(', ')}]`
  const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined)
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}: ${stringifyLikePython(v)}`).join(', ')}}`
}

/** Возвращает размер UTF-8 JSON с пробелами ", " и ": " как у Python json.dumps(..., ensure_ascii=False). */
export function pythonJsonByteLength(value: unknown): number {
  return new TextEncoder().encode(stringifyLikePython(value)).length
}

export const CANVAS_BLOCK_KEYS: readonly CanvasBlockKey[] = [
  'problem',
  'solution',
  'key_metrics',
  'uvp',
  'unfair_advantage',
  'channels',
  'customer_segments',
  'cost_structure',
  'revenue_streams',
] as const

export function createEmptyCanvas(): CanvasData {
  return {
    problem: [],
    solution: [],
    key_metrics: [],
    uvp: [],
    unfair_advantage: [],
    channels: [],
    customer_segments: [],
    cost_structure: [],
    revenue_streams: [],
  }
}

export function createDemoCanvas(): CanvasData {
  return {
    problem: [
      { id: 'canvas-problem-1', text: 'Студенты забывают отменять ненужные подписки до очередного списания' },
      { id: 'canvas-problem-2', text: 'Трудно увидеть общую сумму регулярных трат по всем сервисам' },
    ],
    solution: [
      { id: 'canvas-solution-1', text: 'Автоматический разбор банковской выписки и напоминания о дате списания' },
    ],
    key_metrics: [
      { id: 'canvas-metrics-1', text: 'Доля пользователей, нашедших хотя бы 1 забытую подписку за 1 минуту' },
    ],
    uvp: [
      { id: 'canvas-uvp-1', text: 'Контроль всех подписок за минуту без ручного ввода и привязки карты' },
    ],
    unfair_advantage: [
      { id: 'canvas-advantage-1', text: 'Локальный словарь мерчантов популярных студенческих сервисов' },
    ],
    channels: [
      { id: 'canvas-channels-1', text: 'Студенческие чаты и каналы кампуса' },
    ],
    customer_segments: [
      { id: 'canvas-segments-1', text: 'Студенты 18–23 лет с 3+ регулярными цифровыми подписками' },
    ],
    cost_structure: [
      { id: 'canvas-cost-1', text: 'Хостинг бэкенда, домен и время команды разработки' },
    ],
    revenue_streams: [
      { id: 'canvas-revenue-1', text: 'Freemium: базовый учёт бесплатно, расширенная аналитика по подписке' },
    ],
  }
}

function isCanvasItem(value: unknown): value is CanvasItem {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return typeof record.id === 'string' && typeof record.text === 'string'
}

/** Проверяет наличие ровно 9 блоков Lean Canvas без посторонних полей. */
export function hasExactCanvasBlocks(value: unknown): value is CanvasData {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const record = value as Record<string, unknown>

  const keys = Object.keys(record)
  if (keys.length !== CANVAS_BLOCK_KEYS.length) return false

  return CANVAS_BLOCK_KEYS.every((blockKey) => {
    const items = record[blockKey]
    return Array.isArray(items) && items.every(isCanvasItem)
  })
}

/** Проверяет, что все идентификаторы элементов Lean Canvas непустые и уникальны. */
export function validateCanvasUniqueIds(data: CanvasData): boolean {
  const seen = new Set<string>()
  for (const blockKey of CANVAS_BLOCK_KEYS) {
    for (const item of data[blockKey]) {
      const id = item.id.trim()
      if (!id || seen.has(id)) return false
      seen.add(id)
    }
  }
  return true
}

function normalizeCanvas(value: unknown): CanvasData | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const normalized = createEmptyCanvas()
  for (const blockKey of CANVAS_BLOCK_KEYS) {
    const raw = record[blockKey]
    if (!Array.isArray(raw)) return null
    normalized[blockKey] = raw
      .filter(isCanvasItem)
      .map((item) => ({ id: item.id, text: item.text }))
  }
  return validateCanvasUniqueIds(normalized) ? normalized : null
}

function storageKey(email: string): string {
  return `dreamforge.canvas.v1:${email.trim().toLowerCase()}`
}

export const canvasApi = {
  read(email: string): CanvasData {
    try {
      const raw = JSON.parse(localStorage.getItem(storageKey(email)) ?? 'null') as unknown
      const normalized = normalizeCanvas(raw)
      if (normalized) return normalized
    } catch {
      // Возвращаем демо-состояние, если localStorage недоступен или повреждён.
    }
    return createDemoCanvas()
  },

  save(email: string, value: CanvasData): void {
    localStorage.setItem(storageKey(email), JSON.stringify(value))
  },
}
