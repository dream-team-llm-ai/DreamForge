import { useEffect, useRef, useState } from 'react'
import { listArtifactVersions } from '../api/artifacts'
import { apiRequest, errorMessage } from '../api/client'
import type { ArtifactModule, ArtifactVersionDetail, ArtifactVersionInfo } from '../api/types'
import {
  VERSION_SOURCE_LABELS,
  cleanCitedSources,
  filterContributionVersions,
  isOwnContribution,
  type ContributionScope,
} from './DecisionTrail'
import { artifactLabels, ProjectDocument } from './ProjectDocument'
import { captureOpener, focusInsideDialog, restoreOpenerFocus } from '../dialogFocus'
import './decisionTrail.css'
import './historyDialog.css'

export function ArtifactHistory({ projectId, currentUserId, initialModule = 'ikr', onClose, onRestore }: {
  projectId: string
  currentUserId?: string | null
  initialModule?: ArtifactModule
  onClose: () => void
  onRestore: (module: ArtifactModule, version: number, expected: number) => Promise<void>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const [module, setModule] = useState<ArtifactModule>(initialModule)
  const [scope, setScope] = useState<ContributionScope>('all')
  const [versions, setVersions] = useState<ArtifactVersionInfo[]>([])
  const [preview, setPreview] = useState<ArtifactVersionDetail | null>(null)
  const [comparison, setComparison] = useState<ArtifactVersionDetail | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [restoring, setRestoring] = useState(false)
  const [reload, setReload] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const path = `/projects/${encodeURIComponent(projectId)}/artifacts/${module}/versions`

  useEffect(() => {
    const current = dialog.current
    if (!current || current.open) return
    opener.current = captureOpener()
    current.showModal()
    const focusClose = () => focusInsideDialog(current, closeButtonRef.current)
    if (typeof requestAnimationFrame === 'function') {
      const frame = requestAnimationFrame(focusClose)
      return () => cancelAnimationFrame(frame)
    }
    focusClose()
  }, [])

  useEffect(() => {
    const request = new AbortController()
    void listArtifactVersions(projectId, module, { signal: request.signal }).then(items => {
      if (request.signal.aborted) return
      setVersions(items)
      setHasMore(items.length === 25)
    }).catch(reason => {
      if (!request.signal.aborted) setError(errorMessage(reason, 'Не удалось загрузить историю.'))
    }).finally(() => {
      if (!request.signal.aborted) setLoading(false)
    })
    return () => request.abort()
  }, [projectId, module, reload])

  function reset(next: ArtifactModule) {
    setModule(next)
    setVersions([])
    setPreview(null)
    setComparison(null)
    setError('')
    setLoading(true)
    setReload(value => value + 1)
  }

  function changeScope(next: ContributionScope) {
    setScope(next)
    setPreview(null)
    setComparison(null)
  }

  async function loadMore() {
    setLoading(true)
    try {
      const items = await listArtifactVersions(projectId, module, { before: versions.at(-1)?.version })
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
      setPreview(await apiRequest<ArtifactVersionDetail>(`${path}/${version}`))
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
      setComparison(await apiRequest<ArtifactVersionDetail>(`${path}/${latest.version}`))
    } catch (reason) {
      setError(errorMessage(reason, 'Не удалось загрузить текущую версию.'))
    } finally { setLoading(false) }
  }

  function closeHistory() {
    dialog.current?.close()
    onClose()
    restoreOpenerFocus(opener.current)
    opener.current = null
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
  const visibleVersions = filterContributionVersions(versions, scope, currentUserId)

  return <dialog ref={dialog} className="history-modal project-history" aria-label="История изменений"
    onCancel={event => { event.preventDefault(); if (!restoring) closeHistory() }}
    onClick={event => { if (event.target === dialog.current && !restoring) closeHistory() }}>
    <header className="history-modal-header">
      <h2>История изменений</h2>
      <button ref={closeButtonRef} type="button" className="history-close-btn" disabled={restoring} onClick={closeHistory}>Закрыть</button>
    </header>
    <div className="history-modal-body">
      <div className="history-controls">
        <label className="history-module">
          <span className="history-module-label">Раздел</span>
          <select className="history-select" value={module} disabled={loading || restoring}
            onChange={event => reset(event.target.value as ArtifactModule)}>
            {Object.entries(artifactLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        {Boolean(currentUserId?.trim()) && (
          <div className="history-scope-filter" role="group" aria-label="Фильтр вклада">
            <button
              type="button"
              className={scope === 'all' ? 'history-scope-btn history-scope-btn--active' : 'history-scope-btn'}
              aria-pressed={scope === 'all'}
              disabled={restoring}
              onClick={() => changeScope('all')}
            >
              Все
            </button>
            <button
              type="button"
              className={scope === 'mine' ? 'history-scope-btn history-scope-btn--active' : 'history-scope-btn'}
              aria-pressed={scope === 'mine'}
              disabled={restoring}
              onClick={() => changeScope('mine')}
            >
              Мой вклад
            </button>
          </div>
        )}
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
      {loading && <p className="history-status" role="status">Загрузка…</p>}
      {!loading && !error && !versions.length && <p className="history-empty">Сохранённых версий пока нет.</p>}
      {!loading && !error && versions.length > 0 && !visibleVersions.length && (
        <p className="history-empty">
          {hasMore
            ? 'Среди последних версий нет подтверждённых вами — загрузите предыдущие версии.'
            : 'В этом разделе пока нет версий, подтверждённых вами.'}
        </p>
      )}
      {visibleVersions.length > 0 && <ul className="history-versions" aria-label="Подтверждённый вклад">
        {visibleVersions.map(item => {
          const authorName = item.author_name?.trim() || null
          const own = isOwnContribution(item, currentUserId)
          const summary = item.summary?.trim() || null
          const rationale = item.rationale?.trim() || null
          const citedSources = cleanCitedSources(item.cited_source_ids)
          return <li key={item.version} className="history-version-card">
            <div className="history-version-meta">
              <button type="button" className="history-version-btn" disabled={loading || restoring}
                onClick={() => void view(item.version)}>Версия {item.version}</button>
              <span className={`history-source-badge history-source-badge--${item.source}`}>
                {VERSION_SOURCE_LABELS[item.source] ?? item.source}
              </span>
              {authorName && <span className="history-version-author">{authorName}</span>}
              {own && authorName && <span className="decision-trail-own-badge">Мой вклад</span>}
              <time className="history-version-time" dateTime={item.created_at}>
                {new Date(item.created_at).toLocaleString('ru-RU')}
              </time>
            </div>
            {summary && <p className="history-version-summary">{summary}</p>}
            {citedSources.length > 0 && (
              <div className="decision-trail-sources">
                <span className="decision-trail-sources-label">Источники:</span>
                {citedSources.map(code => (
                  <span key={code} className="decision-trail-source-pill">
                    {code}
                  </span>
                ))}
              </div>
            )}
            {rationale && <p className="history-version-rationale">Причина: {rationale}</p>}
          </li>
        })}
      </ul>}
      {hasMore && <div className="history-load-more">
        <button className="history-secondary-btn" type="button" disabled={loading || restoring}
          onClick={() => void loadMore()}>Предыдущие версии</button>
      </div>}
      {preview && <section className="history-preview">
        <h3>Версия {preview.version}</h3>
        {!comparison && <div className="history-preview-doc"><ProjectDocument value={preview.data} /></div>}
        {!comparison && preview.version !== versions[0]?.version && <div>
          <button type="button" className="history-secondary-btn"
            disabled={loading || restoring} onClick={() => void compare()}>Сравнить с текущей</button>
        </div>}
        {comparison && <div className="history-compare">
          <p className="history-compare-note">Восстановление создаст новую версию. История сохранится.</p>
          {keys.length ? <div className="history-compare-columns">
            {[comparison, preview].map(item => <section key={item.version}>
              <h4>{item === comparison ? 'Сейчас' : 'После восстановления'}</h4>
              <ProjectDocument value={Object.fromEntries(keys.map(key => [key, item.data[key] ?? '—']))} />
            </section>)}
          </div> : <p className="history-empty">Содержимое совпадает с текущей версией.</p>}
          <div className="history-compare-actions">
            <button type="button" className="history-primary-btn" disabled={restoring || !keys.length}
              onClick={() => void restore()}>Подтвердить восстановление</button>
            <button type="button" className="history-secondary-btn" disabled={restoring}
              onClick={() => setComparison(null)}>Отмена</button>
          </div>
        </div>}
      </section>}
    </div>
    <footer className="history-modal-footer">
      <button type="button" className="history-secondary-btn" disabled={restoring} onClick={() => reset(module)}>Обновить</button>
    </footer>
  </dialog>
}
