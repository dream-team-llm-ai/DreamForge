import { useEffect, useRef, useState } from 'react'
import { apiRequest, errorMessage } from '../api/client'
import type { ArtifactModule } from '../api/types'
import { artifactLabels, ProjectDocument } from './ProjectDocument'
import './historyDialog.css'

type Version = { version: number; author_name: string | null; source: string; created_at: string; rationale?: string | null }
type VersionDetail = Version & { data: Record<string, unknown> }
const sources: Record<string, string> = { manual: 'Правка', ai_draft: 'Предложение ИИ', restore: 'Восстановление' }

export function ArtifactHistory({ projectId, onClose, onRestore }: {
  projectId: string
  onClose: () => void
  onRestore: (module: ArtifactModule, version: number, expected: number) => Promise<void>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const [module, setModule] = useState<ArtifactModule>('ikr')
  const [versions, setVersions] = useState<Version[]>([])
  const [preview, setPreview] = useState<VersionDetail | null>(null)
  const [comparison, setComparison] = useState<VersionDetail | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [restoring, setRestoring] = useState(false)
  const [reload, setReload] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const path = `/projects/${encodeURIComponent(projectId)}/artifacts/${module}/versions`

  useEffect(() => {
    if (dialog.current?.open) return
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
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
    setComparison(null)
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
    setComparison(null)
    try {
      setPreview(await apiRequest<VersionDetail>(`${path}/${version}`))
    } catch (reason) {
      setError(errorMessage(reason, 'Не удалось открыть версию.'))
    } finally { setLoading(false) }
  }

  async function compare() {
    const latest = versions[0]
    if (!latest || !preview) return
    setLoading(true)
    setError('')
    try {
      setComparison(await apiRequest<VersionDetail>(`${path}/${latest.version}`))
    } catch (reason) {
      setError(errorMessage(reason, 'Не удалось загрузить текущую версию.'))
    } finally { setLoading(false) }
  }

  function closeHistory() {
    onClose()
    requestAnimationFrame(() => {
      if (opener.current?.isConnected) opener.current.focus()
    })
  }

  async function restore() {
    if (!preview || !comparison) return
    setRestoring(true)
    setError('')
    try {
      await onRestore(module, preview.version, comparison.version)
      closeHistory()
    } catch (reason) {
      setError(errorMessage(reason, 'Не удалось восстановить версию.'))
    } finally { setRestoring(false) }
  }

  const keys = preview && comparison ? [...new Set([...Object.keys(preview.data), ...Object.keys(comparison.data)])]
    .filter(field => JSON.stringify(preview.data[field]) !== JSON.stringify(comparison.data[field])) : []

  return <dialog ref={dialog} className="account-settings-dialog project-history" aria-label="История изменений"
    onCancel={event => { event.preventDefault(); if (!restoring) closeHistory() }}>
    <div className="project-card">
      <header className="project-action-row"><h2>История изменений</h2>
        <button type="button" className="text-button" disabled={restoring} onClick={closeHistory}>Закрыть</button>
      </header>
      <label className="history-module">Раздел <select value={module} disabled={loading || restoring}
        onChange={event => reset(event.target.value as ArtifactModule)}>
        {Object.entries(artifactLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      {error && <p role="alert">{error}</p>}
      {loading && <p role="status">Загрузка…</p>}
      {!loading && !error && !versions.length && <p>Сохранённых версий пока нет.</p>}
      {versions.length > 0 && <ul className="history-versions">
        {versions.map(item => <li key={item.version}>
          <button type="button" className="text-button" disabled={loading || restoring}
            onClick={() => void view(item.version)}>Версия {item.version}</button>
          {' · '}{sources[item.source] ?? item.source}{' · '}{item.author_name ?? 'Удалённый аккаунт'}
          {' · '}<time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString('ru-RU')}</time>
          {item.rationale && <p>{item.rationale}</p>}
        </li>)}
      </ul>}
      {hasMore && <button className="text-button" type="button" disabled={loading || restoring}
        onClick={() => void loadMore()}>Предыдущие версии</button>}
      {preview && <section>
        <h3>Версия {preview.version}</h3>
        {!comparison && <ProjectDocument value={preview.data} />}
        {!comparison && preview.version !== versions[0]?.version && <button type="button" className="text-button"
          disabled={loading || restoring} onClick={() => void compare()}>Сравнить с текущей</button>}
        {comparison && <div className="history-compare">
          <p>Восстановление создаст новую версию. История сохранится.</p>
          {keys.length ? <div className="history-compare-columns">
            {[comparison, preview].map(item => <section key={item.version}>
              <h4>{item === comparison ? 'Сейчас' : 'После восстановления'}</h4>
              <ProjectDocument value={Object.fromEntries(keys.map(key => [key, item.data[key] ?? '—']))} />
            </section>)}
          </div> : <p>Содержимое совпадает с текущей версией.</p>}
          <div className="project-action-row">
            <button type="button" className="primary-button" disabled={restoring || !keys.length}
              onClick={() => void restore()}>Подтвердить восстановление</button>
            <button type="button" className="text-button" disabled={restoring}
              onClick={() => setComparison(null)}>Отмена</button>
          </div>
        </div>}
      </section>}
      <div className="projects-actions project-action-row">
        <button type="button" className="text-button" disabled={restoring} onClick={() => reset(module)}>Обновить</button>
      </div>
    </div>
  </dialog>
}
