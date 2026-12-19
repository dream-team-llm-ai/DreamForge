import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { apiRequest, errorMessage } from './api/client'
import { LegalLinks } from './Legal'
import { AdminMetrics, AnnouncementEditor, formatTokenUsageCell } from './AdminMetrics'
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

export type AdminSectionTab = 'observe' | 'actions'

export const pageSize = 50

type AnnouncementAudienceSummary = {
  loadedCount: number
  activeCount: number
  hasMore: boolean
}

/** Считает количество загруженных и активных аккаунтов на текущей странице для предпросмотра адресатов объявления. */
function summarizeAnnouncementAudience(accounts: Account[] | null): AnnouncementAudienceSummary | null {
  if (accounts === null) return null
  const visible = accounts.slice(0, pageSize)
  const now = Date.now()
  const activeCount = visible.filter(
    account => !account.banned_until || !(Date.parse(account.banned_until) > now),
  ).length
  return {
    loadedCount: visible.length,
    activeCount,
    hasMore: accounts.length > pageSize,
  }
}

export type AdminPanelViewProps = HeaderAccountProps & {
  accounts: Account[] | null
  activeTab?: AdminSectionTab
  onTabChange?: (tab: AdminSectionTab) => void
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
  activeTab,
  onTabChange,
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
  const [internalTab, setInternalTab] = useState<AdminSectionTab>(() =>
    selected || error || actionError || (accounts && accounts.length > 0) ? 'actions' : 'observe',
  )
  const currentTab = activeTab ?? internalTab
  const audience = summarizeAnnouncementAudience(accounts)

  function selectTab(next: AdminSectionTab) {
    if (onTabChange) onTabChange(next)
    else setInternalTab(next)
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, tab: AdminSectionTab) {
    let next: AdminSectionTab | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      next = tab === 'observe' ? 'actions' : 'observe'
    } else if (event.key === 'Home') {
      next = 'observe'
    } else if (event.key === 'End') {
      next = 'actions'
    }
    if (!next) return
    event.preventDefault()
    selectTab(next)
    document.getElementById(`admin-tab-${next}`)?.focus()
  }

  return (
    <SupportPageLayout {...headerProps}>
      <section className="project-card admin-panel" aria-labelledby="admin-heading">
        <div className="admin-top-bar">
          <div>
            <BackLink href="/projects" label="К проектам" />
            <h1 id="admin-heading">Администрирование</h1>
          </div>
          <div className="admin-tabs" role="tablist" aria-label="Разделы администрирования">
            <button
              type="button"
              role="tab"
              id="admin-tab-observe"
              aria-selected={currentTab === 'observe'}
              aria-controls="admin-panel-observe"
              tabIndex={currentTab === 'observe' ? 0 : -1}
              className={currentTab === 'observe' ? 'admin-tab admin-tab--active' : 'admin-tab'}
              onClick={() => selectTab('observe')}
              onKeyDown={event => handleTabKeyDown(event, 'observe')}
            >
              Наблюдение и статистика
            </button>
            <button
              type="button"
              role="tab"
              id="admin-tab-actions"
              aria-selected={currentTab === 'actions'}
              aria-controls="admin-panel-actions"
              tabIndex={currentTab === 'actions' ? 0 : -1}
              className={currentTab === 'actions' ? 'admin-tab admin-tab--active' : 'admin-tab'}
              onClick={() => selectTab('actions')}
              onKeyDown={event => handleTabKeyDown(event, 'actions')}
            >
              Действия с последствиями
            </button>
          </div>
        </div>
        {currentTab === 'observe' ? (
          <div id="admin-panel-observe" role="tabpanel" aria-labelledby="admin-tab-observe" className="admin-tabpanel">
            <AdminMetrics />
          </div>
        ) : (
          <div id="admin-panel-actions" role="tabpanel" aria-labelledby="admin-tab-actions" className="admin-tabpanel">
            <p className="admin-caution-banner" role="note">
              Раздел влияет на доступ и уведомления пользователей: публикация объявлений видна всем, блокировка и удаление ограничивают доступ к аккаунту.
            </p>
            <div className="admin-announcement-preview" role="note">
              <p className="admin-announcement-preview-title">
                Адресаты объявления: все активные пользователи сервиса
              </p>
              <p className="admin-announcement-preview-meta">
                {audience
                  ? `Загружено аккаунтов на странице: ${audience.loadedCount}, активных без блокировки: ${audience.activeCount}${audience.hasMore ? ' (есть следующие страницы)' : ''}.`
                  : 'Список аккаунтов загружается — объявление получат все активные пользователи сервиса.'}
              </p>
            </div>
            <AnnouncementEditor />
            <section className="admin-section" aria-labelledby="admin-accounts-heading">
              <h2 id="admin-accounts-heading">Аккаунты участников</h2>
              <p className="admin-note">Показаны запросы и измеренные токены реальных ИИ-провайдеров. <code>0 / 0</code> — зафиксированный нулевой расход; «Нет замера (до учёта токенов)» — старые ходы без счётчиков.</p>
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
                      const tokenUsage = formatTokenUsageCell(
                        account.prompt_tokens,
                        account.completion_tokens,
                        account.measured_turns,
                        account.turns,
                      )
                      return (
                        <tr key={account.id}>
                          <td><strong>{account.name}</strong><br /><small>{account.email}</small></td>
                          <td>{account.model_requests}<br /><small>Ходов {account.turns}</small></td>
                          <td className={tokenUsage.state === 'unmeasured' ? 'admin-token-unmeasured' : undefined}>
                            {tokenUsage.primary}<br /><small>{tokenUsage.secondary}</small>
                          </td>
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
          </div>
        )}
        <LegalLinks />
      </section>
    </SupportPageLayout>
  )
}

export default function Admin(headerProps: HeaderAccountProps = {}) {
  const [activeTab, setActiveTab] = useState<AdminSectionTab>('observe')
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
      activeTab={activeTab}
      onTabChange={setActiveTab}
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
