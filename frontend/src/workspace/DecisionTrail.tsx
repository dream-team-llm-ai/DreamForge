import { useEffect, useState } from 'react'
import { listArtifactVersions } from '../api/artifacts'
import type { ArtifactModule, ArtifactVersionInfo } from '../api/types'
import './decisionTrail.css'

export const VERSION_SOURCE_LABELS: Record<string, string> = {
  manual: 'Правка',
  ai_draft: 'Предложение ИИ',
  restore: 'Восстановление',
}

export type ContributionScope = 'all' | 'mine'

export function isOwnContribution(
  entry: Pick<ArtifactVersionInfo, 'author_user_id'>,
  currentUserId?: string | null,
): boolean {
  const uid = currentUserId?.trim()
  const authorId = entry.author_user_id?.trim()
  return Boolean(uid && authorId && authorId === uid)
}

export function filterContributionVersions<T extends Pick<ArtifactVersionInfo, 'author_user_id'>>(
  versions: readonly T[],
  scope: ContributionScope,
  currentUserId?: string | null,
): T[] {
  if (scope === 'all') return [...versions]
  if (!currentUserId?.trim()) return []
  return versions.filter(entry => isOwnContribution(entry, currentUserId))
}

export function resolveVisibleTrailEntry(
  loaded: { moduleKey: string; entry: ArtifactVersionInfo | null } | null,
  projectId: string,
  module: ArtifactModule,
  version: number,
): ArtifactVersionInfo | null {
  if (version <= 0 || !loaded || !loaded.entry) return null
  return loaded.moduleKey === `${projectId}:${module}` ? loaded.entry : null
}

export function cleanCitedSources(sources?: readonly string[] | null): string[] {
  if (!Array.isArray(sources)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of sources) {
    if (typeof raw !== 'string') continue
    const code = raw.trim()
    if (code && !seen.has(code)) {
      seen.add(code)
      result.push(code)
    }
  }
  return result
}

export function formatVersionTimestamp(iso: string): string {
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return ''
  return parsed.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function DecisionTrailCard({
  entry,
  currentUserId,
  onOpenHistory,
}: {
  entry: ArtifactVersionInfo
  currentUserId?: string | null
  onOpenHistory?: () => void
}) {
  const authorName = entry.author_name?.trim() || null
  const own = isOwnContribution(entry, currentUserId)
  const summary = entry.summary?.trim() || null
  const rationale = entry.rationale?.trim() || null
  const citedSources = cleanCitedSources(entry.cited_source_ids)
  const formattedTime = formatVersionTimestamp(entry.created_at)

  return (
    <aside className="decision-trail" aria-label="Подтверждённый вклад">
      <div className="decision-trail-top">
        <div className="decision-trail-heading-row">
          <h2 className="decision-trail-title">Подтверждённый вклад</h2>
          <span className="decision-trail-version">Версия {entry.version}</span>
          <span className={`history-source-badge history-source-badge--${entry.source}`}>
            {VERSION_SOURCE_LABELS[entry.source] ?? entry.source}
          </span>
          {authorName && <span className="decision-trail-author">{authorName}</span>}
          {own && authorName && <span className="decision-trail-own-badge">Мой вклад</span>}
        </div>
        <div className="decision-trail-actions">
          {formattedTime && (
            <time className="decision-trail-time" dateTime={entry.created_at}>
              {formattedTime}
            </time>
          )}
          {onOpenHistory && (
            <button type="button" className="decision-trail-history-btn" onClick={onOpenHistory}>
              История
            </button>
          )}
        </div>
      </div>

      {summary && <p className="decision-trail-summary">{summary}</p>}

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

      {rationale && (
        <p className="decision-trail-rationale">Причина: {rationale}</p>
      )}
    </aside>
  )
}

export function ArtifactDecisionTrail({
  projectId,
  module,
  version,
  currentUserId,
  onOpenHistory,
}: {
  projectId: string
  module: ArtifactModule
  version: number
  currentUserId?: string | null
  onOpenHistory?: (module: ArtifactModule) => void
}) {
  const [loaded, setLoaded] = useState<{
    moduleKey: string
    entry: ArtifactVersionInfo | null
  } | null>(null)

  const moduleKey = `${projectId}:${module}`

  useEffect(() => {
    if (version <= 0) return
    const controller = new AbortController()
    void listArtifactVersions(projectId, module, { signal: controller.signal })
      .then(items => {
        if (controller.signal.aborted) return
        setLoaded({ moduleKey, entry: items[0] ?? null })
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoaded(current => current)
      })
    return () => controller.abort()
  }, [projectId, module, version, moduleKey])

  const entry = resolveVisibleTrailEntry(loaded, projectId, module, version)
  if (!entry) return null

  return (
    <DecisionTrailCard
      entry={entry}
      currentUserId={currentUserId}
      onOpenHistory={onOpenHistory ? () => onOpenHistory(module) : undefined}
    />
  )
}
