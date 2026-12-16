import { useEffect, useState } from 'react'
import { getArtifact, materialsApi } from './api/artifacts'
import { BACKLOG_STATUS_LABELS, backlogApi, safeExternalHttpUrl } from './api/backlog'
import { errorMessage } from './api/client'
import { projectApi } from './api/projects'
import { sprintsApi } from './api/sprints'
import { teamReviewsApi } from './api/teamReviews'
import type {
  ArtifactModule,
  ArtifactOut,
  BacklogItemOut,
  BacklogListResponse,
  MaterialOut,
  ProjectOut,
  ProjectOverviewOut,
  SprintDetailOut,
  TeamReviewKind,
  TeamReviewOut,
} from './api/types'
import { BackLink, SupportPageLayout, type HeaderAccountProps } from './ui'
import { artifactLabels, ProjectDocument } from './workspace/ProjectDocument'
import './projectExport.css'

export type ExportSection = {
  title: string
  value: unknown
  needsReview?: boolean
  reviewStatusUnknown?: boolean
}
export type ExportData = {
  sections: ExportSection[]
  backlog: Array<[string, string, string, string | null]>
  backlogNeedsReview?: boolean
  backlogReviewStatusUnknown?: boolean
  savedCount: number
  needsReviewCount: number
  reviewStatusUnavailable?: boolean
}
const reviewLabels: Record<TeamReviewKind, string> = { daily: 'Дейли', demo: 'Демо', retro: 'Ретроспектива' }

/** Безопасно форматирует ячейку «Результат» для таблицы экспорта (ссылка только для http/https). */
export function formatExportResultCell(raw?: string | null): { href: string | null; label: string } {
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  if (!trimmed) return { href: null, label: '—' }
  const safeHref = safeExternalHttpUrl(trimmed)
  if (safeHref) return { href: safeHref, label: safeHref }
  return { href: null, label: trimmed }
}

/** Форматирует ISO-дату (YYYY-MM-DD или timestamp) в DD.MM.YYYY, возвращая пустую строку при некорректном значении. */
export function formatDateRu(iso: string | null | undefined): string {
  if (!iso || typeof iso !== 'string') return ''
  const trimmed = iso.trim()
  if (!trimmed) return ''
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed)
  if (isoMatch) return `${isoMatch[3]}.${isoMatch[2]}.${isoMatch[1]}`
  const parsed = new Date(trimmed)
  if (Number.isNaN(parsed.getTime())) return ''
  const day = String(parsed.getUTCDate()).padStart(2, '0')
  const month = String(parsed.getUTCMonth() + 1).padStart(2, '0')
  const year = parsed.getUTCFullYear()
  return `${day}.${month}.${year}`
}

/** Собирает структурированные разделы и таблицу бэклога для страницы экспорта проекта. */
export function buildExportData({
  artifacts,
  materials,
  backlog,
  sprints,
  reviews,
  overview = null,
  overviewUnavailable = false,
}: {
  artifacts: ArtifactOut[]
  materials: MaterialOut[]
  backlog: BacklogListResponse | BacklogItemOut[]
  sprints: SprintDetailOut[]
  reviews: TeamReviewOut[]
  overview?: ProjectOverviewOut | null
  overviewUnavailable?: boolean
}): ExportData {
  const reviewByKey = new Map<string, boolean>()
  for (const phase of overview?.phases ?? []) {
    for (const mod of phase.modules ?? []) {
      reviewByKey.set(mod.key, Boolean(mod.needs_review))
    }
  }

  const backlogItems = Array.isArray(backlog) ? backlog : (backlog?.items ?? [])
  const sections: ExportSection[] = [
    ...(artifacts ?? [])
      .filter(item => item.version > 0)
      .map(item => {
        const hasServerReview = typeof item.needs_review === 'boolean'
        const needsReview = hasServerReview
          ? Boolean(item.needs_review)
          : (reviewByKey.get(item.module_type) ?? false)
        return {
          title: artifactLabels[item.module_type],
          value: item.data,
          needsReview,
          reviewStatusUnknown: overviewUnavailable && !hasServerReview,
        }
      }),
    {
      title: 'Материалы',
      needsReview: false,
      reviewStatusUnknown: false,
      value: (materials ?? []).map(item => ({
        title: [item.code, item.title].filter(Boolean).join(' · '),
        kind: item.kind,
        status: item.status,
        conducted_at: formatDateRu(item.conducted_at),
        text: item.content ?? '',
      })),
    },
    {
      title: 'Спринты',
      needsReview: reviewByKey.get('sprint') ?? false,
      reviewStatusUnknown: overviewUnavailable,
      value: (sprints ?? []).map(item => ({
        title: item.title ?? '',
        goal: item.goal ?? '',
        status: item.status,
        start_date: formatDateRu(item.start_date),
        end_date: formatDateRu(item.end_date),
        definition_of_done: item.definition_of_done ?? '',
        tasks: (item.items ?? []).map(t => t?.title ?? '').filter(Boolean),
      })),
    },
    {
      title: 'Командные встречи',
      needsReview: false,
      reviewStatusUnknown: false,
      value: (reviews ?? []).map(item => {
        const dateLabel = formatDateRu(item.review_date)
        const kindLabel = reviewLabels[item.kind] ?? item.kind ?? ''
        return {
          title: dateLabel ? `${kindLabel} · ${dateLabel}` : kindLabel,
          summary: item.summary ?? '',
          ...(item.items ?? {}),
        }
      }),
    },
  ]

  const backlogRows: Array<[string, string, string, string | null]> = backlogItems.map(item => [
    item.title ?? '',
    BACKLOG_STATUS_LABELS[item.status] ?? item.status ?? '',
    (item.acceptance_criteria ?? []).join('\n'),
    item.result_url ?? null,
  ])
  const backlogNeedsReview = reviewByKey.get('backlog') ?? false
  const backlogReviewStatusUnknown = overviewUnavailable
  const visibleSections = sections.filter(section => !Array.isArray(section.value) || section.value.length > 0)
  const totalExported = visibleSections.length + (backlogRows.length > 0 ? 1 : 0)
  const needsReviewCount =
    visibleSections.filter(section => section.needsReview).length +
    (backlogRows.length > 0 && backlogNeedsReview ? 1 : 0)
  const unknownCount =
    visibleSections.filter(section => !section.needsReview && section.reviewStatusUnknown).length +
    (backlogRows.length > 0 && !backlogNeedsReview && backlogReviewStatusUnknown ? 1 : 0)

  return {
    sections,
    backlog: backlogRows,
    backlogNeedsReview,
    backlogReviewStatusUnknown,
    savedCount: totalExported - needsReviewCount - unknownCount,
    needsReviewCount,
    reviewStatusUnavailable: overviewUnavailable,
  }
}

async function loadSections(projectId: string, signal: AbortSignal): Promise<ExportData> {
  let overviewUnavailable = false
  const [artifacts, materials, backlog, sprints, reviews, overview] = await Promise.all([
    Promise.all((Object.keys(artifactLabels) as ArtifactModule[]).map(module => getArtifact(projectId, module, signal))),
    materialsApi.list(projectId, { signal }),
    backlogApi.list(projectId, { signal }),
    sprintsApi.listDetails(projectId, signal),
    teamReviewsApi.list(projectId, { signal }),
    projectApi.getOverview(projectId, signal).catch(() => {
      overviewUnavailable = true
      return null
    }),
  ])
  return buildExportData({ artifacts, materials, backlog, sprints, reviews, overview, overviewUnavailable })
}

export function ProjectExportView({
  project,
  exportData,
  error = '',
  ...headerProps
}: HeaderAccountProps & {
  project: Pick<ProjectOut, 'id' | 'title' | 'description'>
  exportData: ExportData | null
  error?: string
}) {
  return (
    <SupportPageLayout {...headerProps} mainClassName="project-export">
      <div className="export-layout">
        <nav className="project-action-row export-actions" aria-label="Действия с экспортом">
          <BackLink href={`/projects/${encodeURIComponent(project.id)}`} label="К проекту" />
          <button
            type="button"
            className="primary-button export-print-button"
            disabled={!exportData}
            onClick={() => window.print()}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M4.5 5.5V2.75h7V5.5M4.5 11.5H3a1.25 1.25 0 0 1-1.25-1.25V7A1.25 1.25 0 0 1 3 5.75h10A1.25 1.25 0 0 1 14.25 7v3.25A1.25 1.25 0 0 1 13 11.5h-1.5m-7-2h7v4.25h-7V9.5Z"
                stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>Печать или сохранение в PDF</span>
          </button>
        </nav>
        <article className="project-card export-sheet">
          <h1>{project.title ?? ''}</h1>
          {project.description?.trim() && <p className="support-lead">{project.description}</p>}
          {exportData && (
            <p className={exportData.reviewStatusUnavailable ? 'export-legend export-legend--warning' : 'export-legend'}>
              {exportData.reviewStatusUnavailable
                ? `Не удалось проверить актуальность разделов (ошибка загрузки обзора) — показаны сохранённые данные.${
                  exportData.needsReviewCount > 0 ? ` Требуется пересмотр: ${exportData.needsReviewCount}.` : ''
                }`
                : `Содержимое сохранено · разделы с пометкой «Требуется пересмотр» нуждаются в проверке командой${
                  exportData.needsReviewCount > 0
                    ? ` (сохранено: ${exportData.savedCount}, требуется пересмотр: ${exportData.needsReviewCount})`
                    : ''
                }`}
            </p>
          )}
          {error && <p className="support-alert" role="alert">{error}</p>}
          {!exportData && !error && <p className="support-status" role="status">Загрузка проекта…</p>}
          {exportData?.sections.filter(section => !Array.isArray(section.value) || section.value.length > 0).map(section => {
            const badgeClass = section.needsReview
              ? 'export-status-badge export-status-badge--review'
              : section.reviewStatusUnknown
                ? 'export-status-badge export-status-badge--unknown'
                : 'export-status-badge export-status-badge--saved'
            const badgeLabel = section.needsReview
              ? 'Требуется пересмотр'
              : section.reviewStatusUnknown
                ? 'Актуальность не проверена'
                : 'Содержимое сохранено'
            return (
              <section key={section.title} className="export-section">
                <div className="export-section-header">
                  <h2>{section.title}</h2>
                  <span className={badgeClass}>{badgeLabel}</span>
                </div>
                <ProjectDocument value={section.value} />
              </section>
            )
          })}
          {exportData && exportData.backlog.length > 0 && (
            <section className="export-section">
              <div className="export-section-header">
                <h2>Бэклог</h2>
                <span
                  className={
                    exportData.backlogNeedsReview
                      ? 'export-status-badge export-status-badge--review'
                      : exportData.backlogReviewStatusUnknown
                        ? 'export-status-badge export-status-badge--unknown'
                        : 'export-status-badge export-status-badge--saved'
                  }
                >
                  {exportData.backlogNeedsReview
                    ? 'Требуется пересмотр'
                    : exportData.backlogReviewStatusUnknown
                      ? 'Актуальность не проверена'
                      : 'Содержимое сохранено'}
                </span>
              </div>
              <table className="export-table">
                <thead>
                  <tr>
                    <th scope="col">Задача</th>
                    <th scope="col">Статус</th>
                    <th scope="col">Критерии приёмки</th>
                    <th scope="col">Результат</th>
                  </tr>
                </thead>
                <tbody>{exportData.backlog.map(([title, status, criteria, resultUrl], index) => {
                  const resultCell = formatExportResultCell(resultUrl)
                  return (
                    <tr key={index}>
                      <td>{title}</td>
                      <td>{status}</td>
                      <td>{criteria}</td>
                      <td>
                        {resultCell.href ? (
                          <a
                            className="export-result-link"
                            href={resultCell.href}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {resultCell.label}
                          </a>
                        ) : (
                          <span>{resultCell.label}</span>
                        )}
                      </td>
                    </tr>
                  )
                })}</tbody>
              </table>
            </section>
          )}
        </article>
      </div>
    </SupportPageLayout>
  )
}

export default function ProjectExport({ project, ...headerProps }: HeaderAccountProps & { project: ProjectOut }) {
  const [exportData, setExportData] = useState<ExportData | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    void loadSections(project.id, controller.signal).then(result => {
      if (!controller.signal.aborted) setExportData(result)
    }).catch(reason => {
      if (!controller.signal.aborted) setError(errorMessage(reason, 'Не удалось подготовить экспорт.'))
    })
    return () => controller.abort()
  }, [project.id])

  return <ProjectExportView {...headerProps} project={project} exportData={exportData} error={error} />
}
