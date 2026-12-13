import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  MAX_PROJECT_MEMBERS,
  MEMBER_ROLE_LABELS,
  RECOMMENDED_TEAM_MIN,
  formatMemberError,
} from '../api/members'
import type { ProjectMemberOut } from '../api/types'
import { apiRequest, errorMessage } from '../api/client'
import { IconButton } from './Icon'
import './teamMembers.css'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function TeamMembersModal({
  open,
  projectId,
  projectName,
  members,
  currentUserId,
  onAddMember,
  onRemoveMember,
  onClose,
}: {
  open: boolean
  projectId: string
  projectName: string
  members: ProjectMemberOut[]
  currentUserId: string
  onAddMember: (email: string) => Promise<void>
  onRemoveMember: (id: string) => Promise<void>
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const emailInputRef = useRef<HTMLInputElement>(null)
  const [email, setEmail] = useState('')
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState(false)
  const [invite, setInvite] = useState<{ url: string; expires_at: string } | null>(null)
  const [inviteNotice, setInviteNotice] = useState('')
  const role = members.find(member => member.user_id === currentUserId)?.role

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      setEmail('')
      setFormError('')
      dialog.showModal()
      requestAnimationFrame(() => emailInputRef.current?.focus())
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open])

  const atLimit = members.length >= MAX_PROJECT_MEMBERS

  async function configureInvite(revoke: boolean) {
    if (busy) return
    setBusy(true)
    setFormError('')
    setInviteNotice('')
    try {
      const path = `/projects/${encodeURIComponent(projectId)}/invite`
      if (revoke) {
        await apiRequest(path, { method: 'DELETE' })
        setInvite(null)
        setInviteNotice('Ссылка отозвана.')
      } else {
        const result = await apiRequest<{ token: string; expires_at: string }>(path, { method: 'POST' })
        setInvite({ url: `${window.location.origin}/invite#${result.token}`, expires_at: result.expires_at })
      }
    } catch (reason) {
      setFormError(errorMessage(reason, 'Не удалось изменить приглашение.'))
    } finally { setBusy(false) }
  }

  async function handleAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || role !== 'owner') return
    if (atLimit) {
      setFormError(`Достигнут лимит команды: максимум ${MAX_PROJECT_MEMBERS} участников.`)
      return
    }
    const normalized = email.trim().toLowerCase()
    if (!EMAIL_RE.test(normalized)) {
      setFormError('Введите корректный email зарегистрированного участника.')
      emailInputRef.current?.focus()
      return
    }
    if (members.some(member => member.email.toLowerCase() === normalized)) {
      setFormError('Пользователь с таким email уже состоит в проекте.')
      emailInputRef.current?.focus()
      return
    }
    setBusy(true)
    setFormError('')
    try {
      await onAddMember(normalized)
      setEmail('')
    } catch (error) {
      setFormError(formatMemberError(error, 'Не удалось добавить участника.'))
    } finally {
      setBusy(false)
    }
  }

  async function handleRemove(userId: string) {
    if (busy) return
    setBusy(true)
    setFormError('')
    try {
      await onRemoveMember(userId)
    } catch (error) {
      setFormError(formatMemberError(error, 'Не удалось изменить состав команды.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="team-modal"
      aria-labelledby="team-modal-title"
      onCancel={event => {
        event.preventDefault()
        onClose()
      }}
      onClick={event => {
        if (event.target === dialogRef.current) onClose()
      }}
    >
      <div className="team-modal-body">
        <header className="team-modal-header">
          <div className="team-modal-title-group">
            <h2 id="team-modal-title">Команда проекта</h2>
            <span
              className={atLimit ? 'team-limit-pill team-limit-pill--full' : 'team-limit-pill'}
              title={`Рекомендуемый размер команды: ${RECOMMENDED_TEAM_MIN}–${MAX_PROJECT_MEMBERS} участников`}
            >
              {members.length} / {MAX_PROJECT_MEMBERS} чел.
            </span>
          </div>
          <IconButton icon="close" label="Закрыть окно команды" onClick={onClose} />
        </header>

        <p className="team-modal-hint">
          Проект «{projectName}»: рекомендуется {RECOMMENDED_TEAM_MIN}–{MAX_PROJECT_MEMBERS}{' '}
          участников. Новые участники получают доступ ко всем артефактам и бэклогу.
        </p>

        {role === 'owner' && <form className="team-add-form" onSubmit={handleAdd} noValidate>
          <input
            ref={emailInputRef}
            name="email"
            type="email"
            autoComplete="email"
            spellCheck={false}
            className="team-add-input"
            aria-label="Email участника"
            aria-invalid={Boolean(formError)}
            aria-describedby={formError ? 'team-form-error' : undefined}
            placeholder="name@university.ru"
            disabled={atLimit || busy}
            value={email}
            onChange={event => {
              setFormError('')
              setEmail(event.target.value)
            }}
          />
          <button type="submit" className="team-add-btn" disabled={atLimit || busy}>
            Добавить
          </button>
        </form>}

        {role === 'owner' && <section aria-label="Приглашение по ссылке">
          <div className="projects-actions">
            <button type="button" className="text-button" disabled={atLimit || busy}
              onClick={() => void configureInvite(false)}>Создать новую ссылку</button>
            <button type="button" className="text-button" disabled={busy}
              onClick={() => void configureInvite(true)}>Отозвать ссылку</button>
          </div>
          {invite && <>
            <label>Ссылка действует до {new Date(invite.expires_at).toLocaleString('ru-RU')}
              <input aria-label="Ссылка на приглашение" readOnly value={invite.url}
                onFocus={event => event.currentTarget.select()} />
            </label>
            <button type="button" className="text-button" onClick={() => void navigator.clipboard.writeText(invite.url)
              .then(() => setInviteNotice('Ссылка скопирована.'))
              .catch(() => setInviteNotice('Скопируйте ссылку из поля.'))}>Скопировать</button>
          </>}
          {inviteNotice && <p role="status">{inviteNotice}</p>}
        </section>}

        {role === 'owner' && atLimit && (
          <p className="team-limit-notice" role="status">
            Достигнут лимит команды: в одном проекте не может быть больше {MAX_PROJECT_MEMBERS}{' '}
            участников.
          </p>
        )}

        {formError && (
          <p id="team-form-error" className="field-error" role="alert">
            {formError}
          </p>
        )}

        <ul className="team-list" aria-label="Список участников проекта">
          {members.map(member => (
            <li key={member.user_id} className="team-member-row">
              <span className="team-member-avatar" aria-hidden="true">
                {(member.name.trim()[0] ?? member.email[0] ?? 'У').toUpperCase()}
              </span>
              <div className="team-member-copy">
                <strong>{member.name}</strong>
                <small>{member.email}</small>
              </div>
              <span
                className={
                  member.role === 'owner'
                    ? 'team-role-pill team-role-pill--owner'
                    : 'team-role-pill'
                }
              >
                {MEMBER_ROLE_LABELS[member.role]}
              </span>
              {((role === 'owner' && member.user_id !== currentUserId) ||
                (role === 'member' && member.user_id === currentUserId)) && (
                <button type="button" className="team-remove-btn" disabled={busy}
                  aria-label={role === 'owner' ? 'Удалить участника ' + member.name : undefined}
                  onClick={() => { void handleRemove(member.user_id) }}>
                  {role === 'owner' ? 'Удалить' : 'Покинуть проект'}
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </dialog>
  )
}
