import type { ProjectOut } from './api/types'
import { routePath } from './router'

export type ProjectSortMode = 'updated' | 'title'

const DEMO_TITLE_RE = /^демо(?:проект)?(?:\s*[·:—–-]|\s|$)/i

/** Определяет, является ли карточка демонстрационным проектом по префиксу названия. */
export function isDemoProject(project: Pick<ProjectOut, 'title'>): boolean {
  return DEMO_TITLE_RE.test(project.title.trim())
}

/** Сортирует проекты по дате обновления (сначала свежие) или по названию (А–Я). */
export function sortProjects(projects: readonly ProjectOut[], sortBy: ProjectSortMode): ProjectOut[] {
  const list = [...projects]
  const parsedTime = (iso: string) => {
    const ms = Date.parse(iso)
    return Number.isFinite(ms) ? ms : 0
  }
  const byTitle = (a: ProjectOut, b: ProjectOut) =>
    a.title.localeCompare(b.title, 'ru', { sensitivity: 'base' })

  list.sort((a, b) => {
    if (sortBy === 'title') {
      const titleCmp = byTitle(a, b)
      return titleCmp !== 0 ? titleCmp : parsedTime(b.updated_at) - parsedTime(a.updated_at)
    }
    const timeDiff = parsedTime(b.updated_at) - parsedTime(a.updated_at)
    return timeDiff !== 0 ? timeDiff : byTitle(a, b)
  })
  return list
}

/** Форматирует счётчик проектов с корректным русским склонением. */
export function formatProjectsCount(count: number): string {
  const mod100 = count % 100
  const mod10 = count % 10
  if (mod100 >= 11 && mod100 <= 14) return `${count} проектов`
  if (mod10 === 1) return `${count} проект`
  if (mod10 >= 2 && mod10 <= 4) return `${count} проекта`
  return `${count} проектов`
}

function projectPath(project: ProjectOut): string {
  return routePath({ name: project.onboarding_completed ? 'workspace' : 'onboarding', projectId: project.id })
}

type ProjectsListCardProps = {
  isListRoute?: boolean
  projects?: ProjectOut[]
  loading?: boolean
  error?: string
  sortBy: ProjectSortMode
  onSortChange: (next: ProjectSortMode) => void
  demoBusy?: boolean
  demoError?: string
  onOpenDemo?: () => void
  onNavigate?: (path: string) => void
}

export function ProjectsListCard({
  isListRoute = true,
  projects,
  loading = false,
  error = '',
  sortBy,
  onSortChange,
  demoBusy = false,
  demoError = '',
  onOpenDemo,
  onNavigate,
}: ProjectsListCardProps) {
  const sortedProjects = projects ? sortProjects(projects, sortBy) : []
  const onboardingCount = projects ? projects.filter(item => !item.onboarding_completed).length : 0

  function handleLinkClick(path: string, event: React.MouseEvent<HTMLAnchorElement>) {
    if (!onNavigate || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    onNavigate(path)
  }

  return (
    <section className="project-card projects-card" aria-labelledby="projects-title">
      <header className="projects-header-row">
        <h1 id="projects-title">Проекты</h1>
        <div className="projects-actions project-action-row">
          {isListRoute ? (
            <a
              className="primary-button"
              href="/projects/new"
              onClick={event => handleLinkClick('/projects/new', event)}
            >
              Создать проект
            </a>
          ) : (
            <a
              className="text-button"
              href="/projects"
              onClick={event => handleLinkClick('/projects', event)}
            >
              К списку проектов
            </a>
          )}
          {isListRoute && (
            <button
              className="projects-demo-btn"
              type="button"
              disabled={demoBusy}
              onClick={onOpenDemo}
            >
              {demoBusy ? 'Открываем…' : 'Открыть демопроект'}
            </button>
          )}
        </div>
      </header>
      {isListRoute && (
        <p className="projects-demo-hint">
          Демопроект создаёт готовый пример для знакомства с сервисом.
        </p>
      )}
      {demoError && <p className="field-error" role="alert">{demoError}</p>}
      {loading ? (
        <p role="status">Загрузка…</p>
      ) : error ? (
        <p className="field-error" role="alert">{error}</p>
      ) : (
        <>
          {sortedProjects.length > 0 && (
            <div className="projects-toolbar">
              <p className="projects-count">
                {formatProjectsCount(sortedProjects.length)}
                {onboardingCount > 0 ? ` · на онбординге: ${onboardingCount}` : ''}
              </p>
              <label className="projects-sort" htmlFor="projects-sort-select">
                <span>Сортировка</span>
                <select
                  id="projects-sort-select"
                  value={sortBy}
                  onChange={event => onSortChange(event.target.value as ProjectSortMode)}
                >
                  <option value="updated">Сначала обновлённые</option>
                  <option value="title">По названию (А–Я)</option>
                </select>
              </label>
            </div>
          )}
          <div className="projects-list">
            {sortedProjects.map(item => {
              const path = projectPath(item)
              const demo = isDemoProject(item)
              return (
                <a
                  key={item.id}
                  href={path}
                  className={demo ? 'projects-item projects-item--demo' : 'projects-item'}
                  onClick={event => handleLinkClick(path, event)}
                >
                  <span className="projects-item-copy">
                    <span className="projects-item-title-row">
                      <strong>{item.title}</strong>
                      {demo && (
                        <span className="projects-kind-badge projects-kind-badge--demo">Демопроект</span>
                      )}
                    </span>
                    {item.description.trim() && <small>{item.description}</small>}
                  </span>
                  <span className="projects-item-status">
                    <span
                      className={
                        item.onboarding_completed
                          ? 'projects-status-badge projects-status-badge--active'
                          : 'projects-status-badge projects-status-badge--onboarding'
                      }
                    >
                      {item.onboarding_completed ? 'Рабочая область' : 'Нужен онбординг'}
                    </span>
                    <span className="projects-item-updated">
                      Обновлён{' '}
                      <time dateTime={item.updated_at}>
                        {new Date(item.updated_at).toLocaleString('ru-RU', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })}
                      </time>
                    </span>
                  </span>
                </a>
              )
            })}
            {!sortedProjects.length && (
              <div className="projects-empty">
                <p className="projects-empty-title">Проектов пока нет</p>
                <p className="projects-empty-copy">
                  Создайте новый проект с нуля или откройте готовый демопроект, чтобы познакомиться с интерфейсом.
                </p>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  )
}
