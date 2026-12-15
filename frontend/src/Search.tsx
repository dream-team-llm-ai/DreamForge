import { useEffect, useState, type FormEvent } from 'react'
import { apiRequest, errorMessage } from './api/client'
import { moduleKeyToToolId } from './api/projects'
import { BackLink, PrimaryButton, SupportPageLayout, type HeaderAccountProps } from './ui'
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

const groupOrder: ReadonlyArray<{ kind: Hit['kind']; label: string }> = [
  { kind: 'project', label: 'Проекты' },
  { kind: 'material', label: 'Материалы' },
  { kind: 'artifact', label: 'Артефакты' },
  { kind: 'task', label: 'Задачи' },
]

export function groupSearchResults(hits: Hit[]) {
  return groupOrder
    .map(group => ({
      ...group,
      items: hits.filter(hit => hit.kind === group.kind),
    }))
    .filter(group => group.items.length > 0)
}

export function hitPath(hit: Hit) {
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
  return <li className="search-result-item">
    <div className="search-result-title">
      {hit.onboarding_completed ? <a className="search-result-link" href={hitPath(hit)}>{label}</a> : <strong>{label}</strong>}
    </div>
    <p className="search-result-meta">
      {kindNames[hit.kind]}{hit.kind !== 'project' && ` · ${hit.project_title}`}
      {!hit.onboarding_completed && (
        <>
          {' · '}
          <span className="search-result-badge">Онбординг не завершён</span>
        </>
      )}
    </p>
    {!hit.onboarding_completed && <p className="search-result-blocked">Сначала завершите онбординг: чтобы открыть результат, завершите настройку проекта.{' '}
      <a className="search-result-action" href={hitPath(hit)}>Продолжить настройку проекта</a></p>}
  </li>
}

function readSearchQueryFromWindow(): string {
  if (typeof window === 'undefined') return ''
  const stateQuery = window.history?.state?.dreamforgeSearchQuery
  if (typeof stateQuery === 'string') return stateQuery
  return new URLSearchParams(window.location?.search ?? '').get('q') ?? ''
}

export default function Search(props: HeaderAccountProps = {}) {
  const [query, setQuery] = useState(() => readSearchQueryFromWindow())
  const [submitted, setSubmitted] = useState<{ text: string } | null>(() => {
    const text = readSearchQueryFromWindow().trim()
    return text.length >= 2 ? { text } : null
  })
  const [results, setResults] = useState<Hit[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
    function syncFromHistory() {
      const next = readSearchQueryFromWindow()
      const text = next.trim()
      setQuery(next)
      setResults(null)
      setError('')
      setSubmitted(text.length >= 2 ? { text } : null)
    }
    window.addEventListener('popstate', syncFromHistory)
    return () => window.removeEventListener('popstate', syncFromHistory)
  }, [])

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
    window.history.replaceState(
      { ...window.history.state, dreamforgeSearchQuery: text },
      '',
      `/search?${new URLSearchParams({ q: text })}`,
    )
    setSubmitted({ text })
  }

  const groups = results ? groupSearchResults(results) : []

  return (
    <SupportPageLayout {...props}>
      <article className="project-card support-card search-card">
        <BackLink href="/projects" label="К проектам" />
        <h1>Поиск</h1>
        <form className="search-form" onSubmit={submit}>
          <label className="search-label" htmlFor="global-query">Проект, материал, артефакт или задача</label>
          <div className="search-bar">
            <input
              id="global-query"
              className="search-input"
              value={query}
              type="search"
              minLength={2}
              maxLength={100}
              placeholder="Введите запрос (от 2 символов)"
              aria-describedby="global-query-hint"
              required
              onChange={event => setQuery(event.target.value)}
            />
            <PrimaryButton type="submit">Найти</PrimaryButton>
          </div>
          <p id="global-query-hint" className="search-hint">Например, введите код материала M01, часть названия проекта или задачу.</p>
        </form>
        {error && <p className="support-alert" role="alert">{error}</p>}
        {submitted && !results && !error && <p className="support-status" role="status">Ищем…</p>}
        {results?.length === 0 && (
          <div className="search-empty" role="status">
            <p>Ничего не найдено.</p>
            <small>Попробуйте более короткое слово или проверьте код материала.</small>
          </div>
        )}
        {groups.length > 0 && (
          <div className="search-groups">
            {groups.map(group => (
              <section key={group.kind} className="search-group" aria-labelledby={`search-group-${group.kind}`}>
                <h2 id={`search-group-${group.kind}`}>
                  <span>{group.label}</span>
                  <span className="search-group-count">{group.items.length}</span>
                </h2>
                <ul className="support-results search-results-list">
                  {group.items.map(hit => <SearchResult key={`${hit.kind}:${hit.id}`} hit={hit} />)}
                </ul>
              </section>
            ))}
          </div>
        )}
      </article>
    </SupportPageLayout>
  )
}
