import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { DEFAULT_BACKLOG_FILTERS, backlogApi, type BacklogFilters, type BacklogListOptions } from '../../api/backlog'
import { ApiError, errorMessage } from '../../api/client'
import { formatMemberError, membersApi } from '../../api/members'
import { computeSprintCapacity, formatSprintError, sprintsApi } from '../../api/sprints'
import { teamReviewsApi } from '../../api/teamReviews'
import type {
  BacklogItemOut,
  BacklogListResponse,
  ProjectMemberOut,
  SprintDetailOut,
  TeamReviewOut,
} from '../../api/types'
import type { SprintsSubtab } from '../Sprints'
import { useVersionedEditor } from '../useSaveQueue'
import type { WorkspaceInitialData } from './useWorkspaceData'

type EnqueueFn = <T>(key: string, save: () => Promise<T>) => Promise<T>

function sprintMetadataFingerprint(sprint: SprintDetailOut): string {
  return JSON.stringify({
    title: sprint.title,
    goal: sprint.goal,
    start_date: sprint.start_date,
    end_date: sprint.end_date,
    team_availability: sprint.team_availability,
    capacity_unit: sprint.capacity_unit,
    capacity_limit: sprint.capacity_limit,
    implementation_plan: sprint.implementation_plan,
    definition_of_done: sprint.definition_of_done,
  })
}

function sprintEditableFingerprint(sprint: SprintDetailOut): string {
  return JSON.stringify({
    meta: sprintMetadataFingerprint(sprint),
    status: sprint.status,
    item_ids: sprint.items.map(item => item.id),
  })
}

function mergeSprintConflict(
  latestSprints: SprintDetailOut[],
  localSprints: SprintDetailOut[],
  prevConfirmed: SprintDetailOut[],
): SprintDetailOut[] {
  const prevById = new Map(prevConfirmed.map(sprint => [sprint.id, sprint]))
  const localById = new Map(localSprints.map(sprint => [sprint.id, sprint]))
  const latestById = new Map(latestSprints.map(sprint => [sprint.id, sprint]))
  const merged = latestSprints.map(latest => {
    const local = localById.get(latest.id)
    const prev = prevById.get(latest.id)
    if (!local || !prev || sprintEditableFingerprint(local) === sprintEditableFingerprint(prev)) {
      return latest
    }
    return { ...local, version: latest.version }
  })
  for (const local of localSprints) {
    if (!prevById.has(local.id) && !latestById.has(local.id)) merged.push(local)
  }
  return merged
}

function hasActiveFilters(filters: BacklogFilters): boolean {
  return Boolean(
    filters.search.trim() || filters.item_type || filters.priority || filters.status || filters.executor,
  )
}

function toBacklogListOptions(filters: BacklogFilters, signal?: AbortSignal): BacklogListOptions {
  return {
    q: filters.search.trim() || undefined,
    type: filters.item_type || undefined,
    priority: filters.priority || undefined,
    status: filters.status || undefined,
    executor: filters.executor || undefined,
    signal,
  }
}

/** Управляет состоянием бэклога (с серверной фильтрацией), спринтов, встреч команды и участников. */
export function useWorkspacePlanning(params: {
  projectId: string
  initialData: WorkspaceInitialData
  initialActiveSprintId: string | null
  currentUserId: string
  enqueue: EnqueueFn
  mountedRef: RefObject<boolean>
  unmountAbortRef: RefObject<AbortController | null>
  onProjectBacklogVersion: (version: number) => void
  onSaved: () => void
  onLeaveProject?: () => void
  onUnauthorized?: () => void
}) {
  const {
    projectId,
    initialData,
    initialActiveSprintId,
    currentUserId,
    enqueue,
    mountedRef,
    unmountAbortRef,
    onProjectBacklogVersion,
    onSaved,
    onLeaveProject,
    onUnauthorized,
  } = params

  // --- Бэклог с серверной фильтрацией ---
  const [backlogState, setBacklogState] = useState<BacklogListResponse>(initialData.backlog)
  const backlog = backlogState.items
  const [backlogFilters, setBacklogFilters] = useState<BacklogFilters>(DEFAULT_BACKLOG_FILTERS)
  const filtersRef = useRef(backlogFilters)
  filtersRef.current = backlogFilters
  const prevSearchRef = useRef(backlogFilters.search)
  const [filteredBacklogItems, setFilteredBacklogItems] = useState<BacklogItemOut[] | null>(null)
  const [backlogFilterStatus, setBacklogFilterStatus] = useState<'idle' | 'loading'>('idle')
  const [backlogError, setBacklogError] = useState('')
  const filterAbortRef = useRef<AbortController | null>(null)
  const filterReqIdRef = useRef(0)

  const updateBacklog = useCallback(
    (saved: BacklogListResponse) => {
      setBacklogState(saved)
      onProjectBacklogVersion(saved.backlog_version)
      setBacklogError('')
    },
    [onProjectBacklogVersion],
  )

  const fetchFilteredBacklog = useCallback(
    async (filters: BacklogFilters): Promise<void> => {
      filterAbortRef.current?.abort()
      if (!hasActiveFilters(filters)) {
        filterAbortRef.current = null
        setFilteredBacklogItems(null)
        setBacklogFilterStatus('idle')
        return
      }

      const controller = new AbortController()
      filterAbortRef.current = controller
      const reqId = ++filterReqIdRef.current
      setBacklogFilterStatus('loading')

      try {
        const res = await backlogApi.list(projectId, toBacklogListOptions(filters, controller.signal))
        if (!mountedRef.current || controller.signal.aborted || reqId !== filterReqIdRef.current) return
        setFilteredBacklogItems(res.items)
        onProjectBacklogVersion(res.backlog_version)
        setBacklogError('')
      } catch (error) {
        if (!mountedRef.current || controller.signal.aborted || reqId !== filterReqIdRef.current) return
        if (error instanceof ApiError && error.status === 401) {
          onUnauthorized?.()
          return
        }
        setBacklogError(errorMessage(error, 'Не удалось отфильтровать бэклог.'))
      } finally {
        if (mountedRef.current && reqId === filterReqIdRef.current) {
          setBacklogFilterStatus('idle')
        }
      }
    },
    [mountedRef, onProjectBacklogVersion, onUnauthorized, projectId],
  )

  useEffect(() => {
    const searchChanged = prevSearchRef.current !== backlogFilters.search
    prevSearchRef.current = backlogFilters.search

    if (!hasActiveFilters(backlogFilters)) {
      filterAbortRef.current?.abort()
      filterAbortRef.current = null
      filterReqIdRef.current += 1
      setFilteredBacklogItems(null)
      setBacklogFilterStatus('idle')
      return
    }

    const delayMs = searchChanged && backlogFilters.search.trim() ? 250 : 0
    if (delayMs === 0) {
      void fetchFilteredBacklog(backlogFilters)
      return
    }

    setBacklogFilterStatus('loading')
    const timer = window.setTimeout(() => {
      void fetchFilteredBacklog(backlogFilters)
    }, delayMs)
    return () => {
      window.clearTimeout(timer)
    }
  }, [backlogFilters, fetchFilteredBacklog])

  useEffect(() => {
    return () => {
      filterAbortRef.current?.abort()
    }
  }, [])

  const reloadBacklog = useCallback(async () => {
    const full = await backlogApi.list(projectId, { signal: unmountAbortRef.current?.signal })
    if (!mountedRef.current) return
    updateBacklog(full)
    if (hasActiveFilters(filtersRef.current)) {
      await fetchFilteredBacklog(filtersRef.current)
    }
  }, [fetchFilteredBacklog, mountedRef, projectId, unmountAbortRef, updateBacklog])

  const mutateBacklog = useCallback(
    async <T>(mutation: () => Promise<T>, listAfter?: (res: T) => BacklogListResponse | null): Promise<T> => {
      try {
        return await enqueue('backlog', async () => {
          const result = await mutation()
          const nextList = listAfter?.(result) ?? (await backlogApi.list(projectId))
          if (!mountedRef.current) return result
          updateBacklog(nextList)
          if (hasActiveFilters(filtersRef.current)) {
            await fetchFilteredBacklog(filtersRef.current)
          }
          onSaved()
          return result
        })
      } catch (error) {
        if (error instanceof ApiError && error.code === 'BACKLOG_VERSION_CONFLICT') {
          try {
            await reloadBacklog()
          } catch {
            // Игнорируем вторичную ошибку обновления.
          }
        }
        if (mountedRef.current) {
          setBacklogError(errorMessage(error, 'Не удалось сохранить бэклог.'))
        }
        throw error
      }
    },
    [enqueue, fetchFilteredBacklog, mountedRef, onSaved, projectId, reloadBacklog, updateBacklog],
  )

  const loadAgentBrief = useCallback(
    (itemId: string) => backlogApi.agentBrief(projectId, itemId),
    [projectId],
  )

  // --- Участники (5–7 чел.) ---
  const [members, setMembers] = useState<ProjectMemberOut[]>(initialData.members)

  const addMember = useCallback(
    async (email: string) => {
      try {
        await enqueue('members', async () => {
          const member = await membersApi.addMember(projectId, { email })
          if (!mountedRef.current) return
          setMembers(current => [...current, member])
          onSaved()
        })
      } catch (error) {
        if (
          error instanceof ApiError &&
          (error.code === 'PROJECT_MEMBER_LIMIT_EXCEEDED' ||
            error.code === 'MEMBER_ALREADY_EXISTS' ||
            error.code === 'ALREADY_MEMBER')
        ) {
          void membersApi
            .list(projectId, unmountAbortRef.current?.signal)
            .then(fresh => {
              if (mountedRef.current) setMembers(fresh)
            })
            .catch(() => undefined)
        }
        throw error
      }
    },
    [enqueue, mountedRef, onSaved, projectId, unmountAbortRef],
  )

  const removeMember = useCallback(
    async (id: string) => {
      await enqueue('members', async () => {
        await membersApi.removeMember(projectId, id)
        if (!mountedRef.current) return
        setMembers(current => current.filter(member => member.user_id !== id))
        onSaved()
        if (id === currentUserId) onLeaveProject?.()
      })
    },
    [currentUserId, enqueue, mountedRef, onLeaveProject, onSaved, projectId],
  )

  // --- Спринты ---
  const sprintEditor = useVersionedEditor<SprintDetailOut[], SprintDetailOut[]>({
    initial: initialData.sprints,
    load: signal => sprintsApi.listDetails(projectId, signal),
    toView: saved => saved,
    persist: async (confirmed, next) => {
      const confirmedById = new Map(confirmed.map(sprint => [sprint.id, sprint]))
      const result: SprintDetailOut[] = []
      let mutated = false

      for (const candidate of next) {
        const prev = confirmedById.get(candidate.id)
        if (!prev) {
          mutated = true
          const created = await sprintsApi.create(projectId, {
            title: candidate.title,
            goal: candidate.goal,
            start_date: candidate.start_date,
            end_date: candidate.end_date,
            team_availability: candidate.team_availability,
            capacity_unit: candidate.capacity_unit,
            capacity_limit: candidate.capacity_limit,
            implementation_plan: candidate.implementation_plan,
            definition_of_done: candidate.definition_of_done,
            backlog_item_ids: candidate.items.map(item => item.id),
          })
          result.push(created)
          continue
        }

        let current = prev
        const metaChanged = sprintMetadataFingerprint(candidate) !== sprintMetadataFingerprint(prev)
        if (metaChanged) {
          mutated = true
          current = await sprintsApi.update(projectId, candidate.id, {
            expected_version: current.version,
            title: candidate.title,
            goal: candidate.goal,
            start_date: candidate.start_date,
            end_date: candidate.end_date,
            team_availability: candidate.team_availability,
            capacity_unit: candidate.capacity_unit,
            capacity_limit: candidate.capacity_limit,
            implementation_plan: candidate.implementation_plan,
            definition_of_done: candidate.definition_of_done,
          })
        }

        const prevItemIds = prev.items.map(item => item.id)
        const nextItemIds = candidate.items.map(item => item.id)
        if (JSON.stringify(prevItemIds) !== JSON.stringify(nextItemIds)) {
          mutated = true
          current = await sprintsApi.replaceItems(projectId, candidate.id, {
            expected_version: current.version,
            backlog_item_ids: nextItemIds,
          })
        }

        result.push(current)
      }

      if (mutated) onSaved()
      return result
    },
    debounceMs: 450,
    onUnauthorized,
    mergeOnConflict: mergeSprintConflict,
    formatError: formatSprintError,
  })

  const sprints = useMemo(() => {
    const backlogById = new Map(backlog.map(item => [item.id, item]))
    return sprintEditor.value.map(sprint => {
      const items = sprint.items.flatMap(row => {
        const item = backlogById.get(row.id)
        return item ? [item] : []
      })
      return { ...sprint, items, capacity_summary: computeSprintCapacity({ ...sprint, items }) }
    })
  }, [sprintEditor.value, backlog])

  const [sprintsTab, setSprintsTab] = useState<SprintsSubtab>('plan')
  const [activeSprintId, setActiveSprintId] = useState<string | null>(() => {
    return initialActiveSprintId && initialData.sprints.some(sprint => sprint.id === initialActiveSprintId)
      ? initialActiveSprintId
      : initialData.sprints[0]?.id ?? null
  })

  const createSprint = useCallback(async () => {
    await sprintEditor.flush()
    const current = sprintEditor.confirmed.current
    const number = Math.max(0, ...current.map(sprint => sprint.number)) + 1
    const created = await sprintsApi.create(projectId, {
      title: `Спринт ${number}`,
      team_availability: {
        members: members.map(member => ({ user_id: member.user_id, hours: 0 })),
        reserve_hours: 0,
        notes: '',
      },
      capacity_unit: 'hours',
      capacity_limit: 0,
    })
    sprintEditor.syncFromServer([...current, created])
    setActiveSprintId(created.id)
    onSaved()
  }, [members, onSaved, projectId, sprintEditor])

  const startSprint = useCallback(
    async (sprintId: string) => {
      await sprintEditor.flush()
      try {
        const updated = await sprintsApi.start(projectId, sprintId)
        sprintEditor.syncFromServer(
          sprintEditor.confirmed.current.map(sprint => (sprint.id === updated.id ? updated : sprint)),
        )
        onSaved()
      } catch (error) {
        if (error instanceof ApiError && error.code === 'ACTIVE_SPRINT_EXISTS') {
          void sprintEditor.reloadFromLatest()
        }
        throw error
      }
    },
    [onSaved, projectId, sprintEditor],
  )

  const completeSprint = useCallback(
    async (sprintId: string) => {
      await sprintEditor.flush()
      const updated = await sprintsApi.complete(projectId, sprintId)
      sprintEditor.syncFromServer(
        sprintEditor.confirmed.current.map(sprint => (sprint.id === updated.id ? updated : sprint)),
      )
      onSaved()
    },
    [onSaved, projectId, sprintEditor],
  )

  const reloadSprints = useCallback(
    async (targetId?: string | null) => {
      await sprintEditor.reloadFromLatest()
      const freshSprints = sprintEditor.confirmed.current
      if (targetId && freshSprints.some(sprint => sprint.id === targetId)) {
        setActiveSprintId(targetId)
      } else if (freshSprints.length > 0) {
        setActiveSprintId(freshSprints[freshSprints.length - 1].id)
      }
      setSprintsTab('plan')
    },
    [sprintEditor],
  )

  // --- Встречи команды (Daily / Demo / Retro) ---
  const [teamReviews, setTeamReviews] = useState<TeamReviewOut[]>(initialData.reviews)
  const [reviewEdits, setReviewEdits] = useState<Record<string, TeamReviewOut>>({})
  const reviewsConfirmed = useRef<TeamReviewOut[]>(initialData.reviews)
  const reviewTimersRef = useRef(new Map<string, number>())
  const reviewPendingEditsRef = useRef(new Map<string, TeamReviewOut>())
  const [reviewConflict, setReviewConflict] = useState<{ id: string; pending: TeamReviewOut } | null>(null)
  const [teamReviewsError, setTeamReviewsError] = useState('')

  useEffect(() => {
    const timers = reviewTimersRef.current
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer)
      timers.clear()
    }
  }, [])

  const persistTeamReview = useCallback(
    async (next: TeamReviewOut, refreshConfirmed = false): Promise<TeamReviewOut> => {
      try {
        return await enqueue('reviews', async () => {
          const baseList = refreshConfirmed
            ? await teamReviewsApi.list(projectId, { signal: unmountAbortRef.current?.signal })
            : reviewsConfirmed.current
          const existing = baseList.find(review => review.id === next.id)
          const payload = {
            kind: next.kind,
            sprint_id: next.sprint_id,
            review_date: next.review_date,
            summary: next.summary,
            items: next.items,
          }
          const saved = existing
            ? await teamReviewsApi.update(projectId, next.id, { ...payload, expected_version: existing.version })
            : await teamReviewsApi.create(projectId, payload)
          const latestBase = refreshConfirmed ? baseList : reviewsConfirmed.current
          reviewsConfirmed.current = latestBase.some(review => review.id === saved.id)
            ? latestBase.map(review => (review.id === saved.id ? saved : review))
            : [saved, ...latestBase]
          if (!mountedRef.current) return saved
          setTeamReviews(reviewsConfirmed.current)
          setReviewEdits(current => {
            if (current[next.id] !== next) return current
            const cleaned = { ...current }
            delete cleaned[next.id]
            return cleaned
          })
          setReviewConflict(prev => (prev?.id === next.id ? null : prev))
          setTeamReviewsError('')
          onSaved()
          return saved
        })
      } catch (error) {
        if (mountedRef.current) {
          if (error instanceof ApiError && error.code === 'REVIEW_VERSION_CONFLICT') {
            setReviewConflict({ id: next.id, pending: next })
          }
          setTeamReviewsError(errorMessage(error, 'Не удалось сохранить встречу.'))
        }
        throw error
      }
    },
    [enqueue, mountedRef, onSaved, projectId, unmountAbortRef],
  )

  const saveTeamReview = useCallback(
    (next: TeamReviewOut, optimistic = false, refreshConfirmed = false): Promise<TeamReviewOut> => {
      if (!optimistic) {
        const timer = reviewTimersRef.current.get(next.id)
        if (timer !== undefined) {
          window.clearTimeout(timer)
          reviewTimersRef.current.delete(next.id)
        }
        reviewPendingEditsRef.current.delete(next.id)
        return persistTeamReview(next, refreshConfirmed)
      }

      setReviewEdits(current => ({ ...current, [next.id]: next }))
      reviewPendingEditsRef.current.set(next.id, next)
      const prevTimer = reviewTimersRef.current.get(next.id)
      if (prevTimer !== undefined) window.clearTimeout(prevTimer)

      const timer = window.setTimeout(() => {
        reviewTimersRef.current.delete(next.id)
        const pending = reviewPendingEditsRef.current.get(next.id)
        reviewPendingEditsRef.current.delete(next.id)
        if (!pending) return
        void persistTeamReview(pending, refreshConfirmed).catch(() => undefined)
      }, 450)
      reviewTimersRef.current.set(next.id, timer)
      return Promise.resolve(next)
    },
    [persistTeamReview],
  )

  const flushReviews = useCallback(async () => {
    const pendingEntries = Array.from(reviewPendingEditsRef.current.entries())
    for (const [id, timer] of reviewTimersRef.current.entries()) {
      window.clearTimeout(timer)
      reviewTimersRef.current.delete(id)
    }
    reviewPendingEditsRef.current.clear()
    await Promise.all(pendingEntries.map(([, review]) => persistTeamReview(review)))
  }, [persistTeamReview])

  const reloadReviews = useCallback(async () => {
    await enqueue('reviews', async () => {
      const freshReviews = await teamReviewsApi.list(projectId, { signal: unmountAbortRef.current?.signal })
      reviewsConfirmed.current = freshReviews
      if (!mountedRef.current) return
      setTeamReviews(freshReviews)
      setReviewEdits({})
      setReviewConflict(null)
      setTeamReviewsError('')
      setSprintsTab('reviews')
    })
  }, [enqueue, mountedRef, projectId, unmountAbortRef])

  const reviewConflictController = useMemo(
    () => ({
      conflict: reviewConflict !== null,
      reloadFromLatest: async () => {
        for (const timer of reviewTimersRef.current.values()) window.clearTimeout(timer)
        reviewTimersRef.current.clear()
        reviewPendingEditsRef.current.clear()
        try {
          await enqueue('reviews', async () => {
            const fresh = await teamReviewsApi.list(projectId, { signal: unmountAbortRef.current?.signal })
            reviewsConfirmed.current = fresh
            if (!mountedRef.current) return
            setTeamReviews(fresh)
            setReviewEdits({})
            setReviewConflict(null)
            setTeamReviewsError('')
          })
        } catch (error) {
          if (mountedRef.current) {
            setTeamReviewsError(errorMessage(error, 'Не удалось загрузить встречи команды.'))
          }
        }
      },
      overwriteConflict: async () => {
        const pending = reviewConflict?.pending
        if (!pending) return
        setReviewConflict(null)
        await saveTeamReview(pending, false, true)
      },
    }),
    [enqueue, mountedRef, projectId, reviewConflict, saveTeamReview, unmountAbortRef],
  )

  const displayedTeamReviews = useMemo(
    () => teamReviews.map(review => reviewEdits[review.id] ?? review),
    [reviewEdits, teamReviews],
  )

  return {
    backlog,
    backlogVersion: backlogState.backlog_version,
    backlogFilters,
    setBacklogFilters,
    filteredBacklogItems: filteredBacklogItems ?? undefined,
    backlogFilterStatus,
    backlogError,
    mutateBacklog,
    reloadBacklog,
    loadAgentBrief,
    members,
    addMember,
    removeMember,
    formatMemberError,
    sprintEditor,
    sprints,
    sprintsTab,
    setSprintsTab,
    activeSprintId,
    setActiveSprintId,
    createSprint,
    startSprint,
    completeSprint,
    reloadSprints,
    teamReviews: displayedTeamReviews,
    saveTeamReview,
    flushReviews,
    reloadReviews,
    reviewConflictController,
    teamReviewsError,
  }
}
