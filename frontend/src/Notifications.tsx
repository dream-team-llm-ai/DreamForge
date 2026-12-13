import { useEffect, useState } from 'react'
import { apiRequest, errorMessage } from './api/client'
import './notifications.css'

type Notice = { id: string; title: string; text: string; created_at: string; read: boolean }
const pageSize = 25

export default function Notifications() {
  const [items, setItems] = useState<Notice[] | null>(null)
  const [offset, setOffset] = useState(0)
  const [error, setError] = useState('')

  useEffect(() => {
    const request = new AbortController()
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
    setError('')
    try {
      await apiRequest(`/notifications/${encodeURIComponent(id)}/read`, { method: 'PUT' })
      setItems(current => current?.map(item => item.id === id ? { ...item, read: true } : item) ?? null)
    } catch (reason) {
      setError(errorMessage(reason, 'Не удалось отметить уведомление.'))
    }
  }

  return <main className="project-main" id="main-content">
    <article className="project-card support-card">
      <a href="/projects">К проектам</a>
      <h1>Уведомления</h1>
      {error && <p role="alert">{error}</p>}
      {!items && !error && <p role="status">Загрузка…</p>}
      {items?.length === 0 && <div className="notifications-empty" role="status">
        <h2>{offset === 0 ? 'Пока нет уведомлений' : 'Более ранних уведомлений нет'}</h2>
        {offset === 0 && <p>Здесь появятся объявления DreamForge.</p>}
      </div>}
      {items?.map(item => <section key={item.id}>
        <h2>{item.title}</h2>
        <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString('ru-RU')}</time>
        <p className="announcement-text">{item.text}</p>
        {item.read ? <small>Прочитано</small>
          : <button type="button" className="text-button" onClick={() => void markAsRead(item.id)}>Отметить прочитанным</button>}
      </section>)}
      <div className="projects-actions">
        {offset > 0 && <button className="text-button" type="button" onClick={() => page(offset - pageSize)}>Назад</button>}
        {items?.length === pageSize && <button className="text-button" type="button" onClick={() => page(offset + pageSize)}>Далее</button>}
      </div>
    </article>
  </main>
}
