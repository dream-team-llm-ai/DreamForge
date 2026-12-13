import { useEffect, useRef, useState, type FormEvent } from 'react'
import { apiRequest, errorMessage } from './api/client'
import { LegalLinks } from './Legal'
import { AdminMetrics, AnnouncementEditor } from './AdminMetrics'
import { BackLink, SupportPageLayout, type HeaderAccountProps } from './ui'
import './admin.css'

export type Account = {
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

export const pageSize = 50

export type AdminPanelViewProps = HeaderAccountProps & {
  accounts: Account[] | null
  offset?: number
  error?: string
  actionError?: string
  selected?: { account: Account; action: 'ban' | 'delete' } | null
  until?: string
  reason?: string
  busy?: boolean
  onUntilChange?: (value: string) => void
  onReasonChange?: (value: string) => void
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void
  onCancel?: () => void
  onChoose?: (account: Account, action: 'ban' | 'delete') => void
  onUnban?: (account: Account) => void
  onPage?: (nextOffset: number) => void
}

export function AdminPanelView({
  accounts,
  offset = 0,
  error = '',
  actionError = '',
  selected = null,
  until = '',
  reason = '',
  busy = false,
  onUntilChange,
  onReasonChange,
  onSubmit,
  onCancel,
  onChoose,
  onUnban,
  onPage,
  ...headerProps
}: AdminPanelViewProps) {
  return (
    <SupportPageLayout {...headerProps}>
      <section className="project-card admin-panel" aria-labelledby="admin-heading">
        <div>
          <BackLink href="/projects" label="К проектам" />
          <h1 id="admin-heading">Администрирование</h1>
        </div>
        <AdminMetrics />
        <AnnouncementEditor />
        <section className="admin-section" aria-labelledby="admin-accounts-heading">
          <h2 id="admin-accounts-heading">Аккаунты участников</h2>
          <p className="admin-note">Показаны запросы и измеренные токены GigaChat. Старые ходы без счётчиков не входят в сумму токенов.</p>
          {error ? <p className="support-alert" role="alert">{error}</p> : null}
          {actionError ? <p className="support-alert" role="alert">{actionError}</p> : null}
          {selected ? (
            <form className="admin-action" onSubmit={onSubmit}>
              <h2>{selected.action === 'ban' ? 'Временная блокировка' : 'Удаление аккаунта'} · {selected.account.email}</h2>
              {selected.action === 'ban'
                ? <label>До (местное время) <input className="admin-input" type="datetime-local" required value={until} onChange={event => onUntilChange?.(event.target.value)} /></label>
                : <p className="admin-note">Личные проекты пользователя будут удалены. Общие проекты и история команды сохранятся.</p>}
              <label>Причина <textarea className="admin-textarea" minLength={3} maxLength={300} required value={reason} onChange={event => onReasonChange?.(event.target.value)} /></label>
              <div className="admin-controls">
                <button type="submit" className="primary-button" disabled={busy}>{selected.action === 'ban' ? 'Заблокировать' : 'Удалить аккаунт'}</button>
                <button type="button" className="support-secondary-btn" disabled={busy} onClick={onCancel}>Отмена</button>
              </div>
            </form>
          ) : null}
          {accounts === null && !error ? <p className="support-status" role="status">Загрузка…</p> : null}
          {accounts ? (
            <div className="admin-table-wrap" tabIndex={0} role="region" aria-label="Таблица аккаунтов">
              <table className="admin-table">
                <thead><tr><th scope="col">Аккаунт</th><th scope="col">Запросы</th><th scope="col">Токены входа / выхода</th><th scope="col">Доступ</th><th scope="col">Действия</th></tr></thead>
                <tbody>{accounts.slice(0, pageSize).map(account => {
                  const banned = !!account.banned_until && Date.parse(account.banned_until) > Date.now()
                  return (
                    <tr key={account.id}>
                      <td><strong>{account.name}</strong><br /><small>{account.email}</small></td>
                      <td>{account.model_requests}<br /><small>Ходов {account.turns}</small></td>
                      <td>{account.prompt_tokens ?? '—'} / {account.completion_tokens ?? '—'}<br /><small>Измерено {account.measured_turns} из {account.turns}</small></td>
                      <td>{banned
                        ? <><span className="admin-status-badge admin-status-badge--banned">Заблокирован</span><br /><small>{new Date(account.banned_until!).toLocaleString('ru-RU')}<br />{account.ban_reason}</small></>
                        : <span className="admin-status-badge">Активен</span>}</td>
                      <td>{account.is_admin ? <span className="admin-role-badge">Администратор</span> : (
                        <div className="admin-controls">
                          {banned
                            ? <button type="button" className="support-secondary-btn" disabled={busy} onClick={() => onUnban?.(account)}>Разблокировать</button>
                            : <button type="button" className="support-secondary-btn" disabled={busy} onClick={() => onChoose?.(account, 'ban')}>Заблокировать</button>}
                          <button type="button" className="text-button admin-action-danger" disabled={busy} onClick={() => onChoose?.(account, 'delete')}>Удалить</button>
                        </div>
                      )}</td>
                    </tr>
                  )
                })}</tbody>
              </table>
            </div>
          ) : null}
          <div className="admin-controls">
            <button type="button" className="support-secondary-btn" disabled={offset === 0} onClick={() => onPage?.(offset - pageSize)}>Назад</button>
            <button type="button" className="support-secondary-btn" disabled={(accounts?.length ?? 0) <= pageSize} onClick={() => onPage?.(offset + pageSize)}>Далее</button>
          </div>
        </section>
        <LegalLinks />
      </section>
    </SupportPageLayout>
  )
}

export default function Admin(headerProps: HeaderAccountProps = {}) {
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
    setError('')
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
    const cleanReason = reason.trim()
    if (action !== 'unban' && cleanReason.length < 3) {
      setActionError('Укажите причину длиной не менее 3 символов.')
      return
    }
    let untilIso: string | undefined
    if (action === 'ban') {
      const expiration = new Date(until)
      if (!Number.isFinite(expiration.getTime()) || expiration.getTime() <= Date.now()) {
        setActionError('Укажите будущие дату и время.')
        return
      }
      untilIso = expiration.toISOString()
    }
    inFlight.current = true
    setBusy(true)
    setActionError('')
    const user = `/admin/users/${encodeURIComponent(account.id)}`
    try {
      if (action === 'ban') {
        await apiRequest(`${user}/ban`, { method: 'PUT', body: { until: untilIso, reason: cleanReason } })
      } else {
        await apiRequest(action === 'unban' ? `${user}/ban` : user, {
          method: 'DELETE', body: action === 'delete' ? { reason: cleanReason } : undefined,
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
    <AdminPanelView
      {...headerProps}
      accounts={accounts}
      offset={offset}
      error={error}
      actionError={actionError}
      selected={selected}
      until={until}
      reason={reason}
      busy={busy}
      onUntilChange={setUntil}
      onReasonChange={setReason}
      onSubmit={submit}
      onCancel={() => setSelected(null)}
      onChoose={choose}
      onUnban={account => void moderate(account, 'unban')}
      onPage={setOffset}
    />
  )
}
