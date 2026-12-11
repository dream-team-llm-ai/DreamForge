import { mockDemoMembers } from './mockBacklog'
import type { ProjectMemberOut, ProjectMemberRole } from './types'

export const MAX_PROJECT_MEMBERS = 7
export const RECOMMENDED_TEAM_MIN = 5

export const MEMBER_ROLE_LABELS: Record<ProjectMemberRole, string> = {
  owner: 'Владелец',
  member: 'Участник',
}

function hasOwn<T extends object>(dict: T, key: string): key is Extract<keyof T, string> {
  return Object.prototype.hasOwnProperty.call(dict, key)
}

function membersKey(email: string) {
  return `dreamforge.members.v1:${email.trim().toLowerCase()}`
}

function defaultMembers(): ProjectMemberOut[] {
  return mockDemoMembers.map(member => ({ ...member }))
}

export function isValidProjectMember(value: unknown): value is ProjectMemberOut {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return (
    typeof record.user_id === 'string' &&
    record.user_id.trim().length > 0 &&
    typeof record.name === 'string' &&
    record.name.trim().length > 0 &&
    typeof record.email === 'string' &&
    record.email.trim().length > 0 &&
    typeof record.role === 'string' &&
    hasOwn(MEMBER_ROLE_LABELS, record.role) &&
    typeof record.joined_at === 'string' &&
    record.joined_at.trim().length > 0
  )
}

function formatNameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? 'Участник'
  const parts = local
    .split(/[._-]+/)
    .map(part => part.trim())
    .filter(Boolean)
  if (!parts.length) return 'Новый участник'
  return parts.map(part => part[0].toUpperCase() + part.slice(1)).join(' ')
}

export function createMockMember(email: string): ProjectMemberOut {
  const normalized = email.trim().toLowerCase()
  return {
    user_id: `user-${crypto.randomUUID().slice(0, 8)}`,
    name: formatNameFromEmail(normalized),
    email: normalized,
    role: 'member',
    joined_at: new Date().toISOString(),
  }
}

export const membersApi = {
  read(email: string): ProjectMemberOut[] {
    try {
      const raw = JSON.parse(localStorage.getItem(membersKey(email)) ?? 'null')
      if (!Array.isArray(raw)) return defaultMembers()
      const valid = raw.filter(isValidProjectMember)
      const deduped: ProjectMemberOut[] = []
      const seenEmails = new Set<string>()
      const seenIds = new Set<string>()
      for (const member of valid) {
        const lowerEmail = member.email.trim().toLowerCase()
        if (seenEmails.has(lowerEmail) || seenIds.has(member.user_id)) continue
        seenEmails.add(lowerEmail)
        seenIds.add(member.user_id)
        deduped.push({ ...member, email: lowerEmail })
        if (deduped.length >= MAX_PROJECT_MEMBERS) break
      }
      if (!deduped.length || !deduped.some(member => member.role === 'owner')) {
        return defaultMembers()
      }
      return deduped
    } catch {
      return defaultMembers()
    }
  },

  save(email: string, members: readonly ProjectMemberOut[]): void {
    localStorage.setItem(membersKey(email), JSON.stringify(members))
  },
}
