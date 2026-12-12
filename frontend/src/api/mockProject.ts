import { requireUser } from './mockAccount'
import { backlogApi } from './mockBacklog'
import { membersApi } from './mockMembers'
import { MockApiError, readStored, writeStored } from './mockStorage'
import type { OnboardingOut, ProjectCreate, ProjectOut, ProjectUpdate } from './types'

export type Project = ProjectOut
export const projectDescriptionLimit = 500

type StoredProject = { ownerId: string; project: ProjectOut }
const projectsKey = 'dreamforge.projects.v2'
const projectResources = [
  'ikr', 'smarter', 'research', 'researchAnalysis', 'canvas', 'story_map',
  'backlog', 'sprints', 'teamReviews', 'materials', 'dialogs', 'members', 'onboarding',
] as const

function removeProjectWorkspaceKeys(projectId: string, knownUserIds: readonly string[]): void {
  for (const uid of knownUserIds) {
    localStorage.removeItem(`dreamforge.workspace.v1:${uid}:${projectId}`)
  }
  if (typeof localStorage.length !== 'number' || typeof localStorage.key !== 'function') return
  const suffix = `:${projectId}`
  const keysToDelete: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key && key.startsWith('dreamforge.workspace.v1:') && key.endsWith(suffix)) {
      keysToDelete.push(key)
    }
  }
  for (const key of keysToDelete) {
    localStorage.removeItem(key)
  }
}

function deleteProjectResources(projectId: string, knownUserIds: readonly string[]): void {
  for (const resource of projectResources) {
    localStorage.removeItem(`dreamforge.${resource}.v1:${projectId}`)
  }
  removeProjectWorkspaceKeys(projectId, knownUserIds)
}
const emptyOnboarding: OnboardingOut = {
  idea_summary: '', needs_idea_help: false, team_info: '', experience_level: '',
}

function newProject(title: string, description = ''): ProjectOut {
  const now = new Date().toISOString()
  return {
    id: crypto.randomUUID(), title, description, onboarding_completed: false,
    onboarding: { ...emptyOnboarding }, backlog_version: 0, created_at: now, updated_at: now,
  }
}

function accessibleProjects(userId: string): StoredProject[] {
  requireUser(userId)
  return readStored<StoredProject[]>(projectsKey, []).filter(({ ownerId, project }) =>
    ownerId === userId || membersApi.read(project.id).some(member => member.user_id === userId),
  )
}

function saveProject(project: ProjectOut): ProjectOut {
  const saved = { ...project, updated_at: new Date().toISOString() }
  const projects = readStored<StoredProject[]>(projectsKey, [])
  writeStored(projectsKey, projects.map(entry => entry.project.id === project.id ? { ...entry, project: saved } : entry))
  return saved
}

function validateProject(title: string, description: string): void {
  if (!title || title.length > 200 || description.length > projectDescriptionLimit) {
    throw new MockApiError(422, 'VALIDATION_ERROR', 'Проверьте название и описание проекта.')
  }
}

export function requireProjectAccess(userId: string, projectId: string): ProjectOut {
  const entry = accessibleProjects(userId).find(({ project }) => project.id === projectId)
  if (!entry) throw new MockApiError(404, 'NOT_FOUND', 'Проект не найден / нет доступа')
  return { ...entry.project, backlog_version: backlogApi.read(projectId).backlog_version }
}

export const projectApi = {
  async listProjects(userId: string): Promise<ProjectOut[]> {
    return accessibleProjects(userId).map(({ project }) => ({ ...project, backlog_version: backlogApi.read(project.id).backlog_version }))
  },

  async getProject(userId: string, projectId: string): Promise<ProjectOut> {
    return requireProjectAccess(userId, projectId)
  },

  async createProject(userId: string, { title, description = '' }: ProjectCreate): Promise<ProjectOut> {
    const user = requireUser(userId)
    title = title.trim()
    validateProject(title, description)
    const project = newProject(title, description)
    membersApi.initialize(project.id, user)
    writeStored(projectsKey, [...readStored<StoredProject[]>(projectsKey, []), { ownerId: userId, project }])
    return project
  },

  async updateProject(userId: string, projectId: string, payload: ProjectUpdate): Promise<ProjectOut> {
    const project = requireProjectAccess(userId, projectId)
    const title = payload.title?.trim() ?? project.title
    const description = payload.description ?? project.description
    validateProject(title, description)
    return saveProject({ ...project, title, description })
  },

  async completeOnboarding(userId: string, projectId: string, onboarding: OnboardingOut): Promise<ProjectOut> {
    const project = requireProjectAccess(userId, projectId)
    return saveProject({ ...project, onboarding, onboarding_completed: true })
  },

  syncUserNameInProjects(userId: string, name: string): void {
    const projectIds = readStored<StoredProject[]>(projectsKey, []).map(entry => entry.project.id)
    if (projectIds.length > 0) {
      membersApi.syncMemberName(userId, name, projectIds)
    }
  },

  cleanupUserProjects(userId: string): void {
    const projects = readStored<StoredProject[]>(projectsKey, [])
    const nextProjects: StoredProject[] = []
    let changed = false

    for (const entry of projects) {
      const members = membersApi.read(entry.project.id)
      const isMember = members.some(member => member.user_id === userId)
      if (entry.ownerId !== userId && !isMember) {
        nextProjects.push(entry)
        continue
      }

      changed = true
      const { remainingCount, newOwnerId } = membersApi.transferOrRemoveUser(entry.project.id, userId)
      if (remainingCount === 0) {
        deleteProjectResources(entry.project.id, [userId, ...members.map(member => member.user_id)])
        continue
      }

      const fallbackOwner = entry.ownerId === userId
        ? (membersApi.read(entry.project.id).find(member => member.role === 'owner')?.user_id ?? entry.ownerId)
        : entry.ownerId
      nextProjects.push({ ...entry, ownerId: newOwnerId ?? fallbackOwner })
      localStorage.removeItem(`dreamforge.workspace.v1:${userId}:${entry.project.id}`)
    }

    if (changed) {
      writeStored(projectsKey, nextProjects)
    }
  },
}
