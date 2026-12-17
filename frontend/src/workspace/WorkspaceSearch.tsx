import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { apiRequest } from '../api/client'
import type { BacklogItemOut, MaterialOut, SprintDetailOut, TeamReviewOut } from '../api/types'
import { ExternalLinkIcon } from '../ExternalLinkIcon'
import { useWorkspaceContext } from './WorkspaceContext'
import {
  buildLocalSearchOptions,
  mergeAndGroupSearchOptions,
  splitHighlightSegments,
  type ServerSearchHit,
  type WorkspaceSearchOption,
  type WorkspaceSearchTarget,
} from './workspaceSearchModel'
import './workspaceSearch.css'

export type WorkspaceSearchBoxProps = {
  projectId: string
  materials: MaterialOut[]
  backlog: BacklogItemOut[]
  sprints: SprintDetailOut[]
  teamReviews: TeamReviewOut[]
  onSelectTarget: (target: WorkspaceSearchTarget) => void
  fetchHits?: (projectId: string, query: string, signal: AbortSignal) => Promise<ServerSearchHit[]>
}

export interface ServerSearchState {
  projectId: string
  query: string
  items: ServerSearchHit[]
}

/** Возвращает серверные результаты поиска только если они относятся к текущему проекту и запросу. */
export function selectCurrentServerHits(
  state: ServerSearchState,
  projectId: string,
  trimmedQuery: string,
): ServerSearchHit[] {
  if (trimmedQuery.length < 2 || state.projectId !== projectId || state.query !== trimmedQuery) {
    return []
  }
  return state.items
}

function defaultFetchHits(
  projectId: string,
  query: string,
  signal: AbortSignal,
): Promise<ServerSearchHit[]> {
  const params = new URLSearchParams({ q: query, project_id: projectId })
  return apiRequest<ServerSearchHit[]>(`/search?${params}`, { signal })
}

function HighlightText({ text, query }: { text: string; query: string }) {
  const segments = splitHighlightSegments(text, query)
  return (
    <>
      {segments.map((segment, index) =>
        segment.match ? (
          <mark key={index} className="workspace-search-mark">
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </>
  )
}

export function WorkspaceSearchBox({
  projectId,
  materials,
  backlog,
  sprints,
  teamReviews,
  onSelectTarget,
  fetchHits = defaultFetchHits,
}: WorkspaceSearchBoxProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const requestIdRef = useRef(0)
  const listboxId = useId()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [serverResult, setServerResult] = useState<ServerSearchState>({
    projectId,
    query: '',
    items: [],
  })
  const [loading, setLoading] = useState(false)
  const [searchError, setSearchError] = useState(false)

  const trimmedQuery = query.trim()

  const localOptions = useMemo(
    () =>
      buildLocalSearchOptions(trimmedQuery, {
        materials,
        backlog,
        sprints,
        teamReviews,
      }),
    [trimmedQuery, materials, backlog, sprints, teamReviews],
  )

  const activeServerHits = selectCurrentServerHits(serverResult, projectId, trimmedQuery)

  const groups = useMemo(
    () => mergeAndGroupSearchOptions(localOptions, activeServerHits),
    [localOptions, activeServerHits],
  )

  const flatOptions = useMemo(() => groups.flatMap(group => group.items), [groups])
  const showPopover = open && (trimmedQuery.length > 0 || mobileOpen)
  const activeOption =
    activeIndex >= 0 && activeIndex < flatOptions.length ? flatOptions[activeIndex] : null

  useEffect(() => {
    setActiveIndex(flatOptions.length > 0 ? 0 : -1)
  }, [trimmedQuery, flatOptions.length])

  useEffect(() => {
    const requestId = ++requestIdRef.current
    if (!open || trimmedQuery.length < 2) {
      setServerResult({ projectId, query: trimmedQuery, items: [] })
      setLoading(false)
      setSearchError(false)
      return
    }
    const controller = new AbortController()
    setServerResult({ projectId, query: trimmedQuery, items: [] })
    setLoading(true)
    setSearchError(false)
    const timer = window.setTimeout(() => {
      void fetchHits(projectId, trimmedQuery, controller.signal)
        .then(items => {
          if (controller.signal.aborted || requestIdRef.current !== requestId) return
          setServerResult({ projectId, query: trimmedQuery, items })
          setLoading(false)
        })
        .catch(() => {
          if (controller.signal.aborted || requestIdRef.current !== requestId) return
          setServerResult({ projectId, query: trimmedQuery, items: [] })
          setLoading(false)
          setSearchError(true)
        })
    }, 180)
    return () => {
      requestIdRef.current += 1
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [open, trimmedQuery, projectId, fetchHits])

  useEffect(() => {
    function onGlobalKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        if (document.querySelector('dialog[open]')) return
        event.preventDefault()
        setMobileOpen(true)
        setOpen(true)
        requestAnimationFrame(() => {
          inputRef.current?.focus()
          inputRef.current?.select()
        })
      }
    }
    window.addEventListener('keydown', onGlobalKeyDown)
    return () => window.removeEventListener('keydown', onGlobalKeyDown)
  }, [])

  useEffect(() => {
    if (!open && !mobileOpen) return
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node | null
      if (target && rootRef.current?.contains(target)) return
      setOpen(false)
      setMobileOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open, mobileOpen])

  function closeSearch(restoreMobileTrigger: boolean) {
    setOpen(false)
    if (mobileOpen) {
      setMobileOpen(false)
      if (restoreMobileTrigger) {
        requestAnimationFrame(() => triggerRef.current?.focus())
      }
    }
  }

  function handleSelect(option: WorkspaceSearchOption) {
    onSelectTarget(option.target)
    setOpen(false)
    setMobileOpen(false)
  }

  const globalSearchHref = trimmedQuery
    ? `/search?${new URLSearchParams({ q: trimmedQuery })}`
    : '/search'

  const optionIndexById = new Map<string, number>()
  flatOptions.forEach((option, index) => optionIndexById.set(option.optionId, index))

  return (
    <div
      ref={rootRef}
      className={mobileOpen ? 'workspace-search workspace-search--mobile-open' : 'workspace-search'}
    >
      <button
        ref={triggerRef}
        type="button"
        className="workspace-search-trigger"
        aria-label="Поиск по проекту"
        aria-expanded={mobileOpen}
        onClick={() => {
          const next = !mobileOpen
          setMobileOpen(next)
          setOpen(next)
          if (next) {
            requestAnimationFrame(() => inputRef.current?.focus())
          }
        }}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="7" cy="7" r="4.75" stroke="currentColor" strokeWidth="1.5" />
          <path d="M10.75 10.75L14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>

      <div className="workspace-search-shell">
        <div className="workspace-search-input-wrap">
          <svg
            className="workspace-search-icon"
            width="15"
            height="15"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <circle cx="7" cy="7" r="4.75" stroke="currentColor" strokeWidth="1.5" />
            <path d="M10.75 10.75L14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <input
            ref={inputRef}
            type="search"
            role="combobox"
            className="workspace-search-input"
            aria-label="Поиск по проекту"
            aria-expanded={showPopover}
            aria-controls={showPopover && groups.length > 0 ? listboxId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={showPopover && activeOption ? activeOption.optionId : undefined}
            placeholder="Поиск по проекту…"
            value={query}
            onFocus={() => setOpen(true)}
            onChange={event => {
              setQuery(event.target.value)
              setOpen(true)
            }}
            onKeyDown={event => {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                setOpen(true)
                if (flatOptions.length > 0) {
                  setActiveIndex(prev => (prev + 1) % flatOptions.length)
                }
                return
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault()
                setOpen(true)
                if (flatOptions.length > 0) {
                  setActiveIndex(prev => (prev <= 0 ? flatOptions.length - 1 : prev - 1))
                }
                return
              }
              if (event.key === 'Enter' && showPopover && activeOption) {
                event.preventDefault()
                handleSelect(activeOption)
                return
              }
              if (event.key === 'Escape') {
                if (showPopover) {
                  event.preventDefault()
                  closeSearch(true)
                } else if (query) {
                  event.preventDefault()
                  setQuery('')
                }
              }
            }}
          />
          {query ? (
            <button
              type="button"
              className="workspace-search-clear"
              aria-label="Очистить поиск"
              onClick={() => {
                setQuery('')
                setServerResult({ projectId, query: '', items: [] })
                setOpen(true)
                inputRef.current?.focus()
              }}
            >
              ×
            </button>
          ) : (
            <kbd className="workspace-search-kbd" aria-hidden="true">
              Ctrl K
            </kbd>
          )}
          {mobileOpen && (
            <button
              type="button"
              className="workspace-search-mobile-close"
              aria-label="Закрыть поиск"
              onClick={() => closeSearch(true)}
            >
              Отмена
            </button>
          )}
        </div>

        {showPopover && (
          <div className="workspace-search-popover">
            {trimmedQuery.length === 0 ? (
              <p className="workspace-search-hint" role="status">
                Начните ввод, чтобы найти окно, артефакт, материал, задачу, спринт или встречу.
              </p>
            ) : groups.length === 0 ? (
              <div className="workspace-search-empty" role="status">
                {loading
                  ? 'Ищем в проекте…'
                  : searchError
                    ? 'Не удалось получить результаты сервера.'
                    : 'Ничего не найдено в текущем проекте.'}
              </div>
            ) : (
              <div
                id={listboxId}
                role="listbox"
                aria-label="Результаты поиска по проекту"
                className="workspace-search-results"
              >
                {groups.map(group => (
                  <div key={group.key} className="workspace-search-group" role="group" aria-label={group.label}>
                    <div className="workspace-search-group-label">{group.label}</div>
                    {group.items.map(option => {
                      const idx = optionIndexById.get(option.optionId) ?? -1
                      const isActive = idx === activeIndex
                      return (
                        <button
                          key={option.optionId}
                          id={option.optionId}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          className={
                            isActive
                              ? 'workspace-search-option workspace-search-option--active'
                              : 'workspace-search-option'
                          }
                          onMouseEnter={() => setActiveIndex(idx)}
                          onMouseDown={event => event.preventDefault()}
                          onClick={() => handleSelect(option)}
                        >
                          <span className="workspace-search-option-top">
                            <span className="workspace-search-option-title">
                              <HighlightText text={option.title} query={trimmedQuery} />
                            </span>
                            <span className="workspace-search-badge">{option.badge}</span>
                          </span>
                          {option.snippet && (
                            <span className="workspace-search-snippet">
                              <HighlightText text={option.snippet} query={trimmedQuery} />
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                ))}
              </div>
            )}

            <div className="workspace-search-footer">
              {loading && groups.length > 0 && (
                <span className="workspace-search-status" role="status">
                  Уточняем по серверу…
                </span>
              )}
              <a
                className="workspace-search-global-link"
                href={globalSearchHref}
                onClick={() => setOpen(false)}
              >
                <span>Искать по всем проектам</span>
                <ExternalLinkIcon />
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export function WorkspaceSearch() {
  const { state, actions } = useWorkspaceContext()
  return (
    <WorkspaceSearchBox
      projectId={state.project.id}
      materials={state.materials}
      backlog={state.backlog}
      sprints={state.sprints}
      teamReviews={state.teamReviews}
      onSelectTarget={actions.navigateToSearchTarget}
    />
  )
}
