import { accountApi, requireUser } from './mockAccount'
import { MockApiError, readStored, writeStored } from './mockStorage'
import type { ProjectMemberAddRequest, ProjectMemberOut, ProjectMemberRole, UserOut } from './types'

export const MAX_PROJECT_MEMBERS = 7
export const RECOMMENDED_TEAM_MIN = 5

export const MEMBER_ROLE_LABELS: Record<ProjectMemberRole, string> = {
  owner: 'Владелец',
  member: 'Участник',
}

function membersKey(projectId: string) {
  return 'dreamforge.members.v1:' + projectId
}

function toMember({ id, name, email }: UserOut, role: ProjectMemberRole): ProjectMemberOut {
  return { user_id: id, name, email, role, joined_at: new Date().toISOString() }
}

export const membersApi = {
  initialize(projectId: string, owner: UserOut): void {
    const members = membersApi.read(projectId)
    writeStored(membersKey(projectId), [toMember(owner, 'owner'), ...members.filter(member =>
      member.role !== 'owner' && member.email !== owner.email,
    )])
  },

  read(projectId: string): ProjectMemberOut[] {
    const members = readStored<ProjectMemberOut[]>(membersKey(projectId), [])
    return Array.isArray(members) ? members : []
  },

  async addMember(projectId: string, userId: string, { email }: ProjectMemberAddRequest): Promise<ProjectMemberOut> {
    requireUser(userId)
    const members = membersApi.read(projectId)
    if (!members.some(member => member.user_id === userId && member.role === 'owner')) {
      throw new MockApiError(403, 'FORBIDDEN', 'Добавлять участников может только владелец проекта.')
    }
    email = email.trim().toLowerCase()
    if (members.some(member => member.email === email)) {
      throw new MockApiError(409, 'EMAIL_ALREADY_EXISTS', 'Пользователь с таким email уже состоит в проекте.')
    }
    if (members.length >= MAX_PROJECT_MEMBERS) {
      throw new MockApiError(409, 'PROJECT_MEMBER_LIMIT_EXCEEDED', 'Достигнут лимит участников проекта.')
    }
    const user = accountApi.findUser(email)
    if (!user) throw new MockApiError(404, 'NOT_FOUND', 'Пользователь с таким email не зарегистрирован.')
    const member = toMember(user, 'member')
    writeStored(membersKey(projectId), [...members, member])
    return member
  },

  async removeMember(projectId: string, userId: string, targetId: string): Promise<void> {
    requireUser(userId)
    const members = membersApi.read(projectId)
    const actor = members.find(member => member.user_id === userId)
    if (!actor || (actor.role !== 'owner' && userId !== targetId)) {
      throw new MockApiError(403, 'FORBIDDEN', 'У вас нет права удалить этого участника.')
    }
    if (members.some(member => member.user_id === targetId && member.role === 'owner')) {
      throw new MockApiError(409, 'OWNER_CANNOT_LEAVE', 'Владелец не может покинуть проект.')
    }
    writeStored(membersKey(projectId), members.filter(member => member.user_id !== targetId))
  },

  syncMemberName(userId: string, name: string, projectIds: readonly string[]): void {
    for (const projectId of projectIds) {
      const members = membersApi.read(projectId)
      if (!members.some(member => member.user_id === userId && member.name !== name)) continue
      writeStored(
        membersKey(projectId),
        members.map(member => (member.user_id === userId ? { ...member, name } : member)),
      )
    }
  },

  transferOrRemoveUser(projectId: string, userId: string): { remainingCount: number; newOwnerId: string | null } {
    const members = membersApi.read(projectId)
    const removed = members.find(member => member.user_id === userId)
    const remaining = members.filter(member => member.user_id !== userId)
    if (remaining.length === 0) {
      if (members.length > 0) writeStored(membersKey(projectId), [])
      return { remainingCount: 0, newOwnerId: null }
    }
    if (removed?.role === 'owner' && !remaining.some(member => member.role === 'owner')) {
      const sorted = [...remaining].sort((a, b) =>
        a.joined_at < b.joined_at ? -1 : a.joined_at > b.joined_at ? 1 : 0,
      )
      const newOwnerId = sorted[0].user_id
      writeStored(
        membersKey(projectId),
        remaining.map(member => (member.user_id === newOwnerId ? { ...member, role: 'owner' } : member)),
      )
      return { remainingCount: remaining.length, newOwnerId }
    }
    if (remaining.length !== members.length) {
      writeStored(membersKey(projectId), remaining)
    }
    return { remainingCount: remaining.length, newOwnerId: null }
  },
}
