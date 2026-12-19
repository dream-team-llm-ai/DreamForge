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
  build_sha?: string
  llm_model?: string
  retained_projects_created: number
  retained_projects_total: number
  days: Day[]
  errors_by_code: Record<string, number>
}

const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })

export type TokenCellFormat = {
  primary: string
  secondary: string
  state: 'empty' | 'unmeasured' | 'measured'
}

export function formatTokenUsageCell(
  promptTokens: number | null,
  completionTokens: number | null,
  measuredCount: number,
  totalCount: number,
): TokenCellFormat {
  if (measuredCount > 0 && promptTokens !== null && completionTokens !== null) {
    return {
      primary: `${number.format(promptTokens)} / ${number.format(completionTokens)}`,
      secondary: `Измерено ${measuredCount} из ${totalCount}`,
      state: 'measured',
    }
  }
  if (totalCount === 0) {
    return {
      primary: '—',
      secondary: 'Запросов не было',
      state: 'empty',
    }
  }
  return {
    primary: 'Нет замера (до учёта токенов)',
    secondary: `Измерено ${measuredCount} из ${totalCount}`,
    state: 'unmeasured',
  }
}

export function AdminMetricsContent({ metrics }: { metrics: Metrics }) {
  return <>
    <p className="admin-note">
      Сборка: <code>{metrics.build_sha ?? '—'}</code> · Модель ИИ: <code>{metrics.llm_model ?? '—'}</code>.
    </p>
    <p className="admin-note">Создано за период и сейчас доступно {metrics.retained_projects_created}. Всего сохранённых проектов {metrics.retained_projects_total}.</p>
    <p className="admin-note">Дни по {metrics.timezone}. Ошибки считаются среди завершённых попыток с вызовом модели. Среднее время включает подготовку и повторный синтез. <code>0 / 0</code> — зафиксированный нулевой расход; «Нет замера (до учёта токенов)» — старые вызовы без счётчика; «—» — запросов не было.</p>
    <div className="admin-table-wrap" tabIndex={0} role="region" aria-label="Таблица активности ИИ-провайдеров">
      <table className="admin-table">
        <thead><tr><th scope="col">Дата</th><th scope="col">Новые / повторы</th><th scope="col">Вызовы модели</th><th scope="col">Ошибки</th><th scope="col">Токены входа / выхода</th><th scope="col">Среднее время</th></tr></thead>
        <tbody>{metrics.days.map(day => {
          const tokenUsage = formatTokenUsageCell(
            day.prompt_tokens,
            day.completion_tokens,
            day.measured_attempts,
            day.attempts,
          )
          return <tr key={day.day}>
            <td>{day.day}</td><td>{day.new_requests} / {day.retries}</td><td>{day.model_requests}</td>
            <td>{day.attempts ? `${day.errors} / ${day.attempts} (${number.format(day.errors / day.attempts * 100)} %)` : '—'}</td>
            <td className={tokenUsage.state === 'unmeasured' ? 'admin-token-unmeasured' : undefined}>
              {tokenUsage.primary}<br /><small>{tokenUsage.secondary}</small>
            </td>
            <td>{day.avg_response_ms == null ? '—' : `${number.format(day.avg_response_ms / 1000)} с`}</td>
          </tr>
        })}</tbody>
      </table>
    </div>
    <h3>Причины ошибок за период</h3>
    {Object.keys(metrics.errors_by_code).length
      ? <ul className="admin-error-list">{Object.entries(metrics.errors_by_code).map(([code, count]) => <li key={code}>{code} — {count}</li>)}</ul>
      : <p className="admin-note">Ошибок нет.</p>}
  </>
}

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

  return <section className="admin-section" aria-labelledby="admin-metrics">
    <div className="admin-section-header">
      <h2 id="admin-metrics">Активность и ИИ</h2>
      <label className="admin-inline-field">Период <select className="admin-select" value={days} onChange={event => {
        setError('')
        setMetrics(null)
        setDays(Number(event.target.value))
      }}>
        {[7, 14, 30, 90].map(value => <option key={value} value={value}>{value} дней</option>)}
      </select></label>
    </div>
    {error && <p className="support-alert" role="alert">{error}</p>}
    {!metrics && !error && <p className="support-status" role="status">Загрузка…</p>}
    {metrics && <AdminMetricsContent metrics={metrics} />}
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

  return <section className="admin-section" aria-labelledby="announcement-heading">
    <form className="admin-form" onSubmit={publish}>
      <h2 id="announcement-heading">Объявление для всех пользователей</h2>
      <Field id="announcement-title" label="Заголовок" value={title} maxLength={100}
        required onChange={event => setTitle(event.target.value)} />
      <label className="admin-field-label">Текст объявления <textarea className="admin-textarea" value={body} maxLength={2000}
        required onChange={event => setBody(event.target.value)} /></label>
      <PrimaryButton type="submit" disabled={busy || !title.trim() || !body.trim()}>Опубликовать</PrimaryButton>
      {notice && <p className="admin-notice-ok" role="status">{notice}</p>}
      {error && <p className="support-alert" role="alert">{error}</p>}
    </form>
  </section>
}
