import { apiRequest } from './client'
import type { ProjectMemberAddRequest, ProjectMemberOut, ProjectMemberRole } from './types'

export const MAX_PROJECT_MEMBERS = 7
export const RECOMMENDED_TEAM_MIN = 5

export const MEMBER_ROLE_LABELS: Record<ProjectMemberRole, string> = {
  owner: 'Владелец',
  member: 'Участник',
}

/** HTTP-клиент управления участниками проекта (5–7 человек). */
export const membersApi = {
  /** Возвращает список участников проекта. */
  list(projectId: string, signal?: AbortSignal): Promise<ProjectMemberOut[]> {
    return apiRequest<ProjectMemberOut[]>(`/projects/${projectId}/members`, { signal })
  },

  /** Добавляет участника в проект по email (доступно только владельцу). */
  addMember(projectId: string, payload: ProjectMemberAddRequest): Promise<ProjectMemberOut> {
    return apiRequest<ProjectMemberOut>(`/projects/${projectId}/members`, {
      method: 'POST',
      body: { email: payload.email.trim().toLowerCase() },
    })
  },

  /** Удаляет участника из проекта или выполняет выход участника. */
  removeMember(projectId: string, userId: string): Promise<void> {
    return apiRequest<void>(`/projects/${projectId}/members/${userId}`, {
      method: 'DELETE',
    })
  },
}
