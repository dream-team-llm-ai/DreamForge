import { Component, type ReactNode } from 'react'
import { AppHeader, SkipLink } from './ui'

const labels = {
  404: ['Страница не найдена', 'Проверьте адрес или вернитесь к списку проектов.'],
  500: ['Что-то пошло не так', 'Обновите страницу. Если ошибка повторится, вернитесь к списку проектов.'],
  503: ['DreamForge временно недоступен', 'Подождите немного и попробуйте ещё раз.'],
} as const

export function ErrorPage({ code, retry }: { code: keyof typeof labels; retry?: () => void }) {
  const [title, description] = labels[code]
  return (
    <div className="project-page">
      <SkipLink />
      <AppHeader />
      <main className="project-main" id="main-content" tabIndex={-1}>
        <article className="project-card legal-document">
          <h1>{title}</h1>
          <p>{description}</p>
          <div className="projects-actions">
            {retry && <button className="primary-button" type="button" onClick={retry}>Повторить</button>}
            <a href="/projects">К проектам</a>
          </div>
        </article>
      </main>
    </div>
  )
}

export class AppErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (this.state.failed) return <ErrorPage code={500} retry={() => window.location.reload()} />
    return this.props.children
  }
}
