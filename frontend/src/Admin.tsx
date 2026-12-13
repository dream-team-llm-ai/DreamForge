import { useEffect, useRef, useState, type FormEvent } from 'react'
import { apiRequest, errorMessage } from './api/client'
import { LegalLinks } from './Legal'
import { AdminMetrics, AnnouncementEditor } from './AdminMetrics'

type Account = {
  id: string
  name: string
  email: string
  is_admin: boolean
  banned_until: string | null
  ban_reason: string | null
  turns: number
  model_requests: number
  prompt_tokens: number | null
  completion_tokens: number | null
  measured_turns: number
}

const pageSize = 50

export default function Admin() {
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [offset, setOffset] = useState(0)
  const [revision, setRevision] = useState(0)
  const [selected, setSelected] = useState<{ account: Account; action: 'ban' | 'delete' } | null>(null)
  const [until, setUntil] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    void apiRequest<Account[]>(`/admin/users?offset=${offset}&limit=${pageSize + 1}`, { signal: controller.signal })
      .then(setAccounts)
      .catch(cause => {
        if (!controller.signal.aborted) setError(errorMessage(cause, 'Не удалось загрузить список аккаунтов.'))
      })
    return () => controller.abort()
  }, [offset, revision])

  function choose(account: Account, action: 'ban' | 'delete') {
    setSelected({ account, action })
    setReason('')
    setUntil('')
    setActionError('')
  }

  async function moderate(account: Account, action: 'ban' | 'delete' | 'unban') {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setActionError('')
    const user = `/admin/users/${encodeURIComponent(account.id)}`
    try {
      if (action === 'ban') {
        const expiration = new Date(until)
        if (!Number.isFinite(expiration.getTime()) || expiration.getTime() <= Date.now()) {
          setActionError('Укажите будущие дату и время.')
          return
        }
        await apiRequest(`${user}/ban`, { method: 'PUT', body: { until: expiration.toISOString(), reason } })
      } else {
        await apiRequest(action === 'unban' ? `${user}/ban` : user, {
          method: 'DELETE', body: action === 'delete' ? { reason } : undefined,
        })
      }
      setSelected(null)
      setRevision(value => value + 1)
    } catch (cause) {
      setActionError(errorMessage(cause, 'Не удалось выполнить действие.'))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (selected) void moderate(selected.account, selected.action)
  }

  return (
    <main id="main-content" className="project-main">
      <section className="project-card admin-panel" aria-labelledby="admin-heading">
        <a href="/projects">К проектам</a>
        <h1 id="admin-heading">Администрирование</h1>
        <AdminMetrics />
        <AnnouncementEditor />
        <p>Показаны запросы и измеренные токены GigaChat. Старые ходы без счётчиков не входят в сумму токенов.</p>
        {error ? <p role="alert">{error}</p> : null}
        {actionError ? <p role="alert">{actionError}</p> : null}
        {selected ? (
          <form className="admin-action" onSubmit={submit}>
            <h2>{selected.action === 'ban' ? 'Временная блокировка' : 'Удаление аккаунта'} · {selected.account.email}</h2>
            {selected.action === 'ban'
              ? <label>До (местное время) <input type="datetime-local" required value={until} onChange={event => setUntil(event.target.value)} /></label>
              : <p>Личные проекты пользователя будут удалены. Общие проекты и история команды сохранятся.</p>}
            <label>Причина <textarea minLength={3} maxLength={300} required value={reason} onChange={event => setReason(event.target.value)} /></label>
            <div className="admin-controls">
              <button type="submit" className="primary-button" disabled={busy}>{selected.action === 'ban' ? 'Заблокировать' : 'Удалить аккаунт'}</button>
              <button type="button" className="text-button" disabled={busy} onClick={() => setSelected(null)}>Отмена</button>
            </div>
          </form>
        ) : null}
        {accounts === null && !error ? <p role="status">Загрузка…</p> : null}
        {accounts ? (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead><tr><th>Аккаунт</th><th>Запросы</th><th>Токены входа / выхода</th><th>Доступ</th><th>Действия</th></tr></thead>
              <tbody>{accounts.slice(0, pageSize).map(account => {
                const banned = !!account.banned_until && Date.parse(account.banned_until) > Date.now()
                return (
                  <tr key={account.id}>
                    <td><strong>{account.name}</strong><br />{account.email}</td>
                    <td>{account.model_requests}<br /><small>Ходов {account.turns}</small></td>
                    <td>{account.prompt_tokens ?? '—'} / {account.completion_tokens ?? '—'}<br /><small>Измерено {account.measured_turns} из {account.turns}</small></td>
                    <td>{banned ? <>{new Date(account.banned_until!).toLocaleString('ru-RU')}<br />{account.ban_reason}</> : 'Активен'}</td>
                    <td>{account.is_admin ? 'Администратор' : (
                      <div className="admin-controls">
                        {banned
                          ? <button type="button" className="text-button" disabled={busy} onClick={() => void moderate(account, 'unban')}>Разблокировать</button>
                          : <button type="button" className="text-button" disabled={busy} onClick={() => choose(account, 'ban')}>Заблокировать</button>}
                        <button type="button" className="text-button" disabled={busy} onClick={() => choose(account, 'delete')}>Удалить</button>
                      </div>
                    )}</td>
                  </tr>
                )
              })}</tbody>
            </table>
          </div>
        ) : null}
        <div className="admin-controls">
          <button type="button" className="text-button" disabled={offset === 0} onClick={() => setOffset(value => value - pageSize)}>Назад</button>
          <button type="button" className="text-button" disabled={(accounts?.length ?? 0) <= pageSize} onClick={() => setOffset(value => value + pageSize)}>Далее</button>
        </div>
        <LegalLinks />
      </section>
    </main>
  )
}
