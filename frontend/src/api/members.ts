import { ApiError, apiRequest, errorMessage } from './client'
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

/** Форматирует ошибки управления участниками команды (лимит 7 чел., выход владельца). */
export function formatMemberError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback
  if (
    error.code === 'PROJECT_MEMBER_LIMIT_EXCEEDED' ||
    ((error.status === 409 || error.status === 422) && /7|лимит|limit/i.test(error.message))
  ) {
    return `Достигнут лимит команды: в проекте может быть не более ${MAX_PROJECT_MEMBERS} участников.`
  }
  if (error.code === 'OWNER_CANNOT_LEAVE') {
    return 'Владелец проекта не может покинуть проект.'
  }
  if (error.code === 'MEMBER_ALREADY_EXISTS' || error.code === 'ALREADY_MEMBER') {
    return 'Этот пользователь уже состоит в проекте.'
  }
  if (error.status === 404 || error.code === 'USER_NOT_FOUND') {
    return 'Пользователь с таким email не найден. Попросите участника сначала зарегистрироваться.'
  }
  return errorMessage(error, fallback)
}
