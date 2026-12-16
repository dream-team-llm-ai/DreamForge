import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { groups, tools } from './tools'
import { stageIds, type StageId } from './panels'
import { IconButton } from './Icon'
import documentText from './theory.md?raw'
import './theory.css'

/** Определяет, должно ли оглавление теории быть раскрыто по умолчанию для заданной ширины окна. */
export function shouldDefaultTheoryNavOpen(viewportWidth: number): boolean {
  return viewportWidth > 900
}

const sections = documentText.trim().split(/^# /m).filter(Boolean).map((text, index) => {
  const [title, ...blocks] = text.trim().split(/\r?\n\s*\r?\n/)
  return { id: stageIds[index], title, blocks }
})

function formatInline(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, index) => part.startsWith('**')
    ? <strong key={index}>{part.slice(2, -2)}</strong>
    : part)
}

function theoryBlock(text: string, index: number) {
  if (text.startsWith('## ')) return <h2 key={index}>{text.slice(3)}</h2>
  const lines = text.split(/\r?\n/)
  if (/^\d+\. /.test(text)) return <ol key={index}>
    {lines.map((line, number) => <li key={number}>{formatInline(line.replace(/^\d+\. /, ''))}</li>)}
  </ol>
  if (text.startsWith('- ')) return <ul key={index}>
    {lines.map((line, number) => <li key={number}>{formatInline(line.slice(2))}</li>)}
  </ul>
  return <p key={index}>{formatInline(text)}</p>
}

export function Theory({ section, scrollTop, onPosition, onOpenTab }: {
  section: StageId
  scrollTop?: number
  onPosition: (section: StageId, scrollTop: number) => void
  onOpenTab: (section: StageId) => void
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const article = useRef<HTMLDivElement>(null)
  const anchors = useRef<Partial<Record<StageId, HTMLElement>>>({})
  const reported = useRef<StageId | undefined>(undefined)
  const wasCompactRef = useRef<boolean | null>(null)
  const [navOpen, setNavOpen] = useState<boolean>(() => (
    typeof window !== 'undefined' ? shouldDefaultTheoryNavOpen(window.innerWidth) : true
  ))

  useEffect(() => {
    if (typeof window === 'undefined') return
    const media = typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 900px)')
      : null
    const containerEl = containerRef.current

    function syncCompact(observedWidth?: number) {
      const viewportCompact = media ? media.matches : !shouldDefaultTheoryNavOpen(window.innerWidth)
      const rawWidth = observedWidth ?? containerEl?.getBoundingClientRect().width ?? 0
      const containerCompact = rawWidth > 0 && rawWidth <= 550
      const nextCompact = viewportCompact || containerCompact

      if (wasCompactRef.current === null) {
        wasCompactRef.current = nextCompact
        if (nextCompact) setNavOpen(false)
        return
      }
      if (nextCompact !== wasCompactRef.current) {
        wasCompactRef.current = nextCompact
        setNavOpen(!nextCompact)
      }
    }

    syncCompact()
    const onMediaChange = () => syncCompact()
    media?.addEventListener('change', onMediaChange)

    let observer: ResizeObserver | null = null
    if (containerEl && typeof ResizeObserver === 'function') {
      observer = new ResizeObserver((entries) => {
        syncCompact(entries[0]?.contentRect.width)
      })
      observer.observe(containerEl)
    }

    return () => {
      media?.removeEventListener('change', onMediaChange)
      observer?.disconnect()
    }
  }, [])

  function scrollTo(target: StageId) {
    const scroll = article.current
    const anchor = anchors.current[target]
    if (!scroll || !anchor) return
    scroll.scrollTop += anchor.getBoundingClientRect().top - scroll.getBoundingClientRect().top
  }

  useLayoutEffect(() => {
    if (reported.current === section) return
    reported.current = section
    if (article.current && scrollTop !== undefined) article.current.scrollTop = scrollTop
    else scrollTo(section)
  }, [section, scrollTop])

  function updateSection() {
    const scroll = article.current
    if (!scroll) return
    const line = scroll.getBoundingClientRect().top + 8
    let active: StageId = 'ikr'
    for (const id of stageIds) {
      const top = anchors.current[id]?.getBoundingClientRect().top
      if (top === undefined || top > line) break
      active = id
    }
    reported.current = active
    onPosition(active, scroll.scrollTop)
  }

  return (
    <div className="theory" ref={containerRef}>
      <details
        className="theory-nav"
        open={navOpen}
        onToggle={event => setNavOpen(event.currentTarget.open)}
      >
        <summary>
          <svg className="theory-nav-chevron" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M4 6L8 10L12 6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>Содержание</span>
        </summary>
        <nav aria-label="Содержание теории">
        {groups.map(group => (
          <div className="theory-nav-group" key={group.label}>
            <h3>{group.label}</h3>
            {group.items.map(id => (
              <div className="theory-nav-item" key={id} data-active={section === id}>
                <button type="button" aria-current={section === id ? 'location' : undefined}
                  onClick={event => {
                    if (event.ctrlKey || event.metaKey) {
                      onOpenTab(id)
                      return
                    }
                    reported.current = id
                    scrollTo(id)
                    onPosition(id, article.current?.scrollTop ?? 0)
                    if (wasCompactRef.current || (typeof window !== 'undefined' && !shouldDefaultTheoryNavOpen(window.innerWidth))) {
                      setNavOpen(false)
                    }
                  }}>{tools[id].label}</button>
                <IconButton icon="plus" label={`Открыть «${tools[id].label}» в отдельной вкладке`}
                  onClick={() => onOpenTab(id)} />
              </div>
            ))}
          </div>
        ))}
        </nav>
      </details>
      <article ref={article} className="theory-article" aria-label="Теория разработки продукта"
        tabIndex={0} onScroll={updateSection}>
        {sections.map(({ id, title, blocks }) => (
          <section key={id} ref={element => {
            if (element) anchors.current[id] = element
            else delete anchors.current[id]
          }}>
            <h1>{title}</h1>
            {blocks.map(theoryBlock)}
          </section>
        ))}
      </article>
    </div>
  )
}
