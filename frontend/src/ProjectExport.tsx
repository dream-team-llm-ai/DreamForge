import { useEffect, useState } from 'react'
import { getArtifact, materialsApi } from './api/artifacts'
import { BACKLOG_STATUS_LABELS, backlogApi } from './api/backlog'
import { errorMessage } from './api/client'
import { sprintsApi } from './api/sprints'
import { teamReviewsApi } from './api/teamReviews'
import type { ArtifactModule, ProjectOut } from './api/types'
import { artifactLabels, ProjectDocument } from './workspace/ProjectDocument'
import './projectExport.css'

type ExportSection = { title: string; value: unknown }
type ExportData = { sections: ExportSection[]; backlog: Array<[string, string, string]> }
const reviewLabels = { daily: 'Дейли', demo: 'Демо', retro: 'Ретроспектива' }

async function loadSections(projectId: string, signal: AbortSignal): Promise<ExportData> {
  const [artifacts, materials, backlog, sprints, reviews] = await Promise.all([
    Promise.all((Object.keys(artifactLabels) as ArtifactModule[]).map(module => getArtifact(projectId, module, signal))),
    materialsApi.list(projectId, { signal }),
    backlogApi.list(projectId, { signal }),
    sprintsApi.listDetails(projectId, signal),
    teamReviewsApi.list(projectId, { signal }),
  ])
  return {
    sections: [
      ...artifacts.filter(item => item.version > 0).map(item => ({ title: artifactLabels[item.module_type], value: item.data })),
      { title: 'Материалы', value: materials.map(item => ({ title: `${item.code} · ${item.title}`, text: item.content })) },
      { title: 'Спринты', value: sprints.map(item => ({ title: item.title, goal: item.goal, status: item.status })) },
      { title: 'Командные встречи', value: reviews.map(item => ({
        title: `${reviewLabels[item.kind]} · ${item.review_date.split('-').reverse().join('.')}`, summary: item.summary,
      })) },
    ],
    backlog: backlog.items.map(item => [item.title, BACKLOG_STATUS_LABELS[item.status], item.acceptance_criteria.join('\n')]),
  }
}

export default function ProjectExport({ project }: { project: ProjectOut }) {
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

  return <main className="project-main project-export" id="main-content">
    <div className="export-layout">
      <nav className="project-action-row export-actions" aria-label="Действия с экспортом">
        <a href={`/projects/${encodeURIComponent(project.id)}`}>К проекту</a>
        <button type="button" className="primary-button" disabled={!exportData} onClick={() => window.print()}>
          Печать или сохранение в PDF
        </button>
      </nav>
    <article className="project-card">
      <h1>{project.title}</h1>
      <p>{project.description}</p>
      {error && <p role="alert">{error}</p>}
      {!exportData && !error && <p role="status">Загрузка проекта…</p>}
      {exportData?.sections.filter(section => !Array.isArray(section.value) || section.value.length > 0).map(section =>
        <section key={section.title}><h2>{section.title}</h2><ProjectDocument value={section.value} /></section>,
      )}
      {exportData && exportData.backlog.length > 0 && <section>
        <h2>Бэклог</h2>
        <table className="export-table">
          <thead><tr><th>Задача</th><th>Статус</th><th>Критерии приёмки</th></tr></thead>
          <tbody>{exportData.backlog.map(([title, status, criteria], index) =>
            <tr key={index}><td>{title}</td><td>{status}</td><td>{criteria}</td></tr>,
          )}</tbody>
        </table>
      </section>}
    </article>
    </div>
  </main>
}
