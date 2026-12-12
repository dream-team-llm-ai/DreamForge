import { useRef, useState } from 'react'
import { errorMessage, MockApiError } from '../api/mockStorage'

export function useSaveQueue(onUnauthorized?: () => void) {
  const pending = useRef(new Map<string, Promise<unknown>>())

  return function enqueue<T>(key: string, save: () => Promise<T>): Promise<T> {
    const previous = pending.current.get(key) ?? Promise.resolve()
    const result = previous.catch(() => undefined).then(save)
    pending.current.set(key, result)
    function release() {
      if (pending.current.get(key) === result) pending.current.delete(key)
    }
    void result.then(release, error => {
      release()
      if (error instanceof MockApiError && error.status === 401) onUnauthorized?.()
    })
    return result
  }
}

export function useVersionedEditor<View, Saved>(
  load: () => Saved, toView: (saved: Saved) => View,
  persist: (confirmed: Saved, next: View) => Promise<Saved>,
  onUnauthorized?: () => void,
  mergeOnConflict?: (latestSaved: Saved, localView: View, previousConfirmed: Saved) => View,
) {
  const [initial] = useState(load)
  const confirmed = useRef(initial)
  const [value, setValue] = useState(() => toView(initial))
  const valueRef = useRef(value)
  valueRef.current = value
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const latest = useRef(0)
  const reloadEpoch = useRef(0)
  const unsaved = useRef<number | null>(null)
  const applyingExternalCount = useRef(0)
  const enqueue = useSaveQueue(onUnauthorized)

  async function save(
    next: View | ((saved: Saved) => View),
    optimistic = true,
    refreshConfirmed = false,
    silentError = false,
  ): Promise<void> {
    const id = ++latest.current
    const isFunctional = typeof next === 'function'
    if (optimistic && !isFunctional) {
      unsaved.current = id
      valueRef.current = next
      setValue(next)
    }
    if (isFunctional) applyingExternalCount.current += 1
    try {
      await enqueue('editor', async () => {
        try {
          if (id <= reloadEpoch.current) return
          if (isFunctional && unsaved.current !== null && unsaved.current < id) {
            throw new MockApiError(409, 'DRAFT_STALE', 'Сначала сохраните изменения, оставшиеся в редакторе.')
          }
          let candidate = next
          let baseConfirmed = confirmed.current
          if (refreshConfirmed && !isFunctional) {
            const fresh = load()
            if (mergeOnConflict) candidate = mergeOnConflict(fresh, valueRef.current, confirmed.current)
            baseConfirmed = fresh
          }
          const proposed = isFunctional ? (candidate as (saved: Saved) => View)(baseConfirmed) : candidate as View
          const saved = await persist(baseConfirmed, proposed)
          if (id <= reloadEpoch.current) return
          confirmed.current = saved
          if (isFunctional || unsaved.current === id) unsaved.current = null
          if (id === latest.current || isFunctional) {
            latest.current = Math.max(latest.current, id)
            const synced = toView(saved)
            valueRef.current = synced
            setValue(synced)
            setConflict(false)
            setError('')
          }
        } catch (err) {
          if (!silentError && id > reloadEpoch.current && (id === latest.current || isFunctional)) {
            const isConflict = err instanceof MockApiError && (err.status === 409 || err.code.endsWith('_VERSION_CONFLICT'))
            if (isConflict && !isFunctional) setConflict(true)
            setError(errorMessage(err, 'Не удалось сохранить изменения. Введённые данные сохранены в редакторе.'))
          }
          throw err
        }
      })
    } finally {
      if (isFunctional) applyingExternalCount.current = Math.max(0, applyingExternalCount.current - 1)
    }
  }

  function reloadFromLatest() {
    const fresh = load()
    latest.current += 1
    reloadEpoch.current = latest.current
    confirmed.current = fresh
    unsaved.current = null
    const synced = toView(fresh)
    valueRef.current = synced
    setValue(synced)
    setConflict(false)
    setError('')
  }

  async function overwriteConflict() {
    setConflict(false)
    await save(valueRef.current, true, true)
  }

  return {
    value, confirmed, error, conflict, save, reloadFromLatest, overwriteConflict,
    change: (next: View) => {
      if (applyingExternalCount.current > 0) return
      void save(next).catch(() => undefined)
    },
  }
}
