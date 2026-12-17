import { useEffect, useRef, useState } from 'react'
import { ApiError, errorMessage } from '../api/client'

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

export function formatArtifactSaveStatus(
  saveStatus?: SaveStatus,
  error?: string,
): { tone: SaveStatus; label: string } {
  if (error || saveStatus === 'error') return { tone: 'error', label: 'Ошибка сохранения' }
  if (saveStatus === 'saving') return { tone: 'saving', label: 'Сохраняется…' }
  if (saveStatus === 'saved') return { tone: 'saved', label: 'Сохранено' }
  return { tone: 'idle', label: 'Автосохранение' }
}

export function useSaveQueue(onUnauthorized?: () => void) {
  const pending = useRef(new Map<string, Promise<unknown>>())
  const onUnauthorizedRef = useRef(onUnauthorized)
  onUnauthorizedRef.current = onUnauthorized

  return function enqueue<T>(key: string, save: () => Promise<T>): Promise<T> {
    const previous = pending.current.get(key) ?? Promise.resolve()
    const result = previous.catch(() => undefined).then(save)
    pending.current.set(key, result)
    function release() {
      if (pending.current.get(key) === result) pending.current.delete(key)
    }
    void result.then(release, error => {
      release()
      if (error instanceof ApiError && error.status === 401) onUnauthorizedRef.current?.()
    })
    return result
  }
}

/** Сбрасывает активный debounce-таймер при размонтировании и досылает несохранённые правки без setState. */
export function runUnmountDebounceFlush(params: {
  hasTimer: boolean
  pendingId: number | null
  reloadEpoch: number
  hasInFlight: boolean
  clearTimer: () => void
  abortLoad: () => void
  markUnmounted: () => void
  flushPending: (id: number) => Promise<void>
}): boolean {
  params.markUnmounted()
  params.clearTimer()
  params.abortLoad()
  if (
    params.hasTimer &&
    params.pendingId !== null &&
    params.pendingId > params.reloadEpoch &&
    !params.hasInFlight
  ) {
    void params.flushPending(params.pendingId).catch(() => undefined)
    return true
  }
  return false
}

export interface VersionedEditorOptions<View, Saved> {
  initial: Saved
  load: (signal?: AbortSignal) => Promise<Saved>
  toView: (saved: Saved, previous?: View) => View
  persist: (confirmed: Saved, next: View, confirm: (saved: Saved) => void) => Promise<Saved>
  debounceMs?: number
  onUnauthorized?: () => void
  mergeOnConflict?: (latestSaved: Saved, localView: View, previousConfirmed: Saved) => View
  formatError?: (error: unknown, fallback: string) => string
}

export function useVersionedEditor<View, Saved>({
  initial,
  load,
  toView,
  persist,
  debounceMs = 450,
  onUnauthorized,
  mergeOnConflict,
  formatError = errorMessage,
}: VersionedEditorOptions<View, Saved>) {
  const confirmed = useRef(initial)
  const [value, setValue] = useState(() => toView(initial))
  const valueRef = useRef(value)
  const [error, setError] = useState('')
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle')
  const [conflict, setConflict] = useState(false)
  const latest = useRef(0)
  const saves = useRef(new Map<number, Promise<void>>())
  const reloadEpoch = useRef(0)
  const unsaved = useRef<number | null>(null)
  const applyingExternalCount = useRef(0)
  const debounceTimer = useRef<number | null>(null)
  const mountedRef = useRef(true)
  const loadAbortRef = useRef<AbortController | null>(null)

  const loadRef = useRef(load)
  loadRef.current = load
  const toViewRef = useRef(toView)
  toViewRef.current = toView
  const persistRef = useRef(persist)
  persistRef.current = persist
  const mergeOnConflictRef = useRef(mergeOnConflict)
  mergeOnConflictRef.current = mergeOnConflict
  const formatErrorRef = useRef(formatError)
  formatErrorRef.current = formatError

  const enqueue = useSaveQueue(onUnauthorized)

  function clearTimer() {
    if (debounceTimer.current !== null) {
      window.clearTimeout(debounceTimer.current)
      debounceTimer.current = null
    }
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      runUnmountDebounceFlush({
        hasTimer: debounceTimer.current !== null,
        pendingId: unsaved.current,
        reloadEpoch: reloadEpoch.current,
        hasInFlight: unsaved.current !== null && saves.current.has(unsaved.current),
        clearTimer,
        abortLoad: () => loadAbortRef.current?.abort(),
        markUnmounted: () => {
          mountedRef.current = false
        },
        flushPending: id => runSave(id, valueRef.current, false, true),
      })
    }
  }, [])

  async function runSave(
    id: number,
    next: View | ((saved: Saved) => View),
    refreshConfirmed: boolean,
    silentError: boolean,
  ): Promise<void> {
    const isFunctional = typeof next === 'function'
    const existing = saves.current.get(id)
    if (existing) return existing
    const operation = enqueue('editor', async () => {
      try {
        if (id <= reloadEpoch.current) return
        if (isFunctional && unsaved.current !== null && unsaved.current < id) {
          throw new ApiError(409, 'DRAFT_STALE', 'Сначала сохраните изменения, оставшиеся в редакторе.')
        }
        let candidate = next
        let baseConfirmed = confirmed.current
        if (refreshConfirmed && !isFunctional) {
          const controller = new AbortController()
          loadAbortRef.current?.abort()
          loadAbortRef.current = controller
          const fresh = await loadRef.current(controller.signal)
          if (!mountedRef.current || controller.signal.aborted || id <= reloadEpoch.current) return
          if (mergeOnConflictRef.current) {
            candidate = mergeOnConflictRef.current(fresh, valueRef.current, confirmed.current)
          }
          baseConfirmed = fresh
        }
        const proposed = isFunctional
          ? (candidate as (saved: Saved) => View)(baseConfirmed)
          : (candidate as View)
        const saved = await persistRef.current(baseConfirmed, proposed, partial => {
          confirmed.current = partial
        })
        if (id <= reloadEpoch.current) return
        confirmed.current = saved
        if (isFunctional || unsaved.current === id) unsaved.current = null
        if (!mountedRef.current) return
        if (id === latest.current || isFunctional) {
          latest.current = Math.max(latest.current, id)
          const synced = toViewRef.current(saved, valueRef.current)
          valueRef.current = synced
          setValue(synced)
          setConflict(false)
          setError('')
          setSaveStatus('saved')
        }
      } catch (err) {
        if (!mountedRef.current) throw err
        if (!silentError && id > reloadEpoch.current && (id === latest.current || isFunctional)) {
          const isConflict = err instanceof ApiError && err.code.endsWith('_VERSION_CONFLICT')
          if (isConflict && !isFunctional) setConflict(true)
          setError(formatErrorRef.current(err, 'Не удалось сохранить изменения. Введённые данные сохранены в редакторе.'))
          setSaveStatus('error')
        }
        throw err
      }
    })
    saves.current.set(id, operation)
    try {
      await operation
    } finally {
      saves.current.delete(id)
    }
  }

  async function save(
    next: View | ((saved: Saved) => View),
    optimistic = true,
    refreshConfirmed = false,
    silentError = false,
  ): Promise<void> {
    clearTimer()
    const id = ++latest.current
    const isFunctional = typeof next === 'function'
    setSaveStatus('saving')
    if (optimistic && !isFunctional) {
      unsaved.current = id
      valueRef.current = next
      setValue(next)
    }
    if (isFunctional) applyingExternalCount.current += 1
    try {
      await runSave(id, next, refreshConfirmed, silentError)
    } finally {
      if (isFunctional) applyingExternalCount.current = Math.max(0, applyingExternalCount.current - 1)
    }
  }

  function change(next: View) {
    if (applyingExternalCount.current > 0) return
    clearTimer()
    const id = ++latest.current
    unsaved.current = id
    valueRef.current = next
    setValue(next)
    setSaveStatus('saving')
    if (debounceMs <= 0) {
      void runSave(id, next, false, false).catch(() => undefined)
      return
    }
    debounceTimer.current = window.setTimeout(() => {
      debounceTimer.current = null
      void runSave(id, valueRef.current, false, false).catch(() => undefined)
    }, debounceMs)
  }

  function serialize<T>(operation: () => Promise<T>): Promise<T> {
    return enqueue('editor', operation)
  }

  async function flush(): Promise<void> {
    clearTimer()
    await Promise.all(saves.current.values())
    await serialize(async () => undefined)
    while (unsaved.current !== null || saves.current.size > 0) {
      clearTimer()
      const id = unsaved.current
      if (id !== null) await runSave(id, valueRef.current, false, false)
      else await Promise.all(saves.current.values())
    }
  }

  function syncFromServer(saved: Saved, preserveEdits?: (view: View) => View) {
    if (!mountedRef.current) return
    if (unsaved.current !== null) {
      confirmed.current = saved
      if (preserveEdits) {
        valueRef.current = preserveEdits(valueRef.current)
        setValue(valueRef.current)
      }
      return
    }
    clearTimer()
    latest.current += 1
    reloadEpoch.current = latest.current
    confirmed.current = saved
    const synced = toViewRef.current(saved, valueRef.current)
    valueRef.current = synced
    setValue(synced)
    setConflict(false)
    setError('')
    setSaveStatus('idle')
  }

  async function reloadFromLatest(): Promise<void> {
    const controller = new AbortController()
    loadAbortRef.current?.abort()
    loadAbortRef.current = controller
    const startedAt = latest.current
    try {
      await serialize(async () => {
        const fresh = await loadRef.current(controller.signal)
        if (!mountedRef.current || controller.signal.aborted || latest.current !== startedAt) return
        clearTimer()
        latest.current += 1
        reloadEpoch.current = latest.current
        confirmed.current = fresh
        unsaved.current = null
        const synced = toViewRef.current(fresh, valueRef.current)
        valueRef.current = synced
        setValue(synced)
        setConflict(false)
        setError('')
        setSaveStatus('idle')
      })
    } catch (err) {
      if (!mountedRef.current || controller.signal.aborted) return
      setError(errorMessage(err, 'Не удалось загрузить данные с сервера.'))
    }
  }

  async function overwriteConflict(): Promise<void> {
    await save(valueRef.current, true, true)
  }

  return {
    value,
    confirmed,
    error,
    saveStatus,
    conflict,
    save,
    change,
    flush,
    serialize,
    hasUnsaved: () => unsaved.current !== null || saves.current.size > 0,
    syncFromServer,
    reloadFromLatest,
    overwriteConflict,
  }
}
