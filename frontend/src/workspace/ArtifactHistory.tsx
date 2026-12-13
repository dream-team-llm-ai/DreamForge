import { useEffect, useRef, useState } from 'react'
import { apiRequest, errorMessage } from '../api/client'
import type { ArtifactModule } from '../api/types'
import { artifactLabels, ProjectDocument } from './ProjectDocument'

type Version = { version: number; author_name: string | null; source: string; created_at: string }
type VersionDetail = Version & { data: Record<string, unknown> }
const sources: Record<string, string> = { manual: 'Правка', ai_draft: 'Предложение ИИ', restore: 'Восстановление' }

export function ArtifactHistory({ projectId, onClose, onRestore }: {
  projectId: string
  onClose: () => void
  onRestore: (module: ArtifactModule, version: number, expected: number) => Promise<void>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [module, setModule] = useState<ArtifactModule>('ikr')
  const [versions, setVersions] = useState<Version[]>([])
  const [preview, setPreview] = useState<VersionDetail | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [restoring, setRestoring] = useState(false)
  const [reload, setReload] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const path = `/projects/${encodeURIComponent(projectId)}/artifacts/${module}/versions`

  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  useEffect(() => {
    const request = new AbortController()
    void apiRequest<Version[]>(path, { signal: request.signal }).then(items => {
      if (request.signal.aborted) return
      setVersions(items)
      setHasMore(items.length === 25)
    }).catch(reason => {
      if (!request.signal.aborted) setError(errorMessage(reason, 'Не удалось загрузить историю.'))
    }).finally(() => {
      if (!request.signal.aborted) setLoading(false)
    })
    return () => request.abort()
  }, [path, reload])

  function reset(next: ArtifactModule) {
    setModule(next)
    setVersions([])
    setPreview(null)
    setError('')
    setLoading(true)
    setReload(value => value + 1)
  }

  async function loadMore() {
    setLoading(true)
    try {
      const items = await apiRequest<Version[]>(`${path}?before=${versions.at(-1)?.version}`)
      setVersions(current => [...current, ...items])
      setHasMore(items.length === 25)
    } catch (reason) {
      setError(errorMessage(reason, 'Не удалось загрузить предыдущие версии.'))
    } finally { setLoading(false) }
  }

  async function view(version: number) {
    setLoading(true)
    setError('')
    try {
      setPreview(await apiRequest<VersionDetail>(`${path}/${version}`))
    } catch (reason) {
      setError(errorMessage(reason, 'Не удалось открыть версию.'))
    } finally { setLoading(false) }
  }

  async function restore() {
    if (!preview || !versions[0]) return
    setRestoring(true)
    setError('')
    try {
      await onRestore(module, preview.version, versions[0].version)
      onClose()
    } catch (reason) {
      setError(errorMessage(reason, 'Не удалось восстановить версию.'))
    } finally { setRestoring(false) }
  }

  return <dialog ref={dialog} className="account-settings-dialog project-history" aria-label="История изменений"
    onCancel={event => { event.preventDefault(); if (!restoring) onClose() }}>
    <div className="project-card">
      <h2>История изменений</h2>
      <label>Раздел <select value={module} disabled={loading || restoring}
        onChange={event => reset(event.target.value as ArtifactModule)}>
        {Object.entries(artifactLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      {error && <p role="alert">{error}</p>}
      {loading && <p role="status">Загрузка…</p>}
      {!loading && !error && !versions.length && <p>Сохранённых версий пока нет.</p>}
      {versions.length > 0 && <ul>
        {versions.map(item => <li key={item.version}>
          <button type="button" className="text-button" disabled={loading || restoring}
            onClick={() => void view(item.version)}>Версия {item.version}</button>
          {' · '}{sources[item.source] ?? item.source}{' · '}{item.author_name ?? 'Удалённый аккаунт'}
          {' · '}<time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString('ru-RU')}</time>
        </li>)}
      </ul>}
      {hasMore && <button className="text-button" type="button" disabled={loading || restoring}
        onClick={() => void loadMore()}>Предыдущие версии</button>}
      {preview && <section>
        <h3>Версия {preview.version}</h3>
        <ProjectDocument value={preview.data} />
        {preview.version !== versions[0]?.version && <button type="button" className="primary-button"
          disabled={loading || restoring} onClick={() => void restore()}>Восстановить новой версией</button>}
      </section>}
      <div className="projects-actions">
        <button type="button" className="text-button" disabled={restoring} onClick={() => reset(module)}>Обновить</button>
        <button type="button" className="text-button" disabled={restoring} onClick={onClose}>Закрыть</button>
      </div>
    </div>
  </dialog>
}
