import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { DEFAULT_BACKLOG_FILTERS, backlogApi, normalizeBacklogQuery, type BacklogFilters, type BacklogListOptions } from '../../api/backlog'
import { ApiError, errorMessage } from '../../api/client'
import { formatMemberError, membersApi } from '../../api/members'
import { computeSprintCapacity, formatSprintError, sprintsApi } from '../../api/sprints'
import { teamReviewsApi } from '../../api/teamReviews'
import type {
  BacklogItemOut,
  BacklogListResponse,
  ProjectMemberOut,
  SprintDetailOut,
  TeamAvailability,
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

/** Отфильтровывает из доступности команды ушедших участников, отсутствующих в актуальном списке. */
export function filterTeamAvailabilityMembers(
  availability: TeamAvailability,
  members: readonly Pick<ProjectMemberOut, 'user_id'>[],
): TeamAvailability {
  const activeMemberIds = new Set(members.map(member => member.user_id))
  return {
    ...availability,
    members: availability.members.filter(entry => activeMemberIds.has(entry.user_id)),
  }
}

function hasActiveFilters(filters: BacklogFilters): boolean {
  return Boolean(
    filters.search.trim() || filters.item_type || filters.priority || filters.status || filters.executor,
  )
}

function toBacklogListOptions(filters: BacklogFilters): BacklogListOptions {
  return {
    q: normalizeBacklogQuery(filters.search) || undefined,
    type: filters.item_type || undefined,
    priority: filters.priority || undefined,
    status: filters.status || undefined,
    executor: filters.executor || undefined,
  }
}

/** Отменяет debounce-таймеры встреч и досылает несохранённые правки при размонтировании без setState. */
export function flushPendingReviewsOnUnmount(params: {
  timers: Map<string, number>
  pending: ReadonlyMap<string, TeamReviewOut>
  inFlight: ReadonlyMap<TeamReviewOut, Promise<TeamReviewOut>>
  markUnmounted: () => void
  persist: (review: TeamReviewOut) => Promise<TeamReviewOut>
}): number {
  params.markUnmounted()
  for (const timer of params.timers.values()) window.clearTimeout(timer)
  params.timers.clear()
  let flushed = 0
  for (const review of params.pending.values()) {
    if (!params.inFlight.has(review)) {
      flushed += 1
      void params.persist(review).catch(() => undefined)
    }
  }
  return flushed
}

function mergeReviewList(
  fresh: TeamReviewOut[],
  confirmed: TeamReviewOut[],
  pending: ReadonlyMap<string, TeamReviewOut>,
  refreshedId?: string,
): TeamReviewOut[] {
  const merged = new Map(fresh.map(review => [review.id, review]))
  for (const review of confirmed) {
    if (review.id !== refreshedId && pending.has(review.id)) merged.set(review.id, review)
  }
  return [...merged.values()]
}

/** Немедленно сбрасывает отложенные правки спринта и сохраняет состав задач без оптимистичного отката. */
export async function commitSprintItemsChange(params: {
  sprintEditor: Pick<
    ReturnType<typeof useVersionedEditor<SprintDetailOut[], SprintDetailOut[]>>,
    'flush' | 'save'
  >
  sprintId: string
  resolveSprintId?: (id: string) => string
  updateItems: (items: BacklogItemOut[]) => BacklogItemOut[]
}): Promise<void> {
  await params.sprintEditor.flush()
  const targetId = params.resolveSprintId ? params.resolveSprintId(params.sprintId) : params.sprintId
  await params.sprintEditor.save(
    confirmedSprints =>
      confirmedSprints.map(sprint =>
        sprint.id === targetId ? { ...sprint, items: params.updateItems(sprint.items) } : sprint,
      ),
    false,
  )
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
  onBeforeLeaveProject?: () => Promise<void>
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
    onBeforeLeaveProject,
    onLeaveProject,
    onUnauthorized,
  } = params

  // --- Бэклог с серверной фильтрацией ---
  const [backlogState, setBacklogState] = useState<BacklogListResponse>(initialData.backlog)
  const backlog = backlogState.items
  const backlogRef = useRef(backlogState)
  const [backlogFilters, setFilters] = useState<BacklogFilters>(DEFAULT_BACKLOG_FILTERS)
  const filtersRef = useRef(backlogFilters)
  const prevSearchRef = useRef(backlogFilters.search)
  const filterKey = JSON.stringify(toBacklogListOptions(backlogFilters))
  const [filteredBacklogItems, setFilteredBacklogItems] = useState<{
    key: string
    result: BacklogListResponse
  } | null>(null)
  const [backlogFilterStatus, setBacklogFilterStatus] = useState<'idle' | 'loading'>('idle')
  const [backlogError, setBacklogError] = useState('')
  const filterAbortRef = useRef<AbortController | null>(null)
  const filterReqIdRef = useRef(0)

  const setBacklogFilters = useCallback((filters: BacklogFilters) => {
    const next = { ...filters }
    filterAbortRef.current?.abort()
    filterAbortRef.current = null
    filterReqIdRef.current += 1
    filtersRef.current = next
    setFilteredBacklogItems(null)
    setBacklogFilterStatus(hasActiveFilters(filters) ? 'loading' : 'idle')
    setBacklogError('')
    setFilters(next)
  }, [])

  const updateBacklog = useCallback(
    (saved: BacklogListResponse) => {
      if (saved.backlog_version < backlogRef.current.backlog_version) return
      backlogRef.current = saved
      setBacklogState(saved)
      onProjectBacklogVersion(saved.backlog_version)
      setBacklogError('')
    },
    [onProjectBacklogVersion],
  )

  const fetchFilteredBacklog = useCallback(
    async (filters: BacklogFilters): Promise<void> => {
      filterAbortRef.current?.abort()
      const options = toBacklogListOptions(filters)
      const key = JSON.stringify(options)
      const controller = new AbortController()
      filterAbortRef.current = controller
      const reqId = ++filterReqIdRef.current
      setBacklogFilterStatus('loading')

      try {
        const res = await backlogApi.list(projectId, { ...options, signal: controller.signal })
        if (!mountedRef.current || controller.signal.aborted || reqId !== filterReqIdRef.current) return
        if (res.backlog_version < backlogRef.current.backlog_version) return
        setFilteredBacklogItems({ key, result: res })
        if (res.backlog_version > backlogRef.current.backlog_version) {
          const full = await backlogApi.list(projectId, { signal: controller.signal })
          if (!mountedRef.current || controller.signal.aborted || reqId !== filterReqIdRef.current) return
          updateBacklog(full)
          if (full.backlog_version > res.backlog_version) setFilteredBacklogItems(null)
        }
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
    [mountedRef, onUnauthorized, projectId, updateBacklog],
  )

  useEffect(() => {
    if (backlogFilters !== filtersRef.current) return
    const searchChanged = prevSearchRef.current !== backlogFilters.search
    prevSearchRef.current = backlogFilters.search

    if (!hasActiveFilters(backlogFilters)) return

    const delayMs = searchChanged && backlogFilters.search.trim() ? 250 : 0
    if (delayMs === 0) {
      void fetchFilteredBacklog(backlogFilters)
      return
    }

    setBacklogFilterStatus('loading')
    const timer = window.setTimeout(() => {
      if (backlogFilters === filtersRef.current) void fetchFilteredBacklog(backlogFilters)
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
    async <T>(mutation: () => Promise<T>, fallback: (result: T, previous: BacklogListResponse) => BacklogListResponse, returnsList = false): Promise<T> => {
      try {
        return await enqueue('backlog', async () => {
          const result = await mutation()
          if (!mountedRef.current) return result
          filterAbortRef.current?.abort()
          setFilteredBacklogItems(null)
          updateBacklog(fallback(result, backlogRef.current))
          onSaved()

          try {
            if (!returnsList) {
              const full = await backlogApi.list(projectId, { signal: unmountAbortRef.current?.signal })
              if (!mountedRef.current) return result
              updateBacklog(full)
            }
            if (hasActiveFilters(filtersRef.current)) await fetchFilteredBacklog(filtersRef.current)
          } catch (error) {
            if (mountedRef.current && !(error instanceof ApiError && error.status === 401)) {
              setBacklogError('Изменение сохранено. Не удалось синхронизировать бэклог.')
            }
          }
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
    [enqueue, fetchFilteredBacklog, mountedRef, onSaved, projectId, reloadBacklog, unmountAbortRef, updateBacklog],
  )

  const loadAgentBrief = useCallback(
    (itemId: string) => backlogApi.agentBrief(projectId, itemId),
    [projectId],
  )

  // --- Участники (5–7 чел.) ---
  const [members, setMembers] = useState<ProjectMemberOut[]>(initialData.members)
  const membersRef = useRef(members)
  membersRef.current = members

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
        if (id === currentUserId) await onBeforeLeaveProject?.()
        await membersApi.removeMember(projectId, id)
        if (!mountedRef.current) return
        setMembers(current => current.filter(member => member.user_id !== id))
        onSaved()
        if (id === currentUserId) onLeaveProject?.()
      })
    },
    [currentUserId, enqueue, mountedRef, onBeforeLeaveProject, onLeaveProject, onSaved, projectId],
  )

  // --- Спринты ---
  const sprintCreatedIds = useRef(new Map<string, string>())
  const sprintEditor = useVersionedEditor<SprintDetailOut[], SprintDetailOut[]>({
    initial: initialData.sprints,
    load: signal => sprintsApi.listDetails(projectId, signal),
    toView: saved => saved,
    persist: async (confirmed, next, confirm) => {
      const confirmedById = new Map(confirmed.map(sprint => [sprint.id, sprint]))
      const confirmSprint = (sprint: SprintDetailOut) => {
        confirmedById.set(sprint.id, sprint)
        confirm([...confirmedById.values()])
      }
      let mutated = false

      for (const candidate of next) {
        const prev = confirmedById.get(sprintCreatedIds.current.get(candidate.id) ?? candidate.id)
        const sanitizedAvailability = filterTeamAvailabilityMembers(candidate.team_availability, membersRef.current)
        if (!prev) {
          mutated = true
          const created = await sprintsApi.create(projectId, {
            title: candidate.title,
            goal: candidate.goal,
            start_date: candidate.start_date,
            end_date: candidate.end_date,
            team_availability: sanitizedAvailability,
            capacity_unit: candidate.capacity_unit,
            capacity_limit: candidate.capacity_limit,
            implementation_plan: candidate.implementation_plan,
            definition_of_done: candidate.definition_of_done,
            backlog_item_ids: candidate.items.map(item => item.id),
          })
          sprintCreatedIds.current.set(candidate.id, created.id)
          confirmSprint(created)
          continue
        }

        let current = prev
        const metaChanged = sprintMetadataFingerprint(candidate) !== sprintMetadataFingerprint(prev)
        if (metaChanged) {
          mutated = true
          current = await sprintsApi.update(projectId, prev.id, {
            expected_version: current.version,
            title: candidate.title,
            goal: candidate.goal,
            start_date: candidate.start_date,
            end_date: candidate.end_date,
            team_availability: sanitizedAvailability,
            capacity_unit: candidate.capacity_unit,
            capacity_limit: candidate.capacity_limit,
            implementation_plan: candidate.implementation_plan,
            definition_of_done: candidate.definition_of_done,
          })
          confirmSprint(current)
        }

        const prevItemIds = prev.items.map(item => item.id)
        const nextItemIds = candidate.items.map(item => item.id)
        if (JSON.stringify(prevItemIds) !== JSON.stringify(nextItemIds)) {
          mutated = true
          current = await sprintsApi.replaceItems(projectId, prev.id, {
            expected_version: current.version,
            backlog_item_ids: nextItemIds,
          })
          confirmSprint(current)
        }
      }

      if (mutated) onSaved()
      return [...confirmedById.values()]
    },
    debounceMs: 450,
    onUnauthorized,
    mergeOnConflict: (fresh, local, previous) => mergeSprintConflict(
      fresh,
      local.map(sprint => ({ ...sprint, id: sprintCreatedIds.current.get(sprint.id) ?? sprint.id })),
      previous,
    ),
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
    await sprintEditor.serialize(async () => {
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
      sprintEditor.syncFromServer([...sprintEditor.confirmed.current, created], view => [...view, created])
      setActiveSprintId(created.id)
      onSaved()
    })
  }, [members, onSaved, projectId, sprintEditor])

  const startSprint = useCallback(
    async (sprintId: string) => {
      await sprintEditor.flush()
      try {
        await sprintEditor.serialize(async () => {
          const currentVersion = sprintEditor.confirmed.current.find(sprint => sprint.id === sprintId)?.version
          const updated = await sprintsApi.start(projectId, sprintId, currentVersion)
          sprintEditor.syncFromServer(
            sprintEditor.confirmed.current.map(sprint => (sprint.id === updated.id ? updated : sprint)),
          )
          onSaved()
        })
      } catch (error) {
        if (
          error instanceof ApiError &&
          (error.code === 'ACTIVE_SPRINT_EXISTS' ||
            error.code === 'SPRINT_VERSION_CONFLICT' ||
            error.code === 'VERSION_CONFLICT')
        ) {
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
      try {
        await sprintEditor.serialize(async () => {
          const currentVersion = sprintEditor.confirmed.current.find(sprint => sprint.id === sprintId)?.version
          const updated = await sprintsApi.complete(projectId, sprintId, currentVersion)
          sprintEditor.syncFromServer(
            sprintEditor.confirmed.current.map(sprint => (sprint.id === updated.id ? updated : sprint)),
          )
          onSaved()
        })
      } catch (error) {
        if (
          error instanceof ApiError &&
          (error.code === 'SPRINT_VERSION_CONFLICT' || error.code === 'VERSION_CONFLICT')
        ) {
          void sprintEditor.reloadFromLatest()
        }
        throw error
      }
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

  const addSprintItem = useCallback(
    (sprintId: string, item: BacklogItemOut) =>
      commitSprintItemsChange({
        sprintEditor,
        sprintId,
        resolveSprintId: id => sprintCreatedIds.current.get(id) ?? id,
        updateItems: items => (items.some(existing => existing.id === item.id) ? items : [...items, item]),
      }),
    [sprintEditor],
  )

  const removeSprintItem = useCallback(
    (sprintId: string, itemId: string) =>
      commitSprintItemsChange({
        sprintEditor,
        sprintId,
        resolveSprintId: id => sprintCreatedIds.current.get(id) ?? id,
        updateItems: items => items.filter(item => item.id !== itemId),
      }),
    [sprintEditor],
  )

  // --- Встречи команды (Daily / Demo / Retro) ---
  const [teamReviews, setTeamReviews] = useState<TeamReviewOut[]>(initialData.reviews)
  const [reviewEdits, setReviewEdits] = useState<Record<string, TeamReviewOut>>({})
  const reviewsConfirmed = useRef<TeamReviewOut[]>(initialData.reviews)
  const reviewTimersRef = useRef(new Map<string, number>())
  const reviewPendingEditsRef = useRef(new Map<string, TeamReviewOut>())
  const discardedReviewEdits = useRef(new WeakSet<TeamReviewOut>())
  const reviewInFlightRef = useRef(new Map<TeamReviewOut, Promise<TeamReviewOut>>())
  const [reviewConflict, setReviewConflict] = useState<{ id: string; pending: TeamReviewOut } | null>(null)
  const [teamReviewsError, setTeamReviewsError] = useState<{ id: string; message: string } | null>(null)
  const planningMountedRef = useRef(true)
  const isPlanningMounted = useCallback(
    () => Boolean(mountedRef.current && planningMountedRef.current),
    [mountedRef],
  )

  const flushReviewsOnUnmountRef = useRef<() => void>(() => undefined)
  flushReviewsOnUnmountRef.current = () => {
    flushPendingReviewsOnUnmount({
      timers: reviewTimersRef.current,
      pending: reviewPendingEditsRef.current,
      inFlight: reviewInFlightRef.current,
      markUnmounted: () => {
        planningMountedRef.current = false
      },
      persist: review => persistTrackedReview(review),
    })
  }

  useEffect(() => {
    planningMountedRef.current = true
    return () => {
      flushReviewsOnUnmountRef.current()
    }
  }, [])

  const persistTeamReview = useCallback(
    async (next: TeamReviewOut, refreshConfirmed = false): Promise<TeamReviewOut> => {
      try {
        return await enqueue('reviews', async () => {
          if (discardedReviewEdits.current.has(next)) return next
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
          if (!existing && reviewsConfirmed.current.some(review => review.id === next.id)) {
            throw new ApiError(404, 'NOT_FOUND', 'Встреча удалена на сервере.')
          }
          const saved = existing
            ? await teamReviewsApi.update(projectId, next.id, { ...payload, expected_version: existing.version })
            : await teamReviewsApi.create(projectId, payload)
          if (reviewPendingEditsRef.current.get(next.id) === next) {
            reviewPendingEditsRef.current.delete(next.id)
          }
          const latestBase = refreshConfirmed
            ? mergeReviewList(baseList, reviewsConfirmed.current, reviewPendingEditsRef.current, next.id)
            : reviewsConfirmed.current
          reviewsConfirmed.current = latestBase.some(review => review.id === saved.id)
            ? latestBase.map(review => (review.id === saved.id ? saved : review))
            : [saved, ...latestBase]
          if (!isPlanningMounted()) return saved
          setTeamReviews(reviewsConfirmed.current)
          setReviewEdits(current => {
            if (current[next.id] !== next) return current
            const cleaned = { ...current }
            delete cleaned[next.id]
            return cleaned
          })
          setReviewConflict(prev => (prev?.id === next.id ? null : prev))
          setTeamReviewsError(current => current?.id === next.id ? null : current)
          onSaved()
          return saved
        })
      } catch (error) {
        if (isPlanningMounted()) {
          if (error instanceof ApiError && error.code === 'REVIEW_VERSION_CONFLICT') {
            setReviewConflict({ id: next.id, pending: next })
          }
          setTeamReviewsError({ id: next.id, message: errorMessage(error, 'Не удалось сохранить встречу.') })
        }
        throw error
      }
    },
    [enqueue, isPlanningMounted, onSaved, projectId, unmountAbortRef],
  )

  const persistTrackedReview = useCallback((next: TeamReviewOut, refreshConfirmed = false) => {
    const active = reviewInFlightRef.current.get(next)
    if (active) return active
    const operation = persistTeamReview(next, refreshConfirmed).finally(() => {
      reviewInFlightRef.current.delete(next)
    })
    reviewInFlightRef.current.set(next, operation)
    return operation
  }, [persistTeamReview])

  function clearReviewTimer(id: string) {
    const timer = reviewTimersRef.current.get(id)
    if (timer !== undefined) window.clearTimeout(timer)
    reviewTimersRef.current.delete(id)
  }

  const saveTeamReview = useCallback((next: TeamReviewOut, optimistic = false): Promise<TeamReviewOut> => {
    clearReviewTimer(next.id)
    reviewPendingEditsRef.current.set(next.id, next)
    setReviewEdits(current => optimistic || current[next.id] ? { ...current, [next.id]: next } : current)
    if (!optimistic) return persistTrackedReview(next)
    const timer = window.setTimeout(() => {
      reviewTimersRef.current.delete(next.id)
      void persistTrackedReview(next).catch(() => undefined)
    }, 450)
    reviewTimersRef.current.set(next.id, timer)
    return Promise.resolve(next)
  }, [persistTrackedReview])

  const flushReviews = useCallback(async () => {
    while (reviewPendingEditsRef.current.size || reviewInFlightRef.current.size) {
      const operations = new Set(reviewInFlightRef.current.values())
      for (const [id, review] of reviewPendingEditsRef.current) {
        clearReviewTimer(id)
        operations.add(persistTrackedReview(review))
      }
      const results = await Promise.allSettled(operations)
      const failed = results.find(result => result.status === 'rejected')
      if (failed) throw failed.reason
    }
  }, [persistTrackedReview])

  const reloadReviews = useCallback(async () => {
    await enqueue('reviews', async () => {
      const freshReviews = await teamReviewsApi.list(projectId, { signal: unmountAbortRef.current?.signal })
      reviewsConfirmed.current = mergeReviewList(freshReviews, reviewsConfirmed.current, reviewPendingEditsRef.current)
      if (!mountedRef.current) return
      setTeamReviews(reviewsConfirmed.current)
      setSprintsTab('reviews')
    })
  }, [enqueue, mountedRef, projectId, unmountAbortRef])

  const reviewConflictController = {
    conflict: reviewConflict !== null,
    reloadFromLatest: async () => {
      if (!reviewConflict) return
      const { id } = reviewConflict
      const discarded = reviewPendingEditsRef.current.get(id)
      try {
        await enqueue('reviews', async () => {
          const fresh = await teamReviewsApi.list(projectId, { signal: unmountAbortRef.current?.signal })
          const canDiscard = reviewPendingEditsRef.current.get(id) === discarded
          reviewsConfirmed.current = mergeReviewList(
            fresh, reviewsConfirmed.current, reviewPendingEditsRef.current, canDiscard ? id : undefined,
          )
          if (!mountedRef.current) return
          setTeamReviews(reviewsConfirmed.current)
          if (!canDiscard) return
          clearReviewTimer(id)
          if (discarded) discardedReviewEdits.current.add(discarded)
          reviewPendingEditsRef.current.delete(id)
          setReviewEdits(current => {
            const cleaned = { ...current }
            delete cleaned[id]
            return cleaned
          })
          setReviewConflict(current => current?.id === id ? null : current)
          setTeamReviewsError(current => current?.id === id ? null : current)
        })
      } catch (error) {
        if (mountedRef.current) {
          setTeamReviewsError({ id, message: errorMessage(error, 'Не удалось загрузить встречи команды.') })
        }
      }
    },
    overwriteConflict: async () => {
      if (!reviewConflict) return
      const { id, pending } = reviewConflict
      clearReviewTimer(id)
      await persistTrackedReview(reviewPendingEditsRef.current.get(id) ?? pending, true)
    },
  }

  const displayedTeamReviews = useMemo(
    () => teamReviews.map(review => reviewEdits[review.id] ?? review),
    [reviewEdits, teamReviews],
  )

  return {
    backlog,
    backlogCycleTime: backlogState.cycle_time,
    backlogVersion: backlogState.backlog_version,
    backlogFilters,
    setBacklogFilters,
    filteredBacklogItems: filteredBacklogItems?.key === filterKey
      && filteredBacklogItems.result.backlog_version >= backlogState.backlog_version
      ? filteredBacklogItems.result.items
      : undefined,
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
    addSprintItem,
    removeSprintItem,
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
    hasUnsavedReviews: () => reviewPendingEditsRef.current.size > 0 || reviewInFlightRef.current.size > 0,
    reloadReviews,
    reviewConflictController,
    teamReviewsError: teamReviewsError?.message ?? '',
  }
}
