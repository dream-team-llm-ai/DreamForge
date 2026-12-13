import { useEffect, useState, type FormEvent } from 'react'
import { apiRequest, errorMessage } from './api/client'
import { Field, PrimaryButton } from './ui'

type Day = {
  day: string
  attempts: number
  new_requests: number
  retries: number
  model_requests: number
  errors: number
  prompt_tokens: number | null
  completion_tokens: number | null
  measured_attempts: number
  avg_response_ms: number | null
}

type Metrics = {
  timezone: string
  retained_projects_created: number
  retained_projects_total: number
  days: Day[]
  errors_by_code: Record<string, number>
}

const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })

export function AdminMetrics() {
  const [metrics, setMetrics] = useState<Metrics | null>(null)
  const [days, setDays] = useState(14)
  const [error, setError] = useState('')

  useEffect(() => {
    const request = new AbortController()
    void apiRequest<Metrics>(`/admin/metrics?days=${days}`, { signal: request.signal })
      .then(value => { if (!request.signal.aborted) setMetrics(value) })
      .catch(reason => {
        if (!request.signal.aborted) setError(errorMessage(reason, 'Не удалось загрузить статистику.'))
      })
    return () => request.abort()
  }, [days])

  return <section aria-labelledby="admin-metrics">
    <h2 id="admin-metrics">Активность и GigaChat</h2>
    <label>Период <select value={days} onChange={event => {
      setError('')
      setMetrics(null)
      setDays(Number(event.target.value))
    }}>
      {[7, 14, 30, 90].map(value => <option key={value} value={value}>{value} дней</option>)}
    </select></label>
    {error && <p role="alert">{error}</p>}
    {!metrics && !error && <p role="status">Загрузка…</p>}
    {metrics && <>
      <p>Создано за период и сейчас доступно {metrics.retained_projects_created}. Всего сохранённых проектов {metrics.retained_projects_total}.</p>
      <p>Дни по {metrics.timezone}. Ошибки считаются среди завершённых попыток с вызовом модели. Среднее время включает подготовку и повторный синтез. «—» означает отсутствие измерения.</p>
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead><tr><th>Дата</th><th>Новые / повторы</th><th>Вызовы модели</th><th>Ошибки</th><th>Токены входа / выхода</th><th>Среднее время</th></tr></thead>
          <tbody>{metrics.days.map(day => <tr key={day.day}>
            <td>{day.day}</td><td>{day.new_requests} / {day.retries}</td><td>{day.model_requests}</td>
            <td>{day.attempts ? `${day.errors} / ${day.attempts} (${number.format(day.errors / day.attempts * 100)} %)` : '—'}</td>
            <td>{day.prompt_tokens ?? '—'} / {day.completion_tokens ?? '—'}<br /><small>Измерено {day.measured_attempts} из {day.attempts}</small></td>
            <td>{day.avg_response_ms == null ? '—' : `${number.format(day.avg_response_ms / 1000)} с`}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <h3>Причины ошибок за период</h3>
      {Object.keys(metrics.errors_by_code).length
        ? <ul>{Object.entries(metrics.errors_by_code).map(([code, count]) => <li key={code}>{code} — {count}</li>)}</ul>
        : <p>Ошибок нет.</p>}
    </>}
  </section>
}

export function AnnouncementEditor() {
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await apiRequest('/admin/announcements', { method: 'POST', body: { title: title.trim(), text: body.trim() } })
      setTitle('')
      setBody('')
      setNotice('Объявление опубликовано для всех пользователей.')
    } catch (reason) {
      setError(errorMessage(reason, 'Не удалось опубликовать объявление.'))
    } finally { setBusy(false) }
  }

  return <form className="account-settings-form" onSubmit={publish}>
    <h2>Объявление для всех пользователей</h2>
    <Field id="announcement-title" label="Заголовок" value={title} maxLength={100}
      required onChange={event => setTitle(event.target.value)} />
    <label>Текст объявления <textarea value={body} maxLength={2000}
      required onChange={event => setBody(event.target.value)} /></label>
    <PrimaryButton type="submit" disabled={busy || !title.trim() || !body.trim()}>Опубликовать</PrimaryButton>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
  </form>
}
