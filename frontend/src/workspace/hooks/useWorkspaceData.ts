import { useEffect, useState } from 'react'
import { getArtifact, materialsApi, type NormalizedArtifactOut } from '../../api/artifacts'
import { backlogApi } from '../../api/backlog'
import { ApiError, errorMessage } from '../../api/client'
import { membersApi } from '../../api/members'
import { projectApi } from '../../api/projects'
import { sprintsApi } from '../../api/sprints'
import { teamReviewsApi } from '../../api/teamReviews'
import { trainerApi } from '../../api/trainer'
import type {
  BacklogListResponse,
  DialogDetailOut,
  DialogOut,
  MaterialOut,
  ProjectMemberOut,
  ProjectOverviewOut,
  SprintDetailOut,
  TeamReviewOut,
  UserPreferencesOut,
  WorkspaceOut,
} from '../../api/types'
import { loadUserPreferences, loadWorkspace } from '../workspaceStorage'

export interface WorkspaceInitialData {
  workspace: WorkspaceOut
  preferences: UserPreferencesOut
  overview: ProjectOverviewOut
  members: ProjectMemberOut[]
  ikr: NormalizedArtifactOut<'ikr'>
  researchPlan: NormalizedArtifactOut<'research_plan'>
  researchAnalysis: NormalizedArtifactOut<'research_analysis'>
  smarter: NormalizedArtifactOut<'smarter'>
  canvas: NormalizedArtifactOut<'canvas'>
  storyMap: NormalizedArtifactOut<'story_map'>
  materials: MaterialOut[]
  backlog: BacklogListResponse
  sprints: SprintDetailOut[]
  reviews: TeamReviewOut[]
  dialogs: DialogOut[]
  activeDialog: DialogDetailOut | null
}

export type WorkspaceLoadState =
  | { status: 'loading'; reloadNonce: number }
  | { status: 'error'; error: string; retry: () => void }
  | { status: 'ready'; data: WorkspaceInitialData; reloadNonce: number }

export function sortDialogsByActivity(dialogs: readonly DialogOut[]): DialogOut[] {
  return [...dialogs].sort((a, b) => b.last_activity_at.localeCompare(a.last_activity_at))
}

async function fetchInitialWorkspaceData(
  projectId: string,
  signal: AbortSignal,
): Promise<WorkspaceInitialData> {
  const [
    workspace,
    preferences,
    overview,
    members,
    ikr,
    researchPlan,
    researchAnalysis,
    smarter,
    canvas,
    storyMap,
    materials,
    backlog,
    sprints,
    reviews,
    rawDialogs,
  ] = await Promise.all([
    loadWorkspace(projectId, signal),
    loadUserPreferences(signal),
    projectApi.getOverview(projectId, signal),
    membersApi.list(projectId, signal),
    getArtifact(projectId, 'ikr', signal),
    getArtifact(projectId, 'research_plan', signal),
    getArtifact(projectId, 'research_analysis', signal),
    getArtifact(projectId, 'smarter', signal),
    getArtifact(projectId, 'canvas', signal),
    getArtifact(projectId, 'story_map', signal),
    materialsApi.list(projectId, { signal }),
    backlogApi.list(projectId, { signal }),
    sprintsApi.listDetails(projectId, signal),
    teamReviewsApi.list(projectId, { signal }),
    trainerApi.listDialogs(projectId, signal),
  ])

  const dialogs = sortDialogsByActivity(rawDialogs)
  const savedDialogId = workspace.state.active_dialog_id
  let activeDialog: DialogDetailOut | null = null
  if (savedDialogId && dialogs.some(dialog => dialog.id === savedDialogId)) {
    try {
      activeDialog = await trainerApi.getDialog(projectId, savedDialogId, signal)
    } catch (error) {
      if (signal.aborted) throw error
      if (!(error instanceof ApiError && error.status === 404)) throw error
    }
  }

  return {
    workspace,
    preferences,
    overview,
    members,
    ikr,
    researchPlan,
    researchAnalysis,
    smarter,
    canvas,
    storyMap,
    materials,
    backlog,
    sprints,
    reviews,
    dialogs,
    activeDialog,
  }
}

/** Загружает начальный срез рабочего пространства проекта и возвращает discriminated union состояния. */
export function useWorkspaceInitialData(
  projectId: string,
  onUnauthorized?: () => void,
): WorkspaceLoadState {
  const [initialData, setInitialData] = useState<WorkspaceInitialData | null>(null)
  const [loadError, setLoadError] = useState('')
  const [reloadNonce, setReloadNonce] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setInitialData(null)
    setLoadError('')

    void fetchInitialWorkspaceData(projectId, controller.signal)
      .then(data => {
        if (controller.signal.aborted) return
        setInitialData(data)
      })
      .catch(error => {
        if (controller.signal.aborted) return
        if (error instanceof ApiError && error.status === 401) {
          onUnauthorized?.()
          return
        }
        setLoadError(errorMessage(error, 'Не удалось загрузить рабочее пространство проекта.'))
      })

    return () => controller.abort()
  }, [projectId, reloadNonce, onUnauthorized])

  if (loadError) {
    return {
      status: 'error',
      error: loadError,
      retry: () => setReloadNonce(n => n + 1),
    }
  }

  if (!initialData) {
    return { status: 'loading', reloadNonce }
  }

  return { status: 'ready', data: initialData, reloadNonce }
}
