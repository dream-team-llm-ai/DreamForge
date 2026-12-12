import type { ErrorCode } from './types'

export class MockApiError extends Error {
  constructor(public readonly status: number, public readonly code: ErrorCode, message: string) {
    super(message)
  }
}

export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof MockApiError ? error.message : fallback
}

export function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function writeStored(key: string, value: unknown): void {
  localStorage.setItem(key, JSON.stringify(value))
}

export function checkVersion(expected: number, actual: number, code: ErrorCode): void {
  if (expected !== actual) {
    throw new MockApiError(409, code, 'Данные уже изменились. Обновите страницу, чтобы получить актуальную версию.')
  }
}

type VersionedRow = { id: string; project_id: string; version: number; created_at: string; updated_at: string }

export function saveVersionedRows<T extends VersionedRow>(
  projectId: string, current: readonly T[], edits: readonly T[], conflict: ErrorCode,
): T[] {
  const before = new Map(current.map(item => [item.id, item]))
  const now = new Date().toISOString()
  return edits.map(item => {
    const stored = before.get(item.id)
    checkVersion(item.version, stored?.version ?? 0, conflict)
    if (stored && JSON.stringify(stored) === JSON.stringify(item)) return stored
    return {
      ...item, project_id: projectId, version: (stored?.version ?? 0) + 1,
      created_at: stored?.created_at ?? now, updated_at: now,
    }
  })
}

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

const targetResources = [
  'ikr', 'smarter', 'research', 'researchAnalysis', 'canvas', 'story_map',
  'backlog', 'sprints', 'teamReviews',
] as const

export type TargetResource = (typeof targetResources)[number]

export function snapshotProjectTargets(
  projectId: string,
  resources: readonly TargetResource[] = targetResources,
): Map<string, string | null> {
  const snapshot = new Map<string, string | null>()
  for (const resource of resources) {
    const k = 'dreamforge.' + resource + '.v1:' + projectId
    snapshot.set(k, localStorage.getItem(k))
  }
  return snapshot
}

export function restoreProjectTargets(snapshot: Map<string, string | null>): void {
  for (const [k, value] of snapshot) {
    if (value === null) localStorage.removeItem(k)
    else localStorage.setItem(k, value)
  }
}
