import { useEffect, useState, type FormEvent } from 'react'
import { apiRequest, errorMessage } from './api/client'
import { moduleKeyToToolId } from './api/projects'
import { Field, PrimaryButton } from './ui'
import { artifactLabels } from './workspace/ProjectDocument'
import type { ArtifactModule } from './api/types'
import './search.css'

export type Hit = {
  kind: 'project' | 'material' | 'artifact' | 'task'
  id: string
  title: string
  project_id: string
  project_title: string
  onboarding_completed: boolean
}

const kindNames: Record<Hit['kind'], string> = {
  project: 'Проект', material: 'Материал', artifact: 'Артефакт', task: 'Задача',
}

function hitPath(hit: Hit) {
  const project = `/projects/${encodeURIComponent(hit.project_id)}`
  if (!hit.onboarding_completed) return `${project}/onboarding`
  if (hit.kind === 'project') return project
  const tool = hit.kind === 'material' ? 'research' : hit.kind === 'task' ? 'backlog' : moduleKeyToToolId(hit.title)
  if (!tool) return project
  const params = new URLSearchParams({ tool })
  if (hit.kind === 'material' || hit.kind === 'task') params.set('item', hit.id)
  if (hit.kind === 'material') params.set('section', 'materials')
  if (hit.kind === 'artifact' && hit.title === 'research_analysis') params.set('section', 'analysis')
  if (hit.kind === 'artifact' && hit.title === 'research_plan') params.set('section', 'plan')
  return `${project}?${params}`
}

export function SearchResult({ hit }: { hit: Hit }) {
  const label = hit.kind === 'artifact' ? artifactLabels[hit.title as ArtifactModule] ?? hit.title : hit.title
  return <li>
    {hit.onboarding_completed ? <a href={hitPath(hit)}>{label}</a> : <strong>{label}</strong>}
    {' · '}{kindNames[hit.kind]}{hit.kind !== 'project' && ` · ${hit.project_title}`}
    {!hit.onboarding_completed && <p>Чтобы открыть результат, завершите настройку проекта.{' '}
      <a href={hitPath(hit)}>Продолжить настройку проекта</a></p>}
  </li>
}

export default function Search() {
  const [query, setQuery] = useState(() => typeof window.history.state?.dreamforgeSearchQuery === 'string'
    ? window.history.state.dreamforgeSearchQuery as string : '')
  const [submitted, setSubmitted] = useState<{ text: string } | null>(() => {
    const saved = window.history.state?.dreamforgeSearchQuery
    const text = typeof saved === 'string' ? saved.trim() : ''
    return text.length >= 2 ? { text } : null
  })
  const [results, setResults] = useState<Hit[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!submitted) return
    const request = new AbortController()
    void apiRequest<Hit[]>(`/search?${new URLSearchParams({ q: submitted.text })}`, { signal: request.signal })
      .then(items => { if (!request.signal.aborted) setResults(items) })
      .catch(reason => {
        if (!request.signal.aborted) setError(errorMessage(reason, 'Не удалось выполнить поиск.'))
      })
    return () => request.abort()
  }, [submitted])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (query.trim().length < 2) return
    setResults(null)
    setError('')
    const text = query.trim()
    window.history.replaceState({ ...window.history.state, dreamforgeSearchQuery: text }, '')
    setSubmitted({ text })
  }

  return <main className="project-main" id="main-content">
    <article className="project-card support-card search-card">
      <a href="/projects">К проектам</a>
      <h1>Поиск</h1>
      <form className="account-settings-form" onSubmit={submit}>
        <Field id="global-query" label="Проект, материал, артефакт или задача" value={query} type="search"
          minLength={2} maxLength={100} required onChange={event => setQuery(event.target.value)} />
        <PrimaryButton type="submit">Найти</PrimaryButton>
      </form>
      {!submitted && <p>Например, введите код материала M01 или часть названия проекта.</p>}
      {error && <p role="alert">{error}</p>}
      {submitted && !results && !error && <p role="status">Ищем…</p>}
      {results?.length === 0 && <p role="status">Ничего не найдено.</p>}
      {results && results.length > 0 && <ul className="support-results">
        {results.map(hit => <SearchResult key={`${hit.kind}:${hit.id}`} hit={hit} />)}
      </ul>}
    </article>
  </main>
}
