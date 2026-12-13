import { useEffect, useRef, useState } from 'react'
import { apiRequest, errorMessage } from './api/client'
import { BackLink, SupportPageLayout, type HeaderAccountProps } from './ui'
import './notifications.css'

export type Notice = { id: string; title: string; text: string; created_at: string; read: boolean }
export const pageSize = 25

export type NotificationsListProps = HeaderAccountProps & {
  items: Notice[] | null
  offset?: number
  error?: string
  markingIds?: ReadonlySet<string>
  onMarkAsRead?: (id: string) => void
  onPage?: (nextOffset: number) => void
}

export async function markNotificationRead(id: string): Promise<void> {
  await apiRequest(`/notifications/${encodeURIComponent(id)}/read`, { method: 'PUT' })
}

export function NotificationsList({
  items,
  offset = 0,
  error = '',
  markingIds,
  onMarkAsRead,
  onPage,
  ...headerProps
}: NotificationsListProps) {
  return (
    <SupportPageLayout {...headerProps}>
      <article className="project-card support-card notifications-card">
        <BackLink href="/projects" label="К проектам" />
        <h1>Уведомления</h1>
        <p className="support-lead">Системные объявления организаторов учебного пилота для всех участников.</p>
        {error && <p className="support-alert" role="alert">{error}</p>}
        {!items && !error && <p className="support-status" role="status">Загрузка…</p>}
        {items?.length === 0 && <div className="notifications-empty" role="status">
          <span className="notifications-empty-icon" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
              <path d="M10 3.5a4.5 4.5 0 0 0-4.5 4.5v2.7L4.2 13a.8.8 0 0 0 .7 1.2h10.2a.8.8 0 0 0 .7-1.2l-1.3-2.3V8A4.5 4.5 0 0 0 10 3.5Zm0 13.5a1.8 1.8 0 0 1-1.7-1.2h3.4A1.8 1.8 0 0 1 10 17Z"
                stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <h2>{offset === 0 ? 'Пока нет уведомлений' : 'Более ранних уведомлений нет'}</h2>
          {offset === 0 && <p>Здесь появятся объявления DreamForge.</p>}
          <a className="support-secondary-link" href="/projects">Перейти к проектам</a>
        </div>}
        {items && items.length > 0 && (
          <div className="notifications-list">
            {items.map(item => {
              const marking = markingIds?.has(item.id) ?? false
              return (
                <section key={item.id} className={item.read ? 'notification-item' : 'notification-item notification-item--unread'}>
                  <header className="notification-item-header">
                    <h2>{item.title}</h2>
                    <div className="notification-item-meta">
                      {!item.read && <span className="notification-badge">Новое</span>}
                      <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString('ru-RU')}</time>
                    </div>
                  </header>
                  <p className="announcement-text">{item.text}</p>
                  <footer className="notification-item-footer">
                    {item.read
                      ? <small className="notification-read-label">Прочитано</small>
                      : <button type="button" className="support-secondary-btn" disabled={marking} onClick={() => onMarkAsRead?.(item.id)}>
                          {marking ? 'Отмечаем…' : 'Отметить прочитанным'}
                        </button>}
                  </footer>
                </section>
              )
            })}
          </div>
        )}
        {(offset > 0 || items?.length === pageSize) && (
          <div className="projects-actions notifications-pagination">
            {offset > 0 && <button className="support-secondary-btn" type="button" onClick={() => onPage?.(offset - pageSize)}>Назад</button>}
            {items?.length === pageSize && <button className="support-secondary-btn" type="button" onClick={() => onPage?.(offset + pageSize)}>Далее</button>}
          </div>
        )}
      </article>
    </SupportPageLayout>
  )
}

export default function Notifications(props: HeaderAccountProps = {}) {
  const [items, setItems] = useState<Notice[] | null>(null)
  const [offset, setOffset] = useState(0)
  const [error, setError] = useState('')
  const [markingIds, setMarkingIds] = useState<Set<string>>(() => new Set())
  const inFlight = useRef<Set<string>>(new Set())

  useEffect(() => {
    const request = new AbortController()
    setError('')
    void apiRequest<Notice[]>(`/notifications?offset=${offset}`, { signal: request.signal })
      .then(result => { if (!request.signal.aborted) setItems(result) })
      .catch(reason => {
        if (!request.signal.aborted) setError(errorMessage(reason, 'Не удалось загрузить уведомления.'))
      })
    return () => request.abort()
  }, [offset])

  function page(next: number) {
    setError('')
    setItems(null)
    setOffset(next)
  }

  async function markAsRead(id: string) {
    if (inFlight.current.has(id)) return
    inFlight.current.add(id)
    setMarkingIds(current => new Set(current).add(id))
    setError('')
    try {
      await markNotificationRead(id)
      setItems(current => current?.map(item => item.id === id ? { ...item, read: true } : item) ?? null)
    } catch (reason) {
      setError(errorMessage(reason, 'Не удалось отметить уведомление.'))
    } finally {
      inFlight.current.delete(id)
      setMarkingIds(current => {
        const next = new Set(current)
        next.delete(id)
        return next
      })
    }
  }

  return <NotificationsList
    {...props}
    items={items}
    offset={offset}
    error={error}
    markingIds={markingIds}
    onMarkAsRead={id => void markAsRead(id)}
    onPage={page}
  />
}
